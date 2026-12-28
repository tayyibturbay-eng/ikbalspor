"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { sbAsync } from "@/lib/supabase/lazy";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
import { AnnouncementCard } from "@/components/ikbal/AnnouncementCard";
import {
  publicAnnouncementMi,
  type AnnouncementItem,
} from "@/lib/announcements";
import { BolumBasligi, Iskelet, Sira, SiraOgesi, Vitrin } from "@/components/ikbal/Motion";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
// 28.12 TZ onarımı: buradaki yerel formatDateTR, timeZone verilmeden
// toLocaleDateString çağırıyordu — sunucu (UTC) ile istemci (TR) farklı gün
// basıp hydration mismatch üretiyordu. Ana sayfanın tek kaynağı artık burada:
// formatDateOnlyTR Europe/Istanbul sabitli, birebir aynı GG.AA.YYYY çıktısı.
import { formatDateOnlyTR } from "@/lib/home-data";

/**
 * BİLDİRİMLER GÖRÜNÜMÜ. İlk liste sunucudan gelir (page.tsx → unstable_cache);
 * realtime TEK tabloya (club_messages) abonedir ve payload'ı yerinde uygular.
 */
export default function BildirimlerView({
  initial,
}: {
  initial?: AnnouncementItem[] | null;
}) {
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>(
    () => initial ?? []
  );
  const [loading, setLoading] = useState<boolean>(!initial);

  const loadAllAnnouncements = useCallback(async () => {
    try {
      // supabase chunk'ı yalnız gerçekten gerektiğinde iner (HomeView deseni).
      const supabase = await sbAsync();
      const { data } = await supabase
        .from("club_messages")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);

      setAnnouncements(
        ((data as AnnouncementItem[] | null) || []).filter(
          publicAnnouncementMi
        )
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const applyAnnouncementEvents = useCallback(
    (events: ClubTableEvent[]) => {
      const upserts = new Map<string, AnnouncementItem>();
      const removes = new Set<string>();
      let fullReload = false;
      for (const e of events) {
        if (e.table !== "club_messages") continue;
        const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as AnnouncementItem;
        if (!row?.id) {
          fullReload = true;
          continue;
        }
        if (e.eventType === "DELETE") {
          removes.add(row.id);
        } else if (publicAnnouncementMi(row)) {
          upserts.set(row.id, row);
          removes.delete(row.id);
        } else {
          removes.add(row.id);
        }
      }
      if (upserts.size > 0 || removes.size > 0) {
        const adds = [...upserts.values()].sort((a, b) =>
          String(b.created_at || "").localeCompare(String(a.created_at || ""))
        );
        setAnnouncements((prev) =>
          [
            ...adds,
            ...prev.filter((a) => !upserts.has(a.id) && !removes.has(a.id)),
          ].slice(0, 50)
        );
      }
      if (fullReload) void loadAllAnnouncements();
    },
    [loadAllAnnouncements]
  );

  // Sunucu initial'ı varsa abonelik (ve supabase chunk'ı) ilk boyadan/LCP
  // yolundan Sonra başlar (HomeView deseni, timeout en geç 3 sn). initial
  // yoksa chunk zaten hemen gerekli — beklemeden başlar.
  useEffect(() => {
    let timer: number | undefined;
    let beklemeId: number | undefined;
    let iptal = false;
    let unsubscribe: (() => void) | null = null;

    const aboneOl = () => {
      void sbAsync().then((supabase) => {
        if (iptal) return;
        unsubscribe = subscribeClubTables({
          supabase,
          tables: ["club_messages"],
          channelName: "bildirimler-page-live",
          onEvents: applyAnnouncementEvents,
          onReload: () => {
            void loadAllAnnouncements();
          },
        });
      });
    };

    if (!initial) {
      timer = window.setTimeout(() => {
        void loadAllAnnouncements();
      }, 0);
      aboneOl();
    } else if (typeof window.requestIdleCallback === "function") {
      beklemeId = window.requestIdleCallback(aboneOl, { timeout: 3000 });
    } else {
      beklemeId = window.setTimeout(aboneOl, 1200);
    }
    return () => {
      iptal = true;
      if (timer) window.clearTimeout(timer);
      if (beklemeId !== undefined) {
        if (typeof window.cancelIdleCallback === "function") {
          window.cancelIdleCallback(beklemeId);
        } else {
          window.clearTimeout(beklemeId);
        }
      }
      unsubscribe?.();
    };
  }, [initial, loadAllAnnouncements, applyAnnouncementEvents]);

  return (
    <div className="space-y-8 tabular-nums">
      {/* 28.12: diğer tüm halka açık sayfaların ortak başlığı (k-sahne bandı +
          breadcrumb) bu sayfada eksikti. Navbar'da /bildirimler için ayrı
          etiket yok; ana sayfadaki "Duyurular →" bağlantısıyla birebir aynı
          sözcük kullanıldı. */}
      <SayfaBasligi
        rozet="Kulüp Gündemi • Duyuru Akışı"
        baslik="Duyurular"
        aciklama="Kulüpten yayınlanan tüm duyuru ve bildirimlerin güncel akışı — fikstür değişiklikleri, sınav ve etkinlik haberleri tek listede."
      />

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
              const dateText = formatDateOnlyTR(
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