import type { SupabaseClient } from "@supabase/supabase-js";

export function subscribeClubLiveUpdates(
  supabase: SupabaseClient,
  onAnyChange: () => void,
  channelName = "ikbalspor-live-sync"
): () => void {
  const channel = supabase
    .channel(channelName)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "club_messages" },
      () => onAnyChange()
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "prayer_attendance" },
      () => onAnyChange()
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "tasks_assignments" },
      () => onAnyChange()
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "match_predictions" },
      () => onAnyChange()
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "players" },
      () => onAnyChange()
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}
