"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubLiveUpdates } from "@/lib/realtime-club";
import {
  AnnouncementCard,
  AnnouncementItem,
} from "@/components/ikbal/AnnouncementCard";
import { BolumBasligi, Iskelet, Sira, SiraOgesi, Vitrin } from "@/components/ikbal/Motion";

const supabase = createClient();

function formatDateTR(raw?: string | null): string {
  if (!raw) return "";
  const dt = new Date(raw);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toLocaleDateString("tr-TR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  }
  return raw.slice(0, 10);
}

export default function BildirimlerPage() {
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAllAnnouncements = useCallback(async () => {
    try {
      const { data } = await supabase
        .from("club_messages")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);

      const list = ((data as AnnouncementItem[] | null) || []).filter((m) => {
        const rawObj = m as AnnouncementItem & { title?: string | null };
        const txt = `${rawObj.title || ""} ${m.body || ""} ${
          m.message_text || ""
        }`.trim();
        if (!txt) return false;
        if (txt.startsWith("İletişim Mesajı")) return false;
        if (txt.includes("[MEDYA:")) return false;
        if (txt.startsWith("Medya •")) return false;
        return true;
      });

      setAnnouncements(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAllAnnouncements();
    }, 0);

    const unsubscribe = subscribeClubLiveUpdates(
      supabase,
      () => {
        void loadAllAnnouncements();
      },
      "bildirimler-page-live"
    );

    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [loadAllAnnouncements]);

  return (
    <div className="space-y-6 tabular-nums">
      <Vitrin className="k-artik p-5 sm:p-7 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <BolumBasligi
            koz="Kulüp İletişim Merkezi"
            baslik="Tüm Kulüp Duyuruları & Bildirimler"
          />
          <Link
            href="/"
            className="k-buton k-buton--hayalet !py-2 !px-3.5 !text-xs"
          >
            ← Ana Sayfa
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <Iskelet key={i} className="h-20 w-full" radius={16} />
            ))}
          </div>
        ) : announcements.length === 0 ? (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
            Henüz yayınlanmış duyuru veya bildirim bulunmuyor.
          </div>
        ) : (
          <Sira className="space-y-3.5">
            {announcements.map((item) => {
              const dateText = formatDateTR(
                (item as AnnouncementItem & { created_at?: string | null })
                  .created_at
              );
              return (
                <SiraOgesi key={item.id}>
                  <div className="space-y-1">
                    <AnnouncementCard announcement={item} />
                    {dateText && (
                      <div className="px-1 text-[11px] font-bold text-[var(--text-muted)]">
                        Tarih: {dateText}
                      </div>
                    )}
                  </div>
                </SiraOgesi>
              );
            })}
          </Sira>
        )}
      </Vitrin>
    </div>
  );
}