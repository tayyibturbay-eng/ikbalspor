import type {
  RealtimePostgresChangesPayload,
  SupabaseClient,
} from "@supabase/supabase-js";

export interface ClubTableSpec {
  table: string;
  /** Supabase realtime filtresi, ör. "player_id=eq.<uuid>". */
  filter?: string;
}

export interface ClubTableEvent {
  table: string;
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, unknown>;
  old: Record<string, unknown>;
}

/**
 * DAR abone listesi: sayfanın GERÇEKTEN ihtiyaç duyduğu tablolar + gelen
 * payload'ı toplu halde (≈180 ms'lik burst biriktirilerek) callback'e iletir.
 * Tam yeniden-çekme yalnız bağlantı kopub geri gelince (onReload) yapılır —
 * eski "her değişiklikte tüm sorguları tekrar at" kalıbının yerine geçer.
 * Bulk senkronlarda (Corumfit yüzlerce satır yazar) tek tek upsert yerine
 * tek tam tazeleme daha ucuz olduğundan büyük toplar onReload'a düşer.
 */
export function subscribeClubTables(opts: {
  supabase: SupabaseClient;
  tables: Array<string | ClubTableSpec>;
  onEvents: (events: ClubTableEvent[]) => void;
  onReload?: () => void;
  channelName: string;
  /** Bu eşiği aşan toplu değişiklik tek tam tazelemeye düşer. */
  bulkThreshold?: number;
}): () => void {
  let buffer: ClubTableEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let everSubscribed = false;

  const flush = () => {
    timer = null;
    if (stopped || buffer.length === 0) return;
    const batch = buffer;
    buffer = [];
    if (batch.length > (opts.bulkThreshold ?? 120) && opts.onReload) {
      opts.onReload();
    } else {
      opts.onEvents(batch);
    }
  };

  let channel = opts.supabase.channel(opts.channelName);
  for (const spec of opts.tables) {
    const s = typeof spec === "string" ? { table: spec } : spec;
    const config: {
      event: "*";
      schema: "public";
      table: string;
      filter?: string;
    } = { event: "*", schema: "public", table: s.table };
    if (s.filter) config.filter = s.filter;
    channel = channel.on(
      "postgres_changes",
      config,
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        const eventType = payload.eventType;
        buffer.push({
          table: s.table,
          eventType,
          new: (payload.new as Record<string, unknown>) || {},
          old: (payload.old as Record<string, unknown>) || {},
        });
        if (timer) clearTimeout(timer);
        timer = setTimeout(flush, 180);
      }
    );
  }

  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      // İlk SUBSCRIBED sessiz; sonraki her SUBSCRIBED = kopuş sonrası
      // yeniden bağlanma → kaçırılan olaylar için tek tam tazeleme.
      if (everSubscribed) opts.onReload?.();
      everSubscribed = true;
    }
  });

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    buffer = [];
    void opts.supabase.removeChannel(channel);
  };
}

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
