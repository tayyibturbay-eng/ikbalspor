import type { SupabaseClient } from "@supabase/supabase-js";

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
 */
async function cekFixtureData(
  supabase: SupabaseClient
): Promise<FixtureData> {
  const [tumSatirlar, scoresRes] = await Promise.all([
    (async () => {
      const birikim: FixtureRow[] = [];
      for (let from = 0; from < 5000; from += 500) {
        const { data, error } = await supabase
          .from("tasks_assignments")
          .select("*")
          .order("event_date", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + 499);
        if (error || !data) break;
        birikim.push(...(data as FixtureRow[]));
        if (data.length < 500) break;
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
