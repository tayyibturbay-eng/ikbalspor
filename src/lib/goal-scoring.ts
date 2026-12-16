export interface PlayerGoalStats {
  player_id: string;
  full_name: string;
  age_group: string;
  photo_url?: string | null;
  total_goals: number;
  matches_played_or_scored: number;
  base_points: number;
  total_earned_points?: number;
}

export interface RankedPlayer {
  player_id: string;
  full_name: string;
  age_group: string;
  photo_url?: string | null;
  overall_points: number;
  total_earned_points?: number;
  rank: number;
}

export function buildOverallLeaderboard(
  players: PlayerGoalStats[]
): RankedPlayer[] {
  const sorted = [...players].sort((a, b) => {
    if (b.base_points !== a.base_points) {
      return b.base_points - a.base_points;
    }
    return a.full_name.localeCompare(b.full_name, "tr-TR");
  });

  return sorted.map((p, index) => ({
    player_id: p.player_id,
    full_name: p.full_name,
    age_group: p.age_group,
    photo_url: p.photo_url,
    overall_points: p.base_points,
    total_earned_points: p.total_earned_points ?? p.base_points,
    rank: index + 1,
  }));
}