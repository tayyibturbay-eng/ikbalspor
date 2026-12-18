"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { motion, useReducedMotion } from "framer-motion";
import { TaskAssignment } from "@/types/club";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { resolveTeamLogoUrl } from "@/lib/team-logo-matcher";
import { SPRING } from "@/lib/motion";
import { kisaKod, sahaAdiMi } from "@/lib/mac-metni";

export interface ClubMatchResult {
  id: string;
  title?: string | null;
  home_team?: string | null;
  away_team?: string | null;
  home_score?: number | null;
  away_score?: number | null;
  match_date?: string | null;
  age_group?: string | null;
  location?: string | null;
  created_at?: string | null;
}

type ExtendedTaskAssignment = TaskAssignment & {
  home_goals?: number | null;
  away_goals?: number | null;
  score?: string | null;
};

interface AnaSayfaFiksturProps {
  tasks: ExtendedTaskAssignment[];
  results?: ClubMatchResult[];
}

function formatShortDateTime(
  rawDate?: string | null,
  rawTime?: string | null
): string {
  if (!rawDate) return "TARİH BEKLENİYOR";
  const clean = String(rawDate).trim().slice(0, 10);
  const parts = clean.split("-");
  const dateLabel =
    parts.length === 3 && parts[0].length === 4
      ? `${parts[2]}.${parts[1]}.${parts[0]}`
      : clean;
  const timeLabel = rawTime ? String(rawTime).trim().slice(0, 5) : "";
  return timeLabel ? `${dateLabel} • ${timeLabel}` : dateLabel;
}

function parseMatchKey(rawDate?: string | null, rawTime?: string | null): string {
  const datePart = (rawDate || "").trim().slice(0, 10);
  const timePart = (rawTime || "00:00").trim().slice(0, 5).padStart(5, "0");
  return `${datePart}T${timePart}`;
}

function isMatchTask(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

function parseScoreFromString(
  raw?: string | null
): { home: number; away: number } | null {
  if (!raw) return null;
  const m = raw.trim().match(/(\d{1,2})\s*[-:x–]\s*(\d{1,2})/);
  if (!m) return null;
  return { home: Number(m[1]), away: Number(m[2]) };
}

function parseSides(title?: string | null): { left: string; right: string } {
  if (!title) return { left: "Çorum İkbal Spor", right: "Rakip Takım" };
  const parts = title
    .split(/\s*(?:\bvs\.?\b|[-–—])\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return { left: parts[0], right: parts[1] };
  }
  return { left: title.trim(), right: "Çorum İkbal Spor" };
}


function TeamCrest({ name }: { name: string }) {
  const logoUrl = resolveTeamLogoUrl(name);
  if (logoUrl) {
    return (
      <Image
        src={logoUrl}
        alt={name}
        width={56}
        height={56}
        sizes="(min-width: 640px) 56px, 48px"
        className="w-12 h-12 sm:w-14 sm:h-14 object-contain mx-auto bg-white rounded-xl p-1 border border-[var(--border-subtle)]"
      />
    );
  }
  return (
    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl mx-auto bg-[var(--brand-navy)] text-white flex items-center justify-center font-black text-sm tracking-wider">
      {kisaKod(name)}
    </div>
  );
}

export function AnaSayfaFikstur({ tasks, results = [] }: AnaSayfaFiksturProps) {
  const [mode, setMode] = useState<"fixtures" | "results">("fixtures");
  const azaltilmis = useReducedMotion();

  // Saat İSTANBUL'a sabit: sunucu UTC'de, ziyaretçi UTC+3'te üretirse SSR ile
  // client ilk render farklı "yaklaşan maç" listesi basardı (hydration mismatch,
  // 17.12 denetimi #3). Intl ile iki taraf da aynı anahtarı üretir.
  const nowKey = useMemo(() => {
    const parts = new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const get = (t: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === t)?.value ?? "00";
    return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
  }, []);

  // Ana sayfa fikstür/sonuç vitrini YALNIZ kulübümüzün maçlarını gösterir;
  // Corumfit senkronu lig genelinin tamamını yazdığı için süzgeç şarttır.
  const matchTasks = useMemo(
    () => tasks.filter((t) => isMatchTask(t.task_type) && ikbalMacMi(t)),
    [tasks]
  );

  const upcomingThree = useMemo(() => {
    const upcoming = matchTasks
      .filter(
        (t) =>
          !t.event_date || parseMatchKey(t.event_date, t.match_time) >= nowKey
      )
      .sort((a, b) =>
        parseMatchKey(a.event_date, a.match_time).localeCompare(
          parseMatchKey(b.event_date, b.match_time)
        )
      )
      .slice(0, 3);

    if (upcoming.length > 0) return upcoming;

    // Yaklaşan maç yoksa en güncel maçları göstererek ana sayfanın boş kalmasını önle
    return [...matchTasks]
      .sort((a, b) =>
        parseMatchKey(b.event_date, b.match_time).localeCompare(
          parseMatchKey(a.event_date, a.match_time)
        )
      )
      .slice(0, 3);
  }, [matchTasks, nowKey]);

  const pastThree = useMemo<ClubMatchResult[]>(() => {
    const resultById = new Map<string, ClubMatchResult>();
    for (const r of results) {
      if (r && r.id) resultById.set(r.id, r);
    }

    const fromTasks = [...matchTasks]
      .filter((t) => {
        const parsedStr = parseScoreFromString(t.score);
        const hasTaskScore =
          (t.home_goals !== null && t.home_goals !== undefined) ||
          (t.away_goals !== null && t.away_goals !== undefined) ||
          parsedStr !== null ||
          Boolean(resultById.get(t.id));
        const isPast =
          Boolean(t.event_date) &&
          parseMatchKey(t.event_date, t.match_time) < nowKey;
        return hasTaskScore || isPast;
      })
      .sort((a, b) =>
        parseMatchKey(b.event_date, b.match_time).localeCompare(
          parseMatchKey(a.event_date, a.match_time)
        )
      )
      .slice(0, 3)
      .map((t) => {
        const matched = resultById.get(t.id);
        const parsedStr = parseScoreFromString(t.score);
        const sides = parseSides(t.title);
        const homeVal =
          matched?.home_score ??
          (t.home_goals !== null && t.home_goals !== undefined
            ? t.home_goals
            : parsedStr?.home ?? 0);
        const awayVal =
          matched?.away_score ??
          (t.away_goals !== null && t.away_goals !== undefined
            ? t.away_goals
            : parsedStr?.away ?? 0);

        return {
          id: t.id,
          title: t.title,
          home_team: matched?.home_team || t.home_team || sides.left,
          away_team: matched?.away_team || t.away_team || sides.right,
          home_score: homeVal,
          away_score: awayVal,
          match_date: matched?.match_date || t.event_date,
          age_group: matched?.age_group || t.age_group,
          location: matched?.location || t.location,
          created_at: matched?.created_at || t.created_at,
        };
      });

    if (fromTasks.length > 0) return fromTasks;

    return [...results]
      .sort((a, b) =>
        String(b.match_date || b.created_at || "").localeCompare(
          String(a.match_date || a.created_at || "")
        )
      )
      .slice(0, 3);
  }, [matchTasks, results, nowKey]);

  return (
    <section className="relative overflow-hidden rounded-3xl bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] p-6 sm:p-9 space-y-6 shadow-sm tabular-nums">
      {/* Saha dili: hero'nun santra teli burada da sürer — tek tel, sağ üstte */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-48 w-48 rounded-full border border-[var(--border-strong)] opacity-40"
      />
      <div className="flex flex-col items-center text-center space-y-3">
        <div className="flex items-center gap-3 w-full max-w-md">
          <span className="h-px flex-1 bg-[var(--border-strong)]" />
          <h2 className="k-posta text-xl sm:text-2xl tracking-wider uppercase text-[var(--text-primary)]">
            Fikstür &amp; Sonuçlar
          </h2>
          <span className="h-px flex-1 bg-[var(--border-strong)]" />
        </div>

        <div className="inline-flex rounded-full bg-[var(--bg-surface)] p-1 border border-[var(--border-subtle)] shadow-2xs">
          <button
            type="button"
            onClick={() => setMode("fixtures")}
            aria-pressed={mode === "fixtures"}
            className={`px-5 py-1.5 rounded-full text-xs font-black transition cursor-pointer ${
              mode === "fixtures"
                ? "bg-[var(--brand-navy)] text-white"
                : "text-[var(--text-primary)] hover:bg-[var(--brand-navy-soft)]"
            }`}
          >
            Fikstür
          </button>
          <button
            type="button"
            onClick={() => setMode("results")}
            aria-pressed={mode === "results"}
            className={`px-5 py-1.5 rounded-full text-xs font-black transition cursor-pointer ${
              mode === "results"
                ? "bg-[var(--brand-red)] text-white"
                : "text-[var(--text-primary)] hover:bg-[var(--brand-navy-soft)]"
            }`}
          >
            Sonuçlar
          </button>
        </div>
      </div>

      {mode === "fixtures" ? (
        upcomingThree.length === 0 ? (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
            Önümüzdeki planlanmış maç bulunmuyor.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {upcomingThree.map((item) => {
              const sides = parseSides(item.title);
              const homeName = item.home_team || sides.left;
              const awayName = item.away_team || sides.right;

              return (
                <motion.article
                  key={item.id}
                  whileHover={azaltilmis ? undefined : { y: -3 }}
                  transition={SPRING.keskin}
                  className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 flex flex-col justify-between space-y-5 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5 text-[11px] font-extrabold text-[var(--text-primary)]">
                    <span className="truncate">
                      {formatShortDateTime(item.event_date, item.match_time)}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--brand-navy-soft)] text-[var(--text-primary)] shrink-0">
                      {item.age_group}
                    </span>
                  </div>

                  <div className="space-y-2 text-center">
                    <div className="text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                      {sahaAdiMi(item.location || "") ? item.location : "Çorum Saha"}
                    </div>

                    <div className="grid grid-cols-3 items-center gap-2 pt-1">
                      <div className="space-y-1.5 min-w-0">
                        <TeamCrest name={homeName} />
                        <div className="font-black text-base sm:text-lg tracking-tight text-[var(--text-primary)] truncate">
                          {kisaKod(homeName)}
                        </div>
                        <div className="text-[11px] font-bold text-[var(--text-secondary)] truncate">
                          {homeName}
                        </div>
                      </div>

                      <div
                        aria-hidden="true"
                        className="k-buyukyazi text-lg sm:text-xl text-[var(--brand-red-text)] opacity-70"
                      >
                        VS
                      </div>

                      <div className="space-y-1.5 min-w-0">
                        <TeamCrest name={awayName} />
                        <div className="font-black text-base sm:text-lg tracking-tight text-[var(--text-primary)] truncate">
                          {kisaKod(awayName)}
                        </div>
                        <div className="text-[11px] font-bold text-[var(--text-secondary)] truncate">
                          {awayName}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[var(--text-secondary)] truncate">
                      {item.has_shuttle
                        ? "Kulüp Servisi Var"
                        : "Sahada Buluşma"}
                    </span>
                    <Link
                      href="/fikstur"
                      className="px-3.5 py-2 rounded-lg bg-[var(--brand-navy)] hover:bg-[var(--brand-red)] text-white text-xs font-extrabold transition-colors shrink-0"
                    >
                      Fikstür Detayı
                    </Link>
                  </div>
                </motion.article>
              );
            })}
          </div>
        )
      ) : pastThree.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
          Yakın tarihli geçmiş maç bulunmuyor.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {pastThree.map((res) => {
            const sides = parseSides(
              res.title || `${res.home_team || ""} - ${res.away_team || ""}`
            );
            const homeName = res.home_team || sides.left;
            const awayName = res.away_team || sides.right;

            return (
              <motion.article
                key={res.id}
                whileHover={azaltilmis ? undefined : { y: -3 }}
                transition={SPRING.keskin}
                className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 flex flex-col justify-between space-y-5 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5 text-[11px] font-extrabold text-[var(--text-primary)]">
                  <span className="truncate">
                    {formatShortDateTime(res.match_date || res.created_at, null)}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[var(--brand-red-soft)] text-[var(--brand-red-text)] shrink-0">
                    {res.age_group || "MS"}
                  </span>
                </div>

                <div className="space-y-2 text-center">
                  <div className="text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">
                    {sahaAdiMi(res.location || "") ? res.location : "Geçmiş Karşılaşma"}
                  </div>

                  <div className="grid grid-cols-3 items-center gap-2 pt-1">
                    <div className="space-y-1.5 min-w-0">
                      <TeamCrest name={homeName} />
                      <div className="font-black text-base sm:text-lg tracking-tight text-[var(--text-primary)] truncate">
                        {kisaKod(homeName)}
                      </div>
                      <div className="text-[11px] font-bold text-[var(--text-secondary)] truncate">
                        {homeName}
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      <div className="font-black text-2xl sm:text-3xl text-[var(--text-primary)] tracking-tight">
                        {res.home_score ?? 0} : {res.away_score ?? 0}
                      </div>
                      <div className="text-[10px] font-black uppercase tracking-widest text-[var(--brand-red-text)]">
                        MS
                      </div>
                    </div>

                    <div className="space-y-1.5 min-w-0">
                      <TeamCrest name={awayName} />
                      <div className="font-black text-base sm:text-lg tracking-tight text-[var(--text-primary)] truncate">
                        {kisaKod(awayName)}
                      </div>
                      <div className="text-[11px] font-bold text-[var(--text-secondary)] truncate">
                        {awayName}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[var(--text-secondary)] truncate">
                    Maç Kaydı
                  </span>
                  <Link
                    href="/fikstur"
                    className="px-3.5 py-2 rounded-lg bg-[var(--brand-red)] hover:bg-[var(--brand-navy)] text-white text-xs font-extrabold transition-colors shrink-0"
                  >
                    Tüm Sonuçlar
                  </Link>
                </div>
              </motion.article>
            );
          })}
        </div>
      )}

      <div className="flex justify-center pt-1">
        <Link
          href="/fikstur"
          className="px-6 py-2.5 rounded-xl bg-[var(--brand-navy)] hover:bg-[var(--brand-red)] text-white text-xs font-black uppercase tracking-wider transition-colors"
        >
          Tüm Fikstür &amp; Puan Durumu →
        </Link>
      </div>
    </section>
  );
}