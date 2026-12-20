import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti, metinTemizle } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * K2 OKUMA GÖÇÜ (§c-3) — GET /api/admin/players
 * Kaynak: docs/K2-OKUMA-GOÇU.md bölüm (c): "tam satırlar (PII dahil, sıralı);
 * ?id= ile tek satır (cihaz-kilidi modalı)". 20261220180000_k2_select_daraltma
 * .sql players SELECT'ini kapattığında panel kadrosu YALNIZ bu uçtan
 * beslenecek (kamu listeleri players_halka view'ına geçer; bu uç PANEL/mobil
 * staff okumasıdır). YAZMA DEĞİLDİR: insert/update/delete halen
 * POST /api/admin/record, PIN halen player-pin, cihaz kilidi halen
 * player-device-lock ucunda.
 *
 * TÜKETİCİLER ve TÜKETTİKLERİ KOLONLAR (20.12 kod dökümü):
 *  - web PlayersTab.tsx liste+form: full_name, birth_date (form/TFF motoru
 *    :222-223,:842-843,:1331), age_group, secondary_age_group,
 *    representative_group, is_representative, position, jersey_number,
 *    parent_phone (:1605 form), player_code, license_no (:1663 form + arama),
 *    skill_points (liste/− kartı), bound_device_id (:1754 kilit durumu);
 *    arama alanları :316-321: full_name, player_code, license_no, age_group,
 *    secondary_age_group.
 *  - web admin/page.tsx:518-523,596-598 şu an select("*") + birth_date artan
 *    (nulls son) — uç bu sırayı korur.
 *  - Diğer panel tüketicileri (MatchResultsTab.tsx:440,:556; DocumentsTab,
 *    QrAttendanceTab roster'ı; DuesTab CSV :815) page'teki AYNI state'i
 *    paylaşıyor: goals_scored, photo_url, welcome_bonus_claimed ve
 *    dolayısıyla kümenin tamamı dönmeli. ("points" kolonu players'ta YOK —
 *    20.12 42703 kanıtı; select("*") da döndürmüyordu.)
 *  - mobil StaffPlayersScreen/PlayerFormModal (docs §c tablosu): parent_phone,
 *    birth_date, license_no, bound_device_id + tam kadro.
 *
 * BİLEREK DIŞARIDA BIRAKILANLAR:
 *  - player_pin / pin_hash / pin_changed: FAZ1.1 (20261201140000:128-130) bu
 *    kolonları players'tan DÜŞÜRDÜ (PIN artık player_credentials). Panelde
 *    düzenleme formunun "Şifre" kutusu bugün de boş gelir; PIN yazımı
 *    /api/admin/player-pin'de kalır.
 *  - nationality_status / own_category_matches_count: varlıkları doğrulanmadı
 *    (kadro-kur/page.tsx:299-302'deki 42703 yedek dalı "şemada olmayabilirler"
 *    kanıtı — docs §b-4). Aşağıdaki ECNEBI listesi gibi eklenmeleri gerekirdi;
 *    bugünkü panel okumaları bunları players'tan değil ayrı sorgulardan alıyor.
 *  - tff_kisi_id KODDA HİÇBİR OKUYUCUSU OLMASINA RAĞMEN listededir: FAZ1
 *    grant'inde (20261201120000:482) ve panelin select("*") kümesinde duruyor;
 *    göç "davranışsız" kalsın diye tam satırda taşınır (docs §g'nin kapanış
 *    kararı istemci ACL'inedir, service_role okumasına değil).
 *
 * Yetki: personeliDogrula (HER personel — kadro sekmesi bugün antrenör
 * çereziyle de açık; PII görme yetkisi bugünkü panel yetkisiyle birebir).
 *
 * Parametreler:
 *  - ?id=<uuid>                → yalnız o satır (cihaz kilidi modalı, docs §c-3)
 *  - ?q=                       → full_name/player_code/license_no/age_group/
 *                                 secondary_age_group arama (PlayersTab'ın JS
 *    filtresinin birebir karşılığı; küçük kulüp: 500 satırlık kümede JS)
 *  - ?yas_grubu= (ya da ?age_group=) → age_group VEYA secondary_age_group eşitliği
 *
 * Sınırlar: 500 satır (birth_date artan, nulls son — panel sırası) + head-count
 * `toplam`. Hız sınırı: 120 / 10 dk / IP.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAKS_SATIR = 500;

/** FAZ1 kolon grant listelerinde (20261201120000:464-483) tek tek kanıtlı. */
const KOLONLAR_GUVENLI = [
  "id",
  "player_code",
  "full_name",
  "birth_date",
  "age_group",
  "secondary_age_group",
  "representative_group",
  "is_representative",
  "position",
  "jersey_number",
  "parent_phone",
  "license_no",
  "tff_kisi_id",
  "bound_device_id",
  "created_at",
  "photo_url",
  "avatar_url",
  "card_theme",
  "card_badge",
  "card_title",
  "card_motto",
  "skill_points",
  "streak_count",
  "goals_scored",
  "stat_pac",
  "stat_sho",
  "stat_pas",
  "stat_dri",
  "stat_def",
  "stat_phy",
  "pace",
  "shooting",
  "passing",
  "dribbling",
  "defending",
  "physical",
];

/** Sonradan eklenen kolonlar: migration henüz koşmamışsa 42703'te tek tek düşer
 *  (welcome_bonus_claimed → 20261213000000). "points" 20.12'de çıkarıldı:
 *  kolon players'ta YOK (view CREATE 42703 kanıtı) — her istekte gereksiz
 *  düşürme turu harcıyordu. */
const KOLONLAR_ECNEBI = ["welcome_bonus_claimed"];

type SatirHatasi = { code?: string; message?: string } | null;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/** 42703'te suçlu kolonu düşürüp tekrar dener (requests/prayer uçlarıyla aynı
 *  kalıp). Panel insert'lerindeki "kolon yoksa düşür ve tekrar dene" geleneğinin
 *  okuma karşılığıdır. */
async function kolonGuvenli(
  yap: (selec: string) => PromiseLike<{ data: unknown; error: SatirHatasi; count: number | null }>,
  kolonlar: string[]
): Promise<{ data: Record<string, unknown>[]; dusurulen: string[]; error: SatirHatasi; toplam: number | null }> {
  let kalan = [...kolonlar];
  const dusurulen: string[] = [];
  for (let deneme = 0; deneme < 8; deneme += 1) {
    const { data, error, count } = await yap(kalan.join(", "));
    if (!error) {
      return { data: (data ?? []) as Record<string, unknown>[], dusurulen, error: null, toplam: count };
    }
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

  const limit = sinirla(`oku:kadro:${istemciIp(req)}`, 120, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla veri çekme denemesi. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/players: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const p = new URL(req.url).searchParams;
  const tekId = metinTemizle(p.get("id"), 40);
  if (tekId && !UUID.test(tekId)) {
    return reddet(400, "id parametresi UUID biçiminde olmalı.", "bad_param");
  }
  const q = metinTemizle(p.get("q"), 100).toLowerCase();
  const yasGrubu = metinTemizle(p.get("yas_grubu") || p.get("age_group"), 40);

  try {
    const sonuc = await kolonGuvenli(
      (selec) => {
        const taban = supabase.from("players").select(selec, { count: "exact" });
        if (tekId) return taban.eq("id", tekId).limit(1);
        // Panelin sırası (admin/page.tsx:522): doğum tarihi artan, boşlar en sonda.
        return taban.order("birth_date", { ascending: true, nullsFirst: false }).limit(MAKS_SATIR);
      },
      [...KOLONLAR_GUVENLI, ...KOLONLAR_ECNEBI]
    );

    if (sonuc.error) {
      console.error("admin/players: okuma reddedildi", {
        kod: sonuc.error.code || "?",
        mesaj: (sonuc.error.message || "").slice(0, 300),
      });
      return reddet(502, "Kadro okunamadı (veritabanı).", "read_failed");
    }
    if (sonuc.dusurulen.length) {
      console.warn("admin/players: şemada olmayan kolonlar düşürüldü ->", sonuc.dusurulen.join(", "));
    }

    let veriler = sonuc.data;
    if (!tekId && q) {
      // PlayersTab.tsx:316-321'in arama alanları — küçük harf duyarlılığı
      // istemciyle aynı (toLowerCase, locale'süz).
      veriler = veriler.filter((r) =>
        [r.full_name, r.player_code, r.license_no, r.age_group, r.secondary_age_group].some(
          (v) => String(v ?? "").toLowerCase().includes(q)
        )
      );
    }
    if (!tekId && yasGrubu) {
      veriler = veriler.filter(
        (r) => String(r.age_group ?? "") === yasGrubu || String(r.secondary_age_group ?? "") === yasGrubu
      );
    }

    return NextResponse.json({
      ok: true,
      veriler,
      toplam: sonuc.toplam ?? veriler.length,
      ...(sonuc.dusurulen.length ? { dusurulenKolonlar: sonuc.dusurulen } : {}),
    });
  } catch (e) {
    console.error("admin/players: beklenmeyen hata", e instanceof Error ? e.message : e);
    return reddet(500, "Kadro okunurken sunucu hatası.", "read_failed");
  }
}
