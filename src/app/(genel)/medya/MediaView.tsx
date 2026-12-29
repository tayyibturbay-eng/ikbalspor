"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { sbAsync } from "@/lib/supabase/lazy";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
import { Iskelet } from "@/components/ikbal/Motion";
import { EASE, SPRING } from "@/lib/motion";
import {
  parseMediaRow,
  parseMediaRows,
  type MediaMessageRow,
  type ParsedMediaCard,
} from "@/lib/media-utils";
import SmartImage from "@/components/ui/SmartImage";

/**
 * MEDYA GÖRÜNÜMÜ. İlk galeri sunucudan gelir (page.tsx → unstable_cache).
 * Abone olunan TEK tablo club_messages'tır (eskiden 17 tablo) ve gelen
 * payload yerinde işlenir; tam çekim yalnız bağlantı kopunca.
 */
export default function MediaView({
  initial,
}: {
  initial?: ParsedMediaCard[] | null;
}) {
  const [items, setItems] = useState<ParsedMediaCard[]>(
    () => initial ?? []
  );
  const [selectedCategory, setSelectedCategory] = useState<string>("Tümü");
  const [selectedMedia, setSelectedMedia] = useState<ParsedMediaCard | null>(
    null
  );
  const [loading, setLoading] = useState<boolean>(!initial);
  const azaltilmis = useReducedMotion();

  // KARAR (17.12): sütunlar scroll'da yumuşakça zıt yönde salınır — kullanıcı
  // bunu sevdi. Fare takipli YATAY parallax ise bilinçli kaldırıldı
  // ("fotoğraflar sağa sola kayıyor" şikâyeti) ve geri eklenmemeli.
  const { scrollY } = useScroll();
  const colEvenScrollY = useTransform(scrollY, [0, 1400], [26, -26]);
  const colOddScrollY = useTransform(scrollY, [0, 1400], [-26, 26]);

  useEffect(() => {
    if (!selectedMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedMedia(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedMedia]);

  // Tam çekim yalnız bağlantı kopunca ya da sunucu ilk yükleme yoksa.
  const loadMedia = useCallback(async () => {
    try {
      // supabase chunk'ı yalnız gerçekten gerektiğinde iner (HomeView deseni).
      const supabase = await sbAsync();
      const res = await supabase
        .from("club_messages")
        .select("id, body, message_text, age_group, image_url, created_at")
        .order("created_at", { ascending: false })
        .limit(60);

      let rows = res.data as MediaMessageRow[] | null;
      if (res.error) {
        const fallback = await supabase
          .from("club_messages")
          .select("id, body, message_text, age_group, created_at")
          .order("created_at", { ascending: false })
          .limit(60);
        rows = fallback.data as MediaMessageRow[] | null;
      }

      setItems(parseMediaRows(rows || []));
    } finally {
      setLoading(false);
    }
  }, []);

  // club_messages payload'ını galeriye doğrudan uygular.
  const applyMediaEvents = useCallback(
    (events: ClubTableEvent[]) => {
      const upserts = new Map<string, ParsedMediaCard | null>();
      const removes = new Set<string>();
      let fullReload = false;
      for (const e of events) {
        if (e.table !== "club_messages") continue;
        const row = e.eventType === "DELETE" ? e.old : e.new;
        if (!row?.id) {
          fullReload = true;
          continue;
        }
        if (e.eventType === "DELETE") {
          removes.add(String(row.id));
        } else {
          upserts.set(String(row.id), parseMediaRow(row as unknown as MediaMessageRow));
          removes.delete(String(row.id));
        }
      }
      if (upserts.size > 0 || removes.size > 0) {
        const adds: ParsedMediaCard[] = [];
        for (const parsed of upserts.values()) if (parsed) adds.push(parsed);
        setItems((prev) => {
          const kept = prev.filter(
            (i) => !removes.has(i.id) && !upserts.has(i.id)
          );
          return [...adds, ...kept].sort((a, b) =>
            String(b.dateStr || "").localeCompare(String(a.dateStr || ""))
          );
        });
      }
      if (fullReload) void loadMedia();
    },
    [loadMedia]
  );

  // Sunucu initial'ı varsa abonelik (ve supabase chunk'ı) ilk boyadan/LCP
  // yolundan Sonra başlar (HomeView deseni, timeout en geç 3 sn).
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
          channelName: "medya-page-live",
          onEvents: applyMediaEvents,
          onReload: () => {
            void loadMedia();
          },
        });
      });
    };

    if (!initial) {
      timer = window.setTimeout(() => {
        void loadMedia();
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
  }, [initial, loadMedia, applyMediaEvents]);

  const filteredItems = useMemo(() => {
    if (selectedCategory === "Tümü") return items;
    return items.filter((i) => i.category === selectedCategory);
  }, [items, selectedCategory]);

  // Mobilde tek sütun (12.20): üç ray ekrana ALT ALT bindiğinde round-robin
  // dağılım galeriyi kronolojik sıradan çıkarıyordu (0,3,6… → 1,4,7…).
  // md+ davranış BİREBİR aynı: 3 ray, round-robin, parallax.
  const [tekSutun, setTekSutun] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const guncelle = () => setTekSutun(!mq.matches);
    guncelle();
    mq.addEventListener("change", guncelle);
    return () => mq.removeEventListener("change", guncelle);
  }, []);

  const columns = useMemo(() => {
    if (tekSutun) return [filteredItems];
    const cols: ParsedMediaCard[][] = [[], [], []];
    filteredItems.forEach((item, idx) => {
      cols[idx % 3].push(item);
    });
    return cols;
  }, [filteredItems, tekSutun]);

  return (
    <div className="min-h-screen text-[var(--text-primary)] overflow-x-clip pb-16 space-y-8">
      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü — Medya Akışı"
        baslik="Kulüp Medya Arşivi"
        aciklama="Antrenman, maç günü ve kulüp kareleri."
      />

      {/* 28.12 girinti ritmi: sayfa zaten KulupGenelKapsayici içinde
          (px-4 sm:px-6). Eski px-3 sm:px-4 çift girinti yapıp galeriyi
          başlık bandından içeri kaçırıyordu — özel padding düşürüldü,
          kenar boşluğu kapsayıcıdan gelir (Hero'nun 28.12 onarımıyla aynı). */}
      <div className="max-w-7xl w-full mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="k-koz text-xs">
            GÖRSELLER ({filteredItems.length})
          </span>
          <div className="flex flex-wrap gap-1.5">
            {["Tümü", "Antrenman", "Maç Günü"].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`inline-flex items-center min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                  selectedCategory === cat
                    ? "bg-[var(--brand-navy-fill)] text-white border-[var(--brand-navy-fill)]"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((n) => (
              <Iskelet key={n} className="h-72 w-full" radius={16} />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-10 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
            Henüz paylaşılmış medya görseli bulunmuyor.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            {columns.map((colItems, colIndex) => {
              const colScrollY =
                colIndex === 1 ? colOddScrollY : colEvenScrollY;
              return (
                <motion.div
                  key={colIndex}
                  style={azaltilmis || tekSutun ? undefined : { y: colScrollY }}
                  className="flex flex-col gap-4 will-change-transform"
                >
                  {colItems.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedMedia(item)}
                      aria-label={`${item.caption} görselini büyüt`}
                      className="group relative w-full block cursor-zoom-in text-left rounded-2xl overflow-hidden bg-[var(--bg-subtle)] ring-1 ring-[var(--border-subtle)] hover:ring-[color-mix(in_srgb,var(--brand-red)_60%,transparent)] transition-shadow"
                    >
                      <SmartImage
                        src={item.url}
                        alt={item.caption}
                        width={800}
                        height={600}
                        sizes="(min-width: 1024px) 33vw, (min-width: 768px) 33vw, 100vw"
                        className={`w-full block object-cover transition-transform duration-300 group-hover:scale-[1.015] ${
                          idx % 2 === 1 ? "min-h-[300px]" : "min-h-[240px]"
                        }`}
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-3 py-2 flex items-end justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-200 truncate">
                            {item.category}
                            {item.dateStr ? ` • ${item.dateStr}` : ""}
                          </div>
                          <div className="text-xs font-black text-white truncate">
                            {item.caption}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-white/15 text-white text-[10px] font-black shrink-0">
                          Büyüt
                        </span>
                      </div>
                    </button>
                  ))}
                </motion.div>
              );
            })}
          </div>
        )}
      </div>

      <AnimatePresence>
        {selectedMedia && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: EASE.veda }}
            onClick={() => setSelectedMedia(null)}
            className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-3 sm:p-6"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={selectedMedia.caption}
              onClick={(e) => e.stopPropagation()}
              initial={azaltilmis ? false : { opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={azaltilmis ? undefined : { opacity: 0, scale: 0.96 }}
              transition={SPRING.keskin}
              className="max-w-5xl w-full bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden shadow-2xl rounded-2xl"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-wider text-[var(--brand-red-text)]">
                    {selectedMedia.category}
                    {selectedMedia.dateStr ? ` • ${selectedMedia.dateStr}` : ""}
                  </span>
                  <h3 className="text-xs sm:text-sm font-black truncate">
                    {selectedMedia.caption}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMedia(null)}
                  className="px-3 py-1 rounded-xl bg-[var(--brand-red)] hover:bg-[var(--brand-red-hover)] active:scale-95 text-white text-xs font-extrabold cursor-pointer shrink-0 transition-[background-color,transform]"
                >
                  Kapat ×
                </button>
              </div>
              <div className="bg-black flex items-center justify-center p-2 sm:p-4 max-h-[82vh]">
                <SmartImage
                  src={selectedMedia.url}
                  alt={selectedMedia.caption}
                  width={1200}
                  height={900}
                  sizes="(min-width: 1024px) 1024px, 100vw"
                  className="max-h-[76vh] w-auto max-w-full object-contain"
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}