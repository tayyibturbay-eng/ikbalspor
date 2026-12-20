import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti, metinTemizle } from "@/lib/rate-limit";
import { isPendingStatus } from "@/lib/membership-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * K2 OKUMA GÖÇÜ (§c-1) — GET /api/admin/requests
 * Kaynak: docs/K2-OKUMA-GOÇU.md bölüm (c): "membership_requests tam satır +
 * pending sayacı". 20261220180000_k2_select_daraltma.sql membership_requests
 * SELECT'ini anon/authenticated'ten aldığı gün panelin talep listesi YALNIZ
 * bu uçtan beslenecek; onay/ret/silme bundan önce olduğu gibi
 * POST /api/requests/decide'da kalır (bu uç YAZMA DEĞİL, salt okumadır).
 *
 * TÜKETİCİLER ve TÜKETTİKLERİ KOLONLAR (20.12 kod dökümü):
 *  - web RequestsTab.tsx: id, full_name, age_group, status (isPendingStatus),
 *    created_at, birth_date, parent_phone, position, notes.
 *  - mobil StaffRequestsScreen (clubDataService.ts:527-530): aynıları +
 *    license_no (:45,:47,:49 render).
 *  - mobil StaffHome sayaçları (clubDataService.ts:610-613): bekleyen sayısı.
 *  - web admin/page.tsx:600-602 şu an select("*") + created_at desc — uç bu
 *    sırayı ve tam satırı birebir korur ki sekme göçü Davranış DEĞİŞTİRMESİN.
 *
 * Yetki: personeliDogrula (HER personel). yoneticiMi DEĞİL — üyelik verisi
 * bugün panelde her personel sekmesine açık; dikey rol kapısı yalnız yazma
 * (decide) ucunda duruyor.
 *
 * Parametreler:
 *  - ?durum=bekliyor|bekleyen  → yalnız bekleyenler (RequestsTab "Bekleyen"
 *    sekmesi; eşleşme istemciyle BİREBİR aynı olsun diye SQL'de değil
 *    isPendingStatus ile JS'te yapılır — "bekliyor"/"beklemede"/"pending"
 *    varyantlarının tamamını o fonksiyon tanımlar)
 *  - ?durum=onayli             → bekleyen olmayanlar
 *  - ?q=                       → ad/telefon/yaş grubu arama (RequestsTab'ın
 *    istemci filtresinin aynısı; küçük kulüp: liste üstünde JS filtre)
 *  - yoksa tümü döner.
 *
 * Sınırlar: 500 satır (created_at desc) + `toplam` (tam satır sayısı,
 * head-count). Bu kulüp bugün 500'ün çok altında; limit yarınki büyüme için
 * tavan, `toplam` sayesinde kesme fark edilir. Hız sınırı: 120 istek / 10 dk
 * / IP (record ucunun okuma muadili).
 *
 * Kolon dayanıklılığı: guardian_name/guardian_phone gibi sonradan eklenmiş
 * kolonlar migration'ı henüz koşmamışsa select 42703 vermesin diye EXİST
 * listesi teker teker düşürülür (record route.ts:775-784'un welcome_bonus
 * yedeğinin okuma karşılığı). Düşürülen kolonlar yanıtta yer almaz.
 */

const MAKS_SATIR = 500;

/** Şemada OLDUĞU İKİ BAĞIMSIZ KANITLA doğrulanmış kolonlar (varlık riski yok). */
const KOLONLAR_GUVENLI = [
  "id",
  "full_name",
  "parent_name",
  "parent_phone",
  "birth_date",
  "age_group",
  "license_no",
  "position",
  "notes",
  "status",
  "created_at",
];

/** Kanıtı tek migration'a dayanan ek kolonlar: 42703 gelirse tek tek düşer. */
const KOLONLAR_ECNEBI = ["guardian_name", "guardian_phone"];

type SatirHatasi = { code?: string; message?: string } | null;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/**
 * Kolon düşürmeli select: 42703 "column ... does not exist" hatasında suçlu
 * kolonu listeden çıkarıp tekrar dener (en fazla 8 tur). Başka hata → olduğu
 * gibi döner. Dönen satırlar şemada GERÇEKTEN var olan kolonları taşır.
 */
async function kolonGuvenli(
  supabase: ReturnType<typeof createServerSupabaseClient>,
  kolonlar: string[]
): Promise<{ data: Record<string, unknown>[]; dusurulen: string[]; error: SatirHatasi; toplam: number | null }> {
  let kalan = [...kolonlar];
  const dusurulen: string[] = [];
  for (let deneme = 0; deneme < 8; deneme += 1) {
    const { data, error, count } = await supabase
      .from("membership_requests")
      .select(kalan.join(", "), { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(MAKS_SATIR);
    if (!error) return { data: (data ?? []) as unknown as Record<string, unknown>[], dusurulen, error: null, toplam: count };
    const mesaj = String(error.message || "");
    const eksik =
      String(error.code || "") === "42703"
        ? /column (?:\w+\.)?"?([A-Za-z_][A-Za-z0-9_]*)"? does not exist/i.exec(mesaj)?.[1]
        : undefined;
    if (eksik && kalan.includes(eksik)) {
      kalan = kalan.filter((k) => k !== eksik);
      dusurulen.push(eksik);
      continue;
    }
    return { data: [], dusurulen, error, toplam: null };
  }
  return {
    data: [],
    dusurulen,
    error: { code: "42703", message: "Kolon düşürme döngüsü 8 turu aştı." },
    toplam: null,
  };
}

export async function GET(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");

  const limit = sinirla(`oku:talep:${istemciIp(req)}`, 120, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla veri çekme denemesi. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/requests: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const p = new URL(req.url).searchParams;
  const durum = metinTemizle(p.get("durum"), 20).toLocaleLowerCase("tr-TR");
  const q = metinTemizle(p.get("q"), 100).toLocaleLowerCase("tr-TR");

  let sonuc;
  try {
    sonuc = await kolonGuvenli(supabase, [...KOLONLAR_GUVENLI, ...KOLONLAR_ECNEBI]);
  } catch (e) {
    console.error("admin/requests: beklenmeyen hata", e instanceof Error ? e.message : e);
    return reddet(500, "Talepler okunurken sunucu hatası.", "read_failed");
  }

  if (sonuc.error) {
    console.error("admin/requests: okuma reddedildi", {
      kod: sonuc.error.code || "?",
      mesaj: (sonuc.error.message || "").slice(0, 300),
    });
    return reddet(502, "Talepler okunamadı (veritabanı).", "read_failed");
  }
  if (sonuc.dusurulen.length) {
    console.warn("admin/requests: şemada olmayan kolonlar düşürüldü ->", sonuc.dusurulen.join(", "));
  }

  const satirlar = sonuc.data;
  // RequestsTab'ın durum sayaçları BEKLEYEN tanımını isPendingStatus'ten alır;
  // uç aynı fonksiyonu kullanır ki panel ile mobil aynı sayıyı görsün.
  const bekleyenSayisi = satirlar.filter((r) => isPendingStatus(String(r.status ?? ""))).length;

  let veriler = satirlar;
  if (durum === "bekleyen" || durum === "bekliyor" || durum === "pending") {
    veriler = veriler.filter((r) => isPendingStatus(String(r.status ?? "")));
  } else if (durum === "onayli" || durum === "onaylandi" || durum === "approved") {
    veriler = veriler.filter((r) => !isPendingStatus(String(r.status ?? "")));
  }
  if (q) {
    // RequestsTab.tsx:98-106: ad ya da telefon ya da yaş grubu (küçük harf).
    veriler = veriler.filter((r) => {
      const ad = String(r.full_name ?? "").toLocaleLowerCase("tr-TR");
      const tel = String(r.parent_phone ?? "");
      const grp = String(r.age_group ?? "").toLocaleLowerCase("tr-TR");
      return ad.includes(q) || tel.includes(q) || grp.includes(q);
    });
  }

  return NextResponse.json({
    ok: true,
    veriler,
    toplam: sonuc.toplam ?? satirlar.length,
    bekleyenSayisi,
    ...(sonuc.dusurulen.length ? { dusurulenKolonlar: sonuc.dusurulen } : {}),
  });
}
