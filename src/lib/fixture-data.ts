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

/**
 * PUAN DURUMU LİG GENELİNİN TÜM MAÇLARINA MUHTAÇ: Corumfit senkronu
 * 350+ maç yazar, Supabase tek istekte ~1000 satır döner; yine de
 * sabit limit yerine sayfalarca çekiyoruz ki sezon büyüse de tablo
 * eksik hesaplanmasın. Liste tarafında ikbalMacMi() süzgeci çalışır.
 * Eskiden burada bir .limit(120) vardı — sezon ilerledikçe maç kesme
 * riski taşıyordu; sayfalamalı çekim o riski kapatır.
 */
export async function fetchFixtureData(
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
