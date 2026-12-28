import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 28.12 kolon projeksiyonu: select("*") yerine aşağıdaki kolon listesi
 * çekiliyor (cekFixtureData). LISTENEN YERLER: MacMerkeziView (kart + puan
 * durumu), PlayerPuanDurumuSection ve ikbalMacMi(). `opponent` bilerek
 * listede YOK — tasks_assignments'ta öyle bir kolon yok (select("*")'ta
 * undefined geliyordu; kolon listesinde sorgu 42703 patlar; home-data.ts
 * :165'teki aynı tuzak). Tip'te durma sebebi savunmacı `|| opponent`
 * zincirlerinin mobil ikizlerle aynı şekli koruması.
 */
export const FIXTURE_SELECT =
  "id,title,task_type,age_group,lig_grubu,event_date,match_time,location,home_team,away_team,home_goals,away_goals,score,week";

export interface FixtureRow {
  id: string;
  title?: string | null;
  task_type?: string | null;
  age_group?: string | null;
  /** Ligin A/B alt grup etiketi ("A Grubu"); 2026-12-16 migration'ıyla dolar. */
  lig_grubu?: string | null;
  event_date?: string | null;
  match_time?: string | null;
  location?: string | null;
  home_team?: string | null;
  away_team?: string | null;
  opponent?: string | null;
  home_goals?: number | null;
  away_goals?: number | null;
  score?: string | null;
  /** Hafta numarası — corumfit-sync yazıyor (tasks_assignments.week); UI'da
   *  "Hafta N" rozeti için (Maç Merkezi, 18.12). Eski satırlarda NULL gelir. */
  week?: number | string | null;
}

export interface MatchScoreRow {
  match_id: string;
  home_goals?: number | null;
  away_goals?: number | null;
}

export interface FixtureData {
  matches: FixtureRow[];
  scores: MatchScoreRow[];
}

/* ------------------------------------------------------------------ */
/*  MODÜL DÜZEYİ ÖNBELLEK — 2026-12-17                                 */
/*                                                                     */
/*  fetchFixtureData her mount'ta baştan çalışıyordu: tasks_assignments */
/*  sayfalama turu + match_results isteği. İstemcide FiksturView ve     */
/*  PlayerPuanDurumuSection AYNI singleton client'ı paylaşır             */
/*  (lib/supabase/client.ts), fikstür↔sporcu gezinmesinde her tam       */
/*  lig (~400+ satır) yeniden iniyordu.                                 */
/*                                                                     */
/*  Anahtar SupabaseClient ÖRNEĞİ (WeakMap):                            */
/*   - İstemci: singleton → bileşenler arası paylaşım, mount fırtınası  */
/*     ve gezinme tekrarı tek çekime iner.                              */
/*   - Sunucu: createServerSupabaseClient() her çağrıda YENİ örnek      */
/*     döner → istekler arası hiçbir veri paylaşılmaz (RLS sızıntısı    */
/*     imkânsız); sayfa zaten unstable_cache/revalidate=45 ile           */
/*     önbellekli, WeakMap sadece aynı render içindeki eşzamanlı          */
/*     çağrıları birleştirir.                                           */
/*   - WeakMap olduğu için client çöp toplayıcıya yenik düşünce girdi    */
/*     de düşer; uzun ömürlü sızıntı yok.                               */
/*                                                                     */
/*  TTL 2 dk: fikstür/skor canlısı realtime ile zaten geliyor            */
/*  (FiksturView applyFixtureEvents). Önbellek yalnız mount-tekerrürünü */
/*  keser; bayatlık tavanı TTL'dir — realtime kopmasında reload en      */
/*  kötü 2 dk eski snapshot döner, sonra taze çekilir.                  */
/*                                                                     */
/*  Dönen nesne PAYLAŞILIR ve salt-okunur kabul edilir: FiksturView      */
/*  güncellemeyi prev.slice()/filter() kopyası üzerinde yapar,           */
/*  PlayerPuanDurumuSection yalnız okur — kanıtlı, önbellek mutasyona   */
/*  uğramıyor.                                                           */
/* ------------------------------------------------------------------ */
const FIXTURE_CACHE_TTL_MS = 2 * 60 * 1000;

interface FixtureCacheEntry {
  promise: Promise<FixtureData>;
  /** Uçarken Infinity (eşzamanlı çağıran aynı söze bağlanır),
   *  çözülünce Date.now() + TTL; hata girişimi önbelleğe alınmaz. */
  expiresAt: number;
}

const fixtureCache = new WeakMap<SupabaseClient, FixtureCacheEntry>();

export function fetchFixtureData(
  supabase: SupabaseClient
): Promise<FixtureData> {
  const cached = fixtureCache.get(supabase);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;

  const promise = cekFixtureData(supabase).then(
    (veri) => {
      const guncel = fixtureCache.get(supabase);
      if (guncel && guncel.promise === promise) {
        fixtureCache.set(supabase, {
          promise,
          expiresAt: Date.now() + FIXTURE_CACHE_TTL_MS,
        });
      }
      return veri;
    },
    (hata) => {
      // Başarısız çekim önbelleğe alınmaz: sonraki mount anında dener.
      const guncel = fixtureCache.get(supabase);
      if (guncel && guncel.promise === promise) fixtureCache.delete(supabase);
      throw hata;
    }
  );

  // Girdiyi ilk await'den ÖNCE yaz: eşzamanlı çağıranlar (StrictMode
  // çift mount, realtime onReload fırtınası, iki bileşen) bu söze bağlanır.
  fixtureCache.set(supabase, { promise, expiresAt: Infinity });
  return promise;
}

/**
 * PUAN DURUMU LİG GENELİNİN TÜM MAÇLARINA MUHTAÇ: Corumfit senkronu
 * 350+ maç yazar, Supabase tek istekte ~1000 satır döner; yine de
 * sabit limit yerine sayfalarca çekiyoruz ki sezon büyüse de tablo
 * eksik hesaplanmasın. Liste tarafında ikbalMacMi() süzgeci çalışır.
 * Eskiden burada bir .limit(120) vardı — sezon ilerledikçe maç kesme
 * riski taşıyordu; sayfalamalı çekim o riski kapatır.
 *
 * 28.12 iki onarım: (1) select("*") → FIXTURE_SELECT kolon projeksiyonu;
 * (2) sayfalar SERİ beklemeden çekiliyor — 0. sayfa gelir, dolu (500) ise
 * kalan sayfalar (500..4500) Promise.all ile PARALEL istenir ve kısa
 * dönen ilk sayfada biriktirme durdurulur. Turların toplam süresi tek
 * sayfa süresine iner; sıralama event_date,id olduğu için paralel sonuçlar
 * sırayla biriktirilir (dizin sırası = sayfa sırası). 28.12'de event_date
 * penceresi BİLEREK eklenmedi — sezon sınırı yok, eski limit(120) tuzağına
 * dönüş olur (yukarıdaki not).
 */
const SAYFA_BOYU = 500;
const MAKS_SAYFA_SAYISI = 10; // 500 × 10 = 5000 satır tavanı (eski davranışla aynı)

async function fixtureSayfasi(
  supabase: SupabaseClient,
  from: number
): Promise<FixtureRow[] | null> {
  const { data, error } = await supabase
    .from("tasks_assignments")
    .select(FIXTURE_SELECT)
    .order("event_date", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + SAYFA_BOYU - 1);
  if (error || !data) return null;
  return data as FixtureRow[];
}

async function cekFixtureData(
  supabase: SupabaseClient
): Promise<FixtureData> {
  const [tumSatirlar, scoresRes] = await Promise.all([
    (async () => {
      const birikim: FixtureRow[] = [];
      const ilk = await fixtureSayfasi(supabase, 0);
      if (ilk) {
        birikim.push(...ilk);
        if (ilk.length === SAYFA_BOYU) {
          // Sayfa 0 dolu: kalan sayfalar paralel; kısa dönen ilk sayfada dur.
          const kalanlar = await Promise.all(
            Array.from(
              { length: MAKS_SAYFA_SAYISI - 1 },
              (_, i) => fixtureSayfasi(supabase, (i + 1) * SAYFA_BOYU)
            )
          );
          for (const sayfa of kalanlar) {
            if (!sayfa) break; // hata: eski seri döngü gibi birikeni döndürür
            birikim.push(...sayfa);
            if (sayfa.length < SAYFA_BOYU) break;
          }
        }
      }
      return birikim;
    })(),
    supabase
      .from("match_results")
      .select("match_id, home_goals, away_goals"),
  ]);

  return {
    matches: tumSatirlar,
    scores: (scoresRes.data as MatchScoreRow[] | null) || [],
  };
}
