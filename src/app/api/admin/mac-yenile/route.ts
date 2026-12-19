import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula, type PersonelDogrulama } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";
import {
  corumfitSenkronuCalistir,
  sayfaCek,
  ligEtiketiNormalizeEt,
} from "@/lib/corumfit-sync";

export const runtime = "nodejs";
// Tüm alt liglerin kazınması uzun sürebilir; Vercel Function tavanını aç.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/mac-yenile — TÜM maç satırlarını sil + Corumfit'ten
 * baştan çek (tek seferlik veri modeli düzeltme görevi: lig_grubu kolonu
 * migration'ı uygulandıktan sonra admin tetikler).
 *
 * EMNİYET POLİTİKASI (canlı FK denetimi 2026-12-16, salt-okur):
 *  - ŞEMADA tasks_assignments'a bakan TEK BİR DB FK YOK (PostgREST şema
 *    cache'i PGRST200 doğrulaması: match_results / match_predictions dahil
 *    hiçbir tablo FK bildirmiyor). Bu yüzden DELETE hiçbir şeyi cascade
 *    SİLMEZ — asıl risk sahipsiz kalan mantıksal referanslardır.
 *  - match_results.match_id ve match_predictions.match_id mantıksal
 *    referanslardır; silmeden önce etkilenen satırlar listelenir, senkron
 *    sonrası YENİ satır id'leri (başlık + tarih eşleşmesiyle) üzerine
 *    geri bağlanır. Geri bağlanamayan olursa SİLİNMEZ, cevapta
 *    `yetim_kalan` olarak raporlanır — sessiz veri kaybı yok.
 *  - Kaynak sayfaya erişilemezse SİLME YAPILMAZ (pre-flight).
 *  - Görev bayrağı club_settings.mac_yenile_son_calisma: başarıdan sonra
 *    yazılır; bayrak varsa endpoint 409 döner (tek seferlik görev).
 *
 * ÖNEMLİ: Bu route deployment'ta SUPABASE_SERVICE_ROLE_KEY ile çalışır;
 * silme/yazma RLS'i service-role ile aşar. Yedek almayı unutmayın
 * (D:\yedek\mac-yedek-2026-12-16.json).
 */

const VARSAYILAN_URL = "https://corumfit.org/index.asp?id=fikstur";
const BAYRAK_ANAHTAR = "mac_yenile_son_calisma";
// PostgREST .in() harf-duyarlıdır: legacy "Mac" satırları da kümede kalmalı
// (19.12 denetim D1 — eksiklik sil-yeniden-çek sonrası yetim satır üretirdi).
const MAC_TURLERI = ["maç", "mac", "Mac", "match"];

function adminMi(
  yetki: PersonelDogrulama
): { ok: true } | { ok: false; durum: number; hata: string } {
  if (!yetki.ok) return { ok: false, durum: yetki.durum, hata: yetki.hata };
  // Cookie = kulübün kendi kod+PIN'i ile açılmış panel oturumu → yönetim.
  // (17.12 düzeltmesi: "admin:" önekli çerezi üreten hiçbir giriş rotası hiç
  // olmadı; kapı ölüydü ve "Maç Yenile" paneli fiilen kilitliydi.)
  if (yetki.kaynak === "cookie") return { ok: true };
  // Bearer (DocumentsTab deseni): STAFF_EMAILS listesi kulüp yönetimi olarak
  // tanımlıdır; ancak meta rolü AÇIKÇA antrenör/coach olan bir hesap bu listede
  // bulunsa bile TÜM maç kayıtlarını silemez (denetim bulgusu A-4).
  if (yetki.kaynak === "bearer") {
    const rol = (yetki.rol || "").toLowerCase();
    if (["coach", "antrenor", "antrenör"].includes(rol)) {
      return {
        ok: false,
        durum: 403,
        hata: "Maç yenileme yalnızca YÖNETİCİ (admin) rolüyle yapılabilir.",
      };
    }
  }
  return { ok: true };
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  const rol = adminMi(yetki);
  if (!rol.ok) {
    return NextResponse.json({ ok: false, error: rol.hata }, { status: rol.durum });
  }

  const limit = sinirla(`mac-yenile:${istemciIp(req)}`, 2, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Maç yenileme için çok fazla deneme yapıldı. Lütfen bekleyin."
    );
  }

  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const url =
    typeof govde?.url === "string" && /^https?:\/\//i.test(govde.url.trim())
      ? govde.url.trim()
      : VARSAYILAN_URL;

  const supabase = createServerSupabaseClient();

  // 1) GÖREV DAHA ÖNCE ÇALIŞTI MI → 409.
  const { data: bayrak } = await supabase
    .from("club_settings")
    .select("key, value, updated_at")
    .eq("key", BAYRAK_ANAHTAR)
    .maybeSingle();
  if (bayrak?.key) {
    return NextResponse.json(
      {
        ok: false,
        kod: "calisti",
        error:
          "Maç yenileme görevi daha önce çalıştırıldı (tek seferlik görev). " +
          "Yeniden çalıştırmak gerekiyorsa club_settings.tablosundaki " +
          `'${BAYRAK_ANAHTAR}' satırını silin.`,
        onceki_calisma: bayrak.updated_at,
        ozet: bayrak.value,
      },
      { status: 409 }
    );
  }

  // PRE-FLIGHT: kaynağa ulaşamıyorsan SİLME.
  const probeHtml = await sayfaCek(url);
  if (!probeHtml) {
    return NextResponse.json(
      {
        ok: false,
        kod: "kaynak_erisilemedi",
        error:
          `Corumfit kaynağına (${url}) ulaşılamadı; hiçbir şey silinmedi. ` +
          "Birkaç dakika sonra tekrar deneyin.",
      },
      { status: 502 }
    );
  }

  // 2) BAĞIMLILIK ENVANTERİ — silinecek id'ler + onlara bakan mantıksal
  //    referanslar (FK yok; referanslar match_id kolonlarında yaşıyor).
  // TAM SATIR DÖKÜMÜ (select "*"): sİLME ÖNCESİ ANLIK GÖRÜNTÜ. 16.12.2026
  // kazası: kaynak senkron sırasında öldü, 324 satır silindi ve hiçbiri
  // geri gelmedi. Artık senkron patlarsa VEYA tek satır bile eklenmezse bu
  // döküm aynı id'lerle geri yazılır — match_results/match_predictions
  // bağları da korunur.
  const { data: eskiMacSatirlari, error: secimHatasi } = await supabase
    .from("tasks_assignments")
    .select("*")
    .in("task_type", MAC_TURLERI);
  if (secimHatasi) {
    return NextResponse.json(
      { ok: false, error: `Maç satırları okunamadı: ${secimHatasi.message}` },
      { status: 500 }
    );
  }
  const silinecekIdler = new Set((eskiMacSatirlari || []).map((t) => t.id));

  // ANLIK GÖRÜNTÜYÜ GERİ YÜKLE — aynı id'lerle insert, 200'lük dilimler.
  const geriYukle = async (): Promise<number> => {
    const satirlar = (eskiMacSatirlari || []) as Record<string, unknown>[];
    let geri = 0;
    for (let i = 0; i < satirlar.length; i += 200) {
      const dilim = satirlar.slice(i, i + 200);
      const { error } = await supabase.from("tasks_assignments").insert(dilim);
      if (!error) geri += dilim.length;
    }
    return geri;
  };

  const [{ data: sonucSatirlari }, { data: tahminSatirlari }] =
    await Promise.all([
      supabase.from("match_results").select("id, match_id"),
      supabase
        .from("match_predictions")
        .select("id, match_id, match_title"),
    ]);
  const etkilenenSonuclar = (sonucSatirlari || []).filter(
    (r: { match_id: string | null }) =>
      r.match_id && silinecekIdler.has(r.match_id)
  );
  const etkilenenTahminler = (tahminSatirlari || []).filter(
    (r: { match_id: string | null }) =>
      r.match_id && silinecekIdler.has(r.match_id)
  );

  // 3) SİL.
  const { count: silinen, error: silmeHatasi } = await supabase
    .from("tasks_assignments")
    .delete({ count: "exact" })
    .in("task_type", MAC_TURLERI);
  if (silmeHatasi) {
    return NextResponse.json(
      { ok: false, error: `Maç satırları silinemedi: ${silmeHatasi.message}` },
      { status: 500 }
    );
  }

  // 4) CORUMFİT SENKRONU (aynı çekirdek fonksiyon; tüm ligler, İkbal
  //    süzgeci YOK — puan durumu lig genelinin tamamına muhtaç).
  const senkron = await corumfitSenkronuCalistir({
    url,
    tumLiglerIsteniyor: true,
    sadeceIkbal: false,
    supabase,
  });

  // ÇÖKÜŞ KURTARMASI: senkron patlarsa ya da (kaynak boş/ölü olduğu hâlde
  // "başarılı" dönüp) TEK SATIR BİLE eklenmezse sildiğimizi geri yazarız.
  // 16.12.2026 kazasının kalıcı ilacı budur.
  const kurtarmaGerekli = !senkron.ok || ((silinen ?? 0) > 0 && senkron.insertedCount === 0);
  if (kurtarmaGerekli) {
    const geri = await geriYukle();
    return NextResponse.json(
      {
        ok: false,
        kod: "senkron_basarisiz_geri_yuklendi",
        error:
          `${!senkron.ok ? senkron.error : "Kaynak yanıt verdi ama tek satır eklenemedi"} — ` +
          `${silinen ?? 0} maç satırı silinmişti, ${geri} tanesi ANLIK GÖRÜNTÜDEN geri yüklendi. ` +
          "Görev bayrağı yazılmadı; kaynak düzelince görevi tekrar çalıştırın.",
        silinen: silinen ?? 0,
        geri_yuklenen: geri,
      },
      { status: 502 }
    );
  }

  // 5) GERİ BAĞLAMA — match_results / match_predictions match_id'lerini
  //    (başlık + tarih) yeni satırlarla eşleştir.
  const { data: yeniSatirlar } = await supabase
    .from("tasks_assignments")
    .select("id, title, event_date, age_group, lig_grubu")
    .in("task_type", MAC_TURLERI);
  const idHarita = new Map<string, string>();
  for (const t of yeniSatirlar || []) {
    const k = `${(t.title || "").trim().toLocaleLowerCase("tr-TR")}__${(
      t.event_date || ""
    ).slice(0, 10)}`;
    if (!idHarita.has(k)) idHarita.set(k, t.id);
  }
  const eskiBilgi = new Map(
    (eskiMacSatirlari || []).map((t) => [
      t.id,
      {
        key: `${(t.title || "").trim().toLocaleLowerCase("tr-TR")}__${(
          t.event_date || ""
        ).slice(0, 10)}`,
      },
    ])
  );

  let yenidenBaglanan = 0;
  const yetimKalan: { tablo: string; id: string; sebep: string }[] = [];

  // TOPLU + PARALEL GERİ BAĞLAMA (17.12 düzenlemesi): eskiden satır başına
  // SERİ `await update` (N+1) gidiyordu. Her satıra KENDİ maçının yeni id'si
  // gittiği için tek istekte "her satıra farklı değer" PostgREST'te mümkün
  // değil; ama aynı maça bakan birçok satır (özellikle match_predictions —
  // her kullanıcının tahmini ayrı satır) AYNI değeri alır. Bu yüzden id'ler
  // hedef match_id başına gruplanır, her grup `.in("id", ...)` ile tek
  // update'lenir (500'lük dilimler) ve gruplar sınırlı paralellikle koşar.
  type BaglamaIsi = {
    tablo: "match_results" | "match_predictions";
    yeniId: string;
    idler: string[];
  };
  const baglamaIsleri: BaglamaIsi[] = [];
  const gruplaVePlanla = (
    tablo: BaglamaIsi["tablo"],
    satirlar: { id: string; match_id: string | null }[]
  ) => {
    const gruplar = new Map<string, string[]>();
    for (const r of satirlar) {
      const eski = r.match_id ? eskiBilgi.get(r.match_id) : undefined;
      const yeniId = eski ? idHarita.get(eski.key) : undefined;
      if (!yeniId) {
        yetimKalan.push({
          tablo,
          id: r.id,
          sebep: "yeni satırda aynı başlık+tarih bulunamadı",
        });
        continue;
      }
      const liste = gruplar.get(yeniId);
      if (liste) liste.push(r.id);
      else gruplar.set(yeniId, [r.id]);
    }
    for (const [yeniId, idler] of gruplar) {
      for (let i = 0; i < idler.length; i += 500) {
        baglamaIsleri.push({ tablo, yeniId, idler: idler.slice(i, i + 500) });
      }
    }
  };
  gruplaVePlanla("match_results", etkilenenSonuclar);
  gruplaVePlanla("match_predictions", etkilenenTahminler);

  // Hata anlamı korunur: `.in` tümcesi atomiktir, grup ya tümüyle ya hiç
  // yazılmaz; başarısız grubun tüm id'leri yetimKalan'a yazılır, diğer
  // gruplar bundan etkilenmez (eskisi de satır başına bağımsız hataydı).
  const PARALEL_MAX = 10;
  for (let i = 0; i < baglamaIsleri.length; i += PARALEL_MAX) {
    const sonuclar = await Promise.all(
      baglamaIsleri.slice(i, i + PARALEL_MAX).map(async (is) => {
        const { error } = await supabase
          .from(is.tablo)
          .update({ match_id: is.yeniId })
          .in("id", is.idler);
        return { is, error };
      })
    );
    for (const { is, error } of sonuclar) {
      if (error) {
        for (const id of is.idler) {
          yetimKalan.push({ tablo: is.tablo, id, sebep: error.message });
        }
      } else {
        yenidenBaglanan += is.idler.length;
      }
    }
  }

  // 6) LİG ÖZETİ — yeni satırlardan etiket → gruplar.
  const ligHarita = new Map<string, Set<string>>();
  for (const t of yeniSatirlar || []) {
    const etiket =
      t.age_group ||
      ligEtiketiNormalizeEt(t.age_group ?? null, null);
    const set = ligHarita.get(etiket) ?? new Set<string>();
    const grup = (t as { lig_grubu?: string | null }).lig_grubu;
    if (grup) set.add(grup);
    ligHarita.set(etiket, set);
  }
  const ligler = Array.from(ligHarita.entries())
    .sort((a, b) => a[0].localeCompare(b[0], "tr"))
    .map(([etiket, gruplar]) => ({
      etiket,
      gruplar: Array.from(gruplar).sort((a, b) => a.localeCompare(b, "tr")),
    }));

  // 7) GÖREV BAYRAĞI — başarıdan sonra; tekrar çağırma 409 alır.
  const ozet = {
    calisildi: new Date().toISOString(),
    silinen: silinen ?? 0,
    eklenen: senkron.insertedCount,
    skor_guncellenen: senkron.updated,
    yeniden_baglanan: yenidenBaglanan,
    yetim_kalan: yetimKalan.length,
    url,
  };
  await supabase
    .from("club_settings")
    .upsert(
      { key: BAYRAK_ANAHTAR, value: JSON.stringify(ozet) },
      { onConflict: "key" }
    );

  return NextResponse.json({
    ok: true,
    silinen: silinen ?? 0,
    eklenen: senkron.insertedCount,
    skor_guncellenen: senkron.updated,
    atlanan: senkron.skipped,
    yeniden_baglanan: yenidenBaglanan,
    yetim_kalan: yetimKalan,
    ligler,
    mesaj: senkron.message,
  });
}
