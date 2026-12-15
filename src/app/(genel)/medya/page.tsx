"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { createClient } from "@/lib/supabase/client";
import { subscribeAllClubTables } from "@/lib/club-sync";
import { Iskelet } from "@/components/ikbal/Motion";
import { EASE, SPRING } from "@/lib/motion";

const supabase = createClient();

interface MediaMessageRow {
  id: string;
  body?: string | null;
  message_text?: string | null;
  age_group?: string | null;
  image_url?: string | null;
  created_at?: string | null;
}

interface ParsedMediaCard {
  id: string;
  url: string;
  caption: string;
  category: string;
  dateStr: string;
}

function parseMediaRow(row: MediaMessageRow): ParsedMediaCard | null {
  const combined = `${row.body || ""} ${row.message_text || ""}`.trim();
  const isMedia =
    combined.includes("[MEDYA:") ||
    String(row.age_group || "").startsWith("Medya •");
  if (!isMedia) return null;

  const bracketUrlMatch = combined.match(/\[MEDYA:\s*(https?:\/\/[^\]]+)\]/i);
  const labeledUrlMatch = combined.match(
    /(?:Görsel|Resim|Fotoğraf)\s*:\s*(https?:\/\/\S+)/i
  );
  const anyUrlMatch = combined.match(/https?:\/\/\S+/i);

  const url = (
    row.image_url ||
    bracketUrlMatch?.[1] ||
    labeledUrlMatch?.[1] ||
    anyUrlMatch?.[0] ||
    ""
  )
    .replace(/[),.;]+$/, "")
    .trim();

  if (!url || !/^https?:\/\//i.test(url)) return null;

  const catMatch = combined.match(/\[MEDYA:(Antrenman|Maç Günü)\]/i);
  const category =
    catMatch?.[1] ||
    String(row.age_group || "")
      .replace(/^Medya\s*•\s*/i, "")
      .trim() ||
    "Genel";

  const dateTag = combined.match(/\[TARIH:(\d{4}-\d{2}-\d{2})\]/i)?.[1];
  const dateStr = dateTag || row.created_at?.slice(0, 10) || "";

  const caption =
    combined
      .replace(/\[MEDYA:[^\]]+\]/gi, "")
      .replace(/\[TARIH:\d{4}-\d{2}-\d{2}\]/gi, "")
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\b(?:Görsel|Resim|Fotoğraf|Kategori|Tarih)\s*:.*$/gim, "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)[0] || "Kulüp Medya Paylaşımı";

  return {
    id: row.id,
    url,
    caption,
    category,
    dateStr,
  };
}

export default function MedyaPage() {
  const [items, setItems] = useState<ParsedMediaCard[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("Tümü");
  const [selectedMedia, setSelectedMedia] = useState<ParsedMediaCard | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const azaltilmis = useReducedMotion();

  const { scrollY } = useScroll();

  // Fare sağa götürülünce sağa, sola götürülünce sola gider
  const pointerNorm = useMotionValue(0);
  const horizontalX = useTransform(pointerNorm, [-1, 1], [-52, 52]);

  // Sütunlar scroll yaptıkça zıt yönde hareket eder gibi davranır
  const colEvenScrollY = useTransform(scrollY, [0, 1000], [42, -42]);
  const colOddScrollY = useTransform(scrollY, [0, 1000], [-42, 42]);

  const handlePointerMove = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (azaltilmis) return;
      const w = window.innerWidth || 1;
      const norm = (e.clientX / w) * 2 - 1;
      pointerNorm.set(Math.min(1, Math.max(-1, norm)));
    },
    [azaltilmis, pointerNorm]
  );

  const handlePointerLeave = useCallback(() => {
    pointerNorm.set(0);
  }, [pointerNorm]);

  useEffect(() => {
    if (!selectedMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedMedia(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedMedia]);

  const loadMedia = useCallback(async () => {
    try {
      const [res, bucketRes] = await Promise.all([
        supabase
          .from("club_messages")
          .select("id, body, message_text, age_group, image_url, created_at")
          .order("created_at", { ascending: false })
          .limit(60),
        fetch("/api/admin/media")
          .then((r) => r.json())
          .catch(() => null) as Promise<{
          ok?: boolean;
          gorseller?: { yol: string; url: string; ad?: string }[];
        } | null>,
      ]);

      let rows = res.data as MediaMessageRow[] | null;
      if (res.error) {
        const fallback = await supabase
          .from("club_messages")
          .select("id, body, message_text, age_group, created_at")
          .order("created_at", { ascending: false })
          .limit(60);
        rows = fallback.data as MediaMessageRow[] | null;
      }

      const parsed: ParsedMediaCard[] = [];
      for (const row of rows || []) {
        const item = parseMediaRow(row);
        if (item) parsed.push(item);
      }

      // Envanter/Stok panellerinden bucket'a yüklenen görseller de akışa düşsün
      // (URL bazında mükerrer gösterim engellenir).
      const mevcutUrl = new Set(parsed.map((p) => p.url));
      for (const g of bucketRes?.ok ? bucketRes.gorseller || [] : []) {
        if (!g?.url || mevcutUrl.has(g.url)) continue;
        mevcutUrl.add(g.url);
        const ms = /^(\d{10,})/.exec(g.yol || "");
        const dateStr = ms
          ? new Date(Number(ms[1])).toISOString().slice(0, 10)
          : "";
        parsed.push({
          id: `bucket-${g.yol}`,
          url: g.url,
          caption: "Envanter Görseli",
          category: "Envanter",
          dateStr,
        });
      }
      parsed.sort((a, b) =>
        String(b.dateStr || "").localeCompare(String(a.dateStr || ""))
      );

      setItems(parsed);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMedia();
    }, 0);
    const unsubscribe = subscribeAllClubTables(
      supabase,
      () => {
        void loadMedia();
      },
      "medya-page-live"
    );
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [loadMedia]);

  const filteredItems = useMemo(() => {
    if (selectedCategory === "Tümü") return items;
    return items.filter((i) => i.category === selectedCategory);
  }, [items, selectedCategory]);

  const columns = useMemo(() => {
    const cols: ParsedMediaCard[][] = [[], [], []];
    filteredItems.forEach((item, idx) => {
      cols[idx % 3].push(item);
    });
    return cols;
  }, [filteredItems]);

  return (
    <div
      onMouseMove={handlePointerMove}
      onMouseLeave={handlePointerLeave}
      className="min-h-screen text-[var(--text-primary)] overflow-x-clip pb-16 space-y-6"
    >
      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü • Medya Akışı"
        baslik="Kulüp Medya Arşivi"
        aciklama="Antrenman, maç günü ve kulüp kareleri."
      />

      <div className="max-w-7xl w-full mx-auto px-3 sm:px-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="k-koz text-xs">
            GÖRSELLER ({filteredItems.length})
          </span>
          <div className="flex flex-wrap gap-1.5">
            {["Tümü", "Antrenman", "Maç Günü", "Envanter"].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                  selectedCategory === cat
                    ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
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
          <motion.div
            style={azaltilmis ? undefined : { x: horizontalX }}
            className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start will-change-transform"
          >
            {columns.map((colItems, colIndex) => {
              const colScrollY =
                colIndex === 1 ? colOddScrollY : colEvenScrollY;
              return (
                <motion.div
                  key={colIndex}
                  style={azaltilmis ? undefined : { y: colScrollY }}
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
                      <img
                        src={item.url}
                        alt={item.caption}
                        className={`w-full block object-cover transition-transform duration-300 group-hover:scale-[1.02] ${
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
          </motion.div>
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
              className="max-w-5xl w-full bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-wider text-[var(--brand-red)]">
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
                  className="px-3 py-1 bg-[var(--brand-red)] text-white text-xs font-extrabold cursor-pointer shrink-0"
                >
                  Kapat ✕
                </button>
              </div>
              <div className="bg-black flex items-center justify-center p-2 sm:p-4 max-h-[82vh]">
                <img
                  src={selectedMedia.url}
                  alt={selectedMedia.caption}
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