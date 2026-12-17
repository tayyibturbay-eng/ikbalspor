import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula, OYUNCU_CEREZ_ADI } from "@/lib/player-session";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import {
  DOC_BUCKET,
  DOC_CATALOG,
  DOC_CATEGORIES,
  DOC_PREFIX,
  docLabel,
} from "@/lib/documents";
import { kulupPushGonder } from "@/lib/club-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Evrak / Belge Talep Sistemi'nin TEK kapısı.
 *
 * Eski (v0.1.0) plan anon anahtarla doğrudan tablo + storage yazıyordu;
 * FAZ 2 mimarisinde bu mümkün değil. Tablolarda RLS açık ve politika YOK —
 * tüm işlemler buradan, service role ile yürür:
 *
 *  Sporcu (x-player-session):
 *    islem="benim"   → kendi talepleri + yüklediği belgeler
 *    islem="yukle"   → { docType, base64Pdf, fileName?, requestId?, expiresAt? }
 *                       PDF club-documents'e yazılır + player_documents satırı
 *                       expiresAt opsiyonel "YYYY-MM-DD" (boş = süre yok)
 *    islem="belge-sil-kendi" → { documentId } — YALNIZ kendine ait ve hâlâ
 *                       "yuklendi" (incelenmemiş) belge; satır + storage temizliği
 *
 *  Personel (staff oturumu):
 *    islem="liste"        → tüm talepler (sporcu adıyla) + son belgeler
 *    islem="talep-ac"     → { playerId, category, docTypes[], note? }
 *    islem="talep-karar"  → { requestId, durum: tamamlandi|kapatildi }
 *    islem="belge-karar"  → { documentId, karar: onaylandi|reddedildi, adminNote? }
 *    islem="belge-sure"   → { documentId, expiresAt: "YYYY-MM-DD" | "" }
 *                       Süre Sonu (ops.): boş string kolonu temizler; geçmiş
 *                       tarih KABULDÜR ama yanıtta "uyar" alanı döner
 *    islem="belge-sil"    → { documentId } (satır + storage nesneleri)
 *
 *  Her iki oturumla (sporcu VEYA personel — auth dalından bağımsız):
 *    islem="url-al"       → { documentId } (tercih) VEYA { yol } — yalnız o
 *                       satırın storage_path + preview_paths değerleri için
 *                       900 sn imzalı URL döner; sporcu YALNIZ kendi satırını
 *                       alabilir, personel herhangi birini.
 *
 * KVKK: club-documents bucket'ı service_role ile PRIVATE yapıldı — çocukların
 * sağlık raporu/kimlik/muvafakat dosyaları herkese açık linklerde durmasın;
 * okuma artık 900 saniyelik imzalı URL ile yapılıyor (getPublicUrl YOK).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SURE_RX = /^\d{4}-\d{2}-\d{2}$/; // player_documents.expires_at (date)

/**
 * Süre Sonu (expires_at) çözümleyicisi — "belge-sure" ve "yukle" ortak kapısı.
 * Boş/eksik → null (serbest); "YYYY-MM-DD" → doğrulanmış tarih.
 * GEÇMİŞ TARİH REDDEDİLMEZ: kabul edilir, yanıtta "uyar" alanı döner
 * (dolmuş belge de sisteme işlenir; listelerde zaten rozetle işaretlenir).
 */
function cozSureSonu(deger: unknown): {
  deger: string | null;
  hata?: string;
  uyar?: string;
} {
  const s = String(deger ?? "").trim();
  if (!s) return { deger: null };
  if (!SURE_RX.test(s) || Number.isNaN(Date.parse(s))) {
    return { deger: null, hata: 'expiresAt biçimi "YYYY-MM-DD" olmalı (boş = süre yok).' };
  }
  const bugun = new Date();
  const bugunSo = `${bugun.getFullYear()}-${String(bugun.getMonth() + 1).padStart(2, "0")}-${String(
    bugun.getDate()
  ).padStart(2, "0")}`;
  if (s < bugunSo) {
    return {
      deger: s,
      uyar: "Not: süre sonu bugünden eski — belge listesinde “Süresi dolmuş” olarak görünecek.",
    };
  }
  return { deger: s };
}
const DOC_TURLERI = new Set(DOC_CATALOG.map((d) => d.key));
const KATEGORILER = new Set<string>(DOC_CATEGORIES.map((c) => c.key));
// 17.12 mobil denetim bulgusu: 7M karakter (~5 MB) Vercel'in 4.5 MB gövde
// sınırını AŞIYOR — edge 413 atıyor, kullanıcı anlamsız hata görüyordu.
// Kasa tarafı ~4 MB'a çekildi (base64 ≈ 1.33x kabarma + JSON çerçevesi payı).
const MAKS_PDF_B64 = 4_200_000;
const IMZA_SN = 900; // imzalı URL geçerliliği (sn) — bucket private, KVKK

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json(
    { ok: false, error, ...(kod ? { kod } : {}) },
    { status: durum }
  );
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const islem = String(govde?.islem ?? "").toLowerCase();

  const STAFF_ISLEMLER = ["liste", "talep-ac", "talep-karar", "belge-karar", "belge-sure", "belge-sil"];
  const SPORCU_ISLEMLER = ["benim", "yukle", "belge-sil-kendi"];
  // "url-al" her iki oturum türüyle de çağrılabilir; kimlik aşağıda çözülür.
  const ORTAK_ISLEMLER = ["url-al"];
  if (
    !STAFF_ISLEMLER.includes(islem) &&
    !SPORCU_ISLEMLER.includes(islem) &&
    !ORTAK_ISLEMLER.includes(islem)
  ) {
    return reddet(400, "Geçersiz islem (benim | yukle | belge-sil-kendi | url-al | liste | talep-ac | talep-karar | belge-karar | belge-sure | belge-sil).", "bad_islem");
  }

  const limit = sinirla(`docs:${istemciIp(req)}`, 90, 10 * 60 * 1000);
  if (!limit.izinli) return sinirYaniti(limit, "Çok fazla belge işlemi. Lütfen biraz bekleyin.");

  let sporcuKimligi: string | null = null;
  if (ORTAK_ISLEMLER.includes(islem)) {
    // Auth dalından bağımsız: önce sporcu, olmazsa personel doğrulanır.
    const sporcu = await sporcuyuDogrula(req);
    if (sporcu.ok) {
      sporcuKimligi = sporcu.playerId; // url-al'da satır sahipliği zorunlu
    } else {
      const personel = await personeliDogrula(req);
      if (!personel.ok) {
        // İstek sporcu oturumu taşıyorduysa sporcunun dili daha anlaşılır
        const sporcuKimlikTasidi =
          Boolean(req.headers.get("x-player-session")) ||
          (req.headers.get("cookie") || "").includes(`${OYUNCU_CEREZ_ADI}=`);
        const son = sporcuKimlikTasidi ? sporcu : personel;
        return reddet(son.durum, son.hata, "forbidden");
      }
    }
  } else if (SPORCU_ISLEMLER.includes(islem)) {
    const yetki = await sporcuyuDogrula(req);
    if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");
    sporcuKimligi = yetki.playerId;
  } else {
    const personel = await personeliDogrula(req);
    if (!personel.ok) return reddet(personel.durum, personel.hata, "forbidden");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("documents: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // ── ORTAK (sporcu VEYA personel): url-al ─────────────────────────────
  // Bucket PRIVATE (KVKK) → belge ancak 900 sn imzalı URL ile açılabilir.
  // Yalnız o satırın KENDİ kolon değerleri imzalanır; gövdeden gelen yol
  // asla doğrudan imzalanmaz (key injection engeli). Sporcu yalnız kendi
  // satırınınkileri alabilir; personel herhangi bir satırı alabilir.
  if (islem === "url-al") {
    const documentId = String(govde?.documentId ?? "").trim();
    const yolIstenen = String(govde?.yol ?? "").trim();
    if (documentId && !UUID.test(documentId)) {
      return reddet(400, "documentId geçersiz.", "bad_filter");
    }
    if (!documentId && !yolIstenen) {
      return reddet(400, "documentId veya yol gerekli.", "bad_filter");
    }

    let sorgu = supabase
      .from("player_documents")
      .select("player_id, storage_path, preview_paths");
    sorgu = documentId ? sorgu.eq("id", documentId) : sorgu.eq("storage_path", yolIstenen);
    const { data: satir, error: okuErr } = await sorgu.maybeSingle();
    if (okuErr) {
      console.error("documents/url-al okuma:", okuErr.message);
      return reddet(502, "Belge okunamadı.", "read_failed");
    }
    if (!satir) return reddet(404, "Belge bulunamadı.");
    const s = satir as {
      player_id?: string;
      storage_path?: string;
      preview_paths?: string[];
    };
    if (sporcuKimligi && String(s.player_id ?? "") !== String(sporcuKimligi)) {
      return reddet(403, "Bu belge sana ait değil.", "forbidden");
    }
    const anaYol = typeof s.storage_path === "string" ? s.storage_path : "";
    const onizlemeYollari = (Array.isArray(s.preview_paths) ? s.preview_paths : []).filter(
      (x): x is string => typeof x === "string" && x.length > 0
    );
    // {yol} ile istenen değer, bulunan satırın kolonlarından biri olmalı
    if (!documentId && yolIstenen !== anaYol && !onizlemeYollari.includes(yolIstenen)) {
      return reddet(404, "Belge bulunamadı.");
    }
    if (!anaYol) return reddet(502, "Belgenin dosya kaydı yok.", "read_failed");

    // İndirme istenirse (web "İndir" butonu) content-disposition eklenir.
    const indirmeAdi = metinTemizle(govde?.ad, 120) || undefined;
    const { data: imza, error: imzaErr } = await supabase.storage
      .from(DOC_BUCKET)
      .createSignedUrl(anaYol, IMZA_SN, indirmeAdi ? { download: indirmeAdi } : undefined);
    if (imzaErr || !imza?.signedUrl) {
      console.error("documents/url-al imza:", imzaErr?.message);
      return reddet(502, "Belge bağlantısı oluşturulamadı. Lütfen tekrar deneyin.", "sign_failed");
    }
    const onizlemeler: string[] = [];
    if (onizlemeYollari.length > 0) {
      const sonuclar = await Promise.all(
        onizlemeYollari.map((y) =>
          supabase.storage.from(DOC_BUCKET).createSignedUrl(y, IMZA_SN)
        )
      );
      for (const r of sonuclar) if (r.data?.signedUrl) onizlemeler.push(r.data.signedUrl);
    }
    return NextResponse.json({
      ok: true,
      url: imza.signedUrl,
      ...(onizlemeler.length > 0 ? { onizlemeler } : {}),
    });
  }

  // ── SPORCU: benim ────────────────────────────────────────────────────
  if (islem === "benim") {
    const [t, b] = await Promise.all([
      supabase
        .from("document_requests")
        .select("*")
        .eq("player_id", sporcuKimligi)
        .order("created_at", { ascending: false })
        .limit(30),
      supabase
        .from("player_documents")
        .select("*")
        .eq("player_id", sporcuKimligi)
        .order("created_at", { ascending: false })
        .limit(60),
    ]);
    if (t.error || b.error) {
      console.error("documents/benim:", t.error?.message, b.error?.message);
      return reddet(502, "Belgeler okunamadı.", "read_failed");
    }
    return NextResponse.json({
      ok: true,
      talepler: t.data ?? [],
      belgeler: b.data ?? [],
    });
  }

  // ── SPORCU: yukle ────────────────────────────────────────────────────
  if (islem === "yukle") {
    const docType = String(govde?.docType ?? "");
    if (!DOC_TURLERI.has(docType)) {
      return reddet(400, "Geçersiz belge türü.", "bad_type");
    }
    let b64 = String(govde?.base64Pdf ?? "").trim();
    if (!b64) return reddet(400, "base64Pdf zorunlu.", "empty_payload");
    b64 = b64.replace(/^data:[^,]+,/, "");
    if (b64.length < 64 || b64.length > MAKS_PDF_B64) {
      return reddet(400, "PDF çok küçük veya çok büyük (en fazla ~5 MB).", "bad_pdf");
    }
    const bayt = Buffer.from(b64, "base64");
    // %PDF sihirli başlangıcı — uydurma yüklemeleri erken yakala
    if (bayt.length < 5 || bayt.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return reddet(400, "Gönderilen dosya geçerli bir PDF değil.", "bad_pdf");
    }

    const requestId = String(govde?.requestId ?? "");
    if (requestId && !UUID.test(requestId)) {
      return reddet(400, "requestId geçersiz.", "bad_filter");
    }

    // Opsiyonel Süre Sonu — sporcu genelde boş geçer; boş = süre tanımsız.
    const sure = cozSureSonu(govde?.expiresAt);
    if (sure.hata) return reddet(400, sure.hata, "bad_date");

    const yol = `${DOC_PREFIX}/${sporcuKimligi}/${docType}/${Date.now()}.pdf`;
    const { error: yukErr } = await supabase.storage
      .from(DOC_BUCKET)
      .upload(yol, bayt, { contentType: "application/pdf", upsert: true });
    if (yukErr) {
      console.error("documents/yukle storage:", yukErr.message);
      return reddet(502, "PDF yüklenemedi.", "upload_failed");
    }

    const { data: satir, error: insErr } = await supabase
      .from("player_documents")
      .insert({
        player_id: sporcuKimligi,
        request_id: requestId && UUID.test(requestId) ? requestId : null,
        doc_type: docType,
        storage_path: yol,
        preview_paths: [],
        file_name: metinTemizle(govde?.fileName, 120) || `${docLabel(docType)}.pdf`,
        status: "yuklendi",
        uploaded_by: "Sporcu",
        expires_at: sure.deger,
      })
      .select("id, status, storage_path")
      .single();
    if (insErr || !satir) {
      console.error("documents/yukle insert:", insErr?.message);
      await supabase.storage.from(DOC_BUCKET).remove([yol]);
      return reddet(502, "Belge kaydı eklenemedi.", "write_failed");
    }
    // Bucket private (KVKK): herkese açık URL yerine 900 sn imzalı URL.
    const { data: imzali, error: imzaErr } = await supabase.storage
      .from(DOC_BUCKET)
      .createSignedUrl(yol, IMZA_SN);
    if (imzaErr || !imzali?.signedUrl) {
      console.error("documents/yukle imza:", imzaErr?.message);
      return reddet(502, "Belge yüklendi ancak görüntüleme bağlantısı oluşturulamadı.", "sign_failed");
    }
    return NextResponse.json({
      ok: true,
      id: (satir as { id: string }).id,
      url: imzali.signedUrl,
      ...(sure.uyar ? { uyar: sure.uyar } : {}),
    });
  }

  // ── SPORCU: belge-sil-kendi ──────────────────────────────────────────
  // Sporcu ancak KENDİNE ait ve henüz incelenmemiş ("yuklendi") belgesini
  // silebilir. İnceleme başlamışsa (onaylandi/reddedildi) arşiv bütünlüğü
  // korunur; silme personel "belge-sil" yetkisinde kalır.
  if (islem === "belge-sil-kendi") {
    const documentId = String(govde?.documentId ?? "");
    if (!UUID.test(documentId)) return reddet(400, "documentId geçersiz.", "bad_filter");
    const { data: satir, error: okuErr } = await supabase
      .from("player_documents")
      .select("player_id, status, storage_path, preview_paths")
      .eq("id", documentId)
      .maybeSingle();
    if (okuErr) {
      console.error("documents/belge-sil-kendi okuma:", okuErr.message);
      return reddet(502, "Belge okunamadı.", "read_failed");
    }
    if (!satir) return reddet(404, "Belge bulunamadı.");
    const s = satir as {
      player_id?: string;
      status?: string;
      storage_path?: string;
      preview_paths?: string[];
    };
    if (String(s.player_id ?? "") !== String(sporcuKimligi ?? "")) {
      return reddet(403, "Bu belge sana ait değil.", "forbidden");
    }
    if (s.status === "onaylandi") {
      return reddet(400, "Onaylanmış belge silinemez.", "locked_status");
    }
    if (s.status !== "yuklendi") {
      return reddet(
        400,
        "İncelenmiş belge silinemez; yalnızca henüz incelenmemiş belgeler silinebilir.",
        "locked_status"
      );
    }
    const { error } = await supabase.from("player_documents").delete().eq("id", documentId);
    if (error) {
      console.error("documents/belge-sil-kendi silme:", error.message);
      return reddet(502, "Belge silinemedi.", "write_failed");
    }
    const yollar = [s.storage_path, ...(Array.isArray(s.preview_paths) ? s.preview_paths : [])].filter(
      (x): x is string => typeof x === "string" && x.length > 0
    );
    if (yollar.length > 0) await supabase.storage.from(DOC_BUCKET).remove(yollar);
    return NextResponse.json({ ok: true });
  }

  // ── PERSONEL: liste ──────────────────────────────────────────────────
  if (islem === "liste") {
    const [t, b] = await Promise.all([
      supabase
        .from("document_requests")
        .select("*, players(full_name)")
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("player_documents")
        .select("*, players(full_name)")
        .order("created_at", { ascending: false })
        .limit(80),
    ]);
    if (t.error || b.error) {
      console.error("documents/liste:", t.error?.message, b.error?.message);
      return reddet(502, "Liste alınamadı.", "read_failed");
    }
    return NextResponse.json({ ok: true, talepler: t.data ?? [], belgeler: b.data ?? [] });
  }

  // ── PERSONEL: talep-ac ───────────────────────────────────────────────
  if (islem === "talep-ac") {
    const playerId = String(govde?.playerId ?? "");
    const category = String(govde?.category ?? "");
    const docKeys = Array.isArray(govde?.docTypes)
      ? (govde!.docTypes as unknown[]).map((k) => String(k)).filter((k) => DOC_TURLERI.has(k))
      : [];
    if (!UUID.test(playerId)) return reddet(400, "playerId geçersiz.", "bad_filter");
    if (!KATEGORILER.has(category)) return reddet(400, "Geçersiz kategori.", "bad_category");
    if (docKeys.length === 0) return reddet(400, "En az bir belge türü seçin.", "empty_payload");
    const note = metinTemizle(govde?.note, 500) || null;

    const { data: sporcu } = await supabase
      .from("players")
      .select("id, full_name")
      .eq("id", playerId)
      .maybeSingle();
    if (!sporcu) return reddet(404, "Sporcu bulunamadı.");

    const { data: satir, error } = await supabase
      .from("document_requests")
      .insert({
        player_id: playerId,
        category,
        doc_types: docKeys,
        note,
        status: "bekliyor",
        requested_by: "Personel",
      })
      .select("id")
      .single();
    if (error || !satir) {
      console.error("documents/talep-ac:", error?.message);
      return reddet(502, "Talep oluşturulamadı.", "write_failed");
    }

    // Yönetim iç işlemi DUYURU PANOSUNA düşmez (herkes görmez);
    // yalnız ilgili sporcunun cihazına hedefli bildirim gider.
    try {
      await kulupPushGonder({
        supabase,
        ageGroups: [],
        playerIds: [playerId],
        title: "📄 Belge Talebi",
        body: `${(sporcu as { full_name: string }).full_name} için belge talebi: ${docKeys
          .map(docLabel)
          .join(" • ")} — Belge Merkezi'nden yükleyebilirsin.`,
      });
    } catch {
      // bildirim başarısız olsa da talep kaydı geçerlidir
    }

    return NextResponse.json({ ok: true, id: (satir as { id: string }).id });
  }

  // ── PERSONEL: talep-karar ────────────────────────────────────────────
  if (islem === "talep-karar") {
    const requestId = String(govde?.requestId ?? "");
    const durum = String(govde?.durum ?? "");
    if (!UUID.test(requestId)) return reddet(400, "requestId geçersiz.", "bad_filter");
    if (!["tamamlandi", "kapatildi"].includes(durum)) {
      return reddet(400, "durum tamamlandi | kapatildi olmalı.", "bad_islem");
    }
    const { error } = await supabase
      .from("document_requests")
      .update({ status: durum })
      .eq("id", requestId);
    if (error) return reddet(502, "Talep güncellenemedi.", "write_failed");
    return NextResponse.json({ ok: true });
  }

  // ── PERSONEL: belge-karar ────────────────────────────────────────────
  if (islem === "belge-karar") {
    const documentId = String(govde?.documentId ?? "");
    const karar = String(govde?.karar ?? "");
    if (!UUID.test(documentId)) return reddet(400, "documentId geçersiz.", "bad_filter");
    if (!["onaylandi", "reddedildi"].includes(karar)) {
      return reddet(400, "karar onaylandi | reddedildi olmalı.", "bad_islem");
    }
    const adminNote =
      karar === "reddedildi"
        ? metinTemizle(govde?.adminNote, 300) || "Belge yeniden kontrol edilmeli."
        : null;
    const { error } = await supabase
      .from("player_documents")
      .update({ status: karar, admin_note: adminNote, updated_at: new Date().toISOString() })
      .eq("id", documentId);
    if (error) return reddet(502, "Karar kaydedilemedi.", "write_failed");
    return NextResponse.json({ ok: true });
  }

  // ── PERSONEL: belge-sure ─────────────────────────────────────────────
  // Belgeye opsiyonel "Süre Sonu" (expires_at, date) girer/kaldırır.
  // expiresAt boş string → kolon NULL'a çekilir (süre tanımı kaldırılır).
  if (islem === "belge-sure") {
    const documentId = String(govde?.documentId ?? "");
    if (!UUID.test(documentId)) return reddet(400, "documentId geçersiz.", "bad_filter");
    const sure = cozSureSonu(govde?.expiresAt);
    if (sure.hata) return reddet(400, sure.hata, "bad_date");
    const { error } = await supabase
      .from("player_documents")
      .update({ expires_at: sure.deger, updated_at: new Date().toISOString() })
      .eq("id", documentId);
    if (error) {
      console.error("documents/belge-sure:", error.message);
      return reddet(502, "Süre sonu kaydedilemedi.", "write_failed");
    }
    return NextResponse.json({ ok: true, ...(sure.uyar ? { uyar: sure.uyar } : {}) });
  }

  // ── PERSONEL: belge-sil ──────────────────────────────────────────────
  if (islem === "belge-sil") {
    const documentId = String(govde?.documentId ?? "");
    if (!UUID.test(documentId)) return reddet(400, "documentId geçersiz.", "bad_filter");
    const { data: satir } = await supabase
      .from("player_documents")
      .select("storage_path, preview_paths")
      .eq("id", documentId)
      .maybeSingle();
    const { error } = await supabase.from("player_documents").delete().eq("id", documentId);
    if (error) return reddet(502, "Belge silinemedi.", "write_failed");
    const s = (satir ?? {}) as { storage_path?: string; preview_paths?: string[] };
    const yollar = [s.storage_path, ...(Array.isArray(s.preview_paths) ? s.preview_paths : [])].filter(
      (x): x is string => typeof x === "string" && x.length > 0
    );
    if (yollar.length > 0) await supabase.storage.from(DOC_BUCKET).remove(yollar);
    return NextResponse.json({ ok: true });
  }

  return reddet(400, "Bilinmeyen işlem.", "bad_islem");
}
