import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import {
  DOC_BUCKET,
  DOC_CATALOG,
  DOC_CATEGORIES,
  DOC_PREFIX,
  docLabel,
} from "@/lib/documents";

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
 *    islem="yukle"   → { docType, base64Pdf, fileName?, requestId? }
 *                       PDF club-documents'e yazılır + player_documents satırı
 *    islem="belge-sil-kendi" → { documentId } — YALNIZ kendine ait ve hâlâ
 *                       "yuklendi" (incelenmemiş) belge; satır + storage temizliği
 *
 *  Personel (staff oturumu):
 *    islem="liste"        → tüm talepler (sporcu adıyla) + son belgeler
 *    islem="talep-ac"     → { playerId, category, docTypes[], note? }
 *    islem="talep-karar"  → { requestId, durum: tamamlandi|kapatildi }
 *    islem="belge-karar"  → { documentId, karar: onaylandi|reddedildi, adminNote? }
 *    islem="belge-sil"    → { documentId } (satır + storage nesneleri)
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_TURLERI = new Set(DOC_CATALOG.map((d) => d.key));
const KATEGORILER = new Set<string>(DOC_CATEGORIES.map((c) => c.key));
const MAKS_PDF_B64 = 7_000_000; // ≈5 MB PDF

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

  const STAFF_ISLEMLER = ["liste", "talep-ac", "talep-karar", "belge-karar", "belge-sil"];
  const SPORCU_ISLEMLER = ["benim", "yukle", "belge-sil-kendi"];
  if (!STAFF_ISLEMLER.includes(islem) && !SPORCU_ISLEMLER.includes(islem)) {
    return reddet(400, "Geçersiz islem (benim | yukle | belge-sil-kendi | liste | talep-ac | talep-karar | belge-karar | belge-sil).", "bad_islem");
  }

  const limit = sinirla(`docs:${istemciIp(req)}`, 90, 10 * 60 * 1000);
  if (!limit.izinli) return sinirYaniti(limit, "Çok fazla belge işlemi. Lütfen biraz bekleyin.");

  let sporcuKimligi: string | null = null;
  if (SPORCU_ISLEMLER.includes(islem)) {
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
      })
      .select("id, status, storage_path")
      .single();
    if (insErr || !satir) {
      console.error("documents/yukle insert:", insErr?.message);
      await supabase.storage.from(DOC_BUCKET).remove([yol]);
      return reddet(502, "Belge kaydı eklenemedi.", "write_failed");
    }
    const { data: publicUrlData } = supabase.storage
      .from(DOC_BUCKET)
      .getPublicUrl(yol);
    return NextResponse.json({
      ok: true,
      id: (satir as { id: string }).id,
      url: publicUrlData.publicUrl,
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

    // Sporcu duyuru akışından da görsün (eski sendDocumentRequest kalıbı).
    await supabase.from("club_messages").insert({
      body: `${(sporcu as { full_name: string }).full_name} için belge talebi: ${docKeys
        .map(docLabel)
        .join(" • ")}`,
      message_text: `Belge talebi oluşturuldu (${category}).`,
      age_group: "Yönetim",
      sender_name: "Personel",
      created_at: new Date().toISOString(),
    });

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
