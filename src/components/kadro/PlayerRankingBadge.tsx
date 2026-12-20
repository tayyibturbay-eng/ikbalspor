"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { buildOverallLeaderboard, PlayerGoalStats } from "@/lib/goal-scoring";
import { LeaderboardPodium } from "./LeaderboardPodium";

const supabase = createClient();

interface PlayerRow {
  id: string;
  full_name: string;
  age_group: string;
  photo_url?: string | null;
  skill_points?: number | null;
}

interface PlayerRankingBadgeProps {
  playerId: string;
  showFullLeaderboard?: boolean;
}

export function PlayerRankingBadge({
  playerId,
  showFullLeaderboard = true,
}: PlayerRankingBadgeProps) {
  const [players, setPlayers] = useState<PlayerRow[]>([]);

  useEffect(() => {
    if (!playerId) return;
    let active = true;

    (async () => {
      // K2 okuma göçü: anon players tablosunu kaybediyor; sıralama listesi
      // 5 kolonuyla PII'siz players_halka view'ından geliyor.
      const { data } = await supabase
        .from("players_halka")
        .select("id, full_name, age_group, photo_url, skill_points");
      if (active && data) setPlayers(data as PlayerRow[]);
    })();

    return () => {
      active = false;
    };
  }, [playerId]);

  const ranked = useMemo(() => {
    if (players.length === 0) return [];
    const stats: PlayerGoalStats[] = players.map((p) => ({
      player_id: p.id,
      full_name: p.full_name,
      age_group: p.age_group,
      photo_url: p.photo_url,
      total_goals: 0,
      matches_played_or_scored: 0,
      base_points: Number(p.skill_points ?? 0),
    }));
    return buildOverallLeaderboard(stats);
  }, [players]);

  const myRankInfo = useMemo(() => {
    if (!playerId || ranked.length === 0) return null;
    const found = ranked.find((r) => r.player_id === playerId) || null;
    return found ? { ...found, totalPlayers: ranked.length } : null;
  }, [ranked, playerId]);

  if (!playerId || !myRankInfo) return null;

  return (
    <div className="space-y-4 tabular-nums">
      {!showFullLeaderboard && (
        <div className="k-sahne text-white rounded-3xl p-5 flex items-center justify-between gap-4 shadow-md">
          <div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-amber-200 font-black">
              Kulüp Ortak Sıralaması
            </div>
            <div className="k-posta text-2xl text-white mt-0.5">
              #{myRankInfo.rank}{" "}
              <span className="text-xs font-sans font-semibold text-slate-200">
                / {myRankInfo.totalPlayers} sporcu
              </span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-base font-black text-amber-300">
              {myRankInfo.overall_points} OVR • Toplam:{" "}
              {myRankInfo.total_earned_points ?? 0}p
            </div>
            <div className="text-[11px] font-bold text-slate-200">
              {myRankInfo.age_group}
            </div>
          </div>
        </div>
      )}

      {showFullLeaderboard && (
        <LeaderboardPodium rankings={ranked} currentPlayerId={playerId} />
      )}
    </div>
  );
}