"use client";

export const dynamic = "force-dynamic";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { Iskelet, Vitrin } from "@/components/ikbal/Motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubLiveUpdates } from "@/lib/realtime-club";
import { resolveTeamLogoUrl } from "@/lib/team-logo-matcher";
import { yasGrubuKumesi } from "@/lib/club-sync";
import { puanDurumu, type PuanMaaci } from "@/lib/puan-durumu";

const supabase = createClient();

interface FixtureRow {
  id: string;
  title?: string | null;
  age_group?: string | null;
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

interface MatchScoreRow {
  match_id: string;
  home_goals?: number | null;
  away_goals?: number | null;
}

function formatDateTR(raw?: string | null, timeStr?: string | null): string {
  if (!raw) return "Tarih belirtilmedi";
  const dateOnly = raw.slice(0, 10);
  const parts = dateOnly.split("-");
  const formatted =
    parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : dateOnly;
  const cleanTime = (timeStr || "").slice(0, 5);
  return cleanTime ? `${formatted} • ${cleanTime}` : formatted;
}

function normalizeGroupLabel(raw?: string | null): string {
  const cleaned = (raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleUpperCase("tr-TR");
  if (!cleaned) return "GENEL";
  if (/\bU14\b/.test(cleaned)) return "U14 LİGİ";
  if (/\bU15\b/.test(cleaned)) return "U15 LİGİ";
  if (/\bU17\b/.test(cleaned)) return "U17 LİGİ";
  if (/\bU19\b/.test(cleaned)) return "U19 LİGİ";
  if (/\bU13\b/.test(cleaned)) return "U13 LİGİ";
  if (/\bU11\b/.test(cleaned)) return "U11 LİGİ";
  if (/SÜPER\s+AMATÖR/.test(cleaned)) return "SÜPER AMATÖR LİGİ";
  if (/1\s*\.\s*AMATÖR/.test(cleaned)) return "1. AMATÖR KÜME";
  return cleaned;
}

function parseMatchSides(row: FixtureRow): { home: string; away: string } {
  const explicitHome = (row.home_team || "").trim();
  const explicitAway = (row.away_team || "").trim();
  if (explicitHome && explicitAway) {
    return { home: explicitHome, away: explicitAway };
  }

  const rawTitle = (row.title || row.opponent || "").trim();
  if (rawTitle) {
    const parts = rawTitle
      .split(/\s*(?:\bvs\.?\b|[-–—])\s*/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      return {
        home: explicitHome || parts[0],
        away: explicitAway || parts[1],
      };
    }
  }

  return {
    home: explicitHome || "Çorum İkbal Spor",
    away: explicitAway || rawTitle || "Rakip Takım",
  };
}

function makeTeamCode(name: string): string {
  const cleaned = name
    .replace(/\b(Çorum|Spor|Kulübü|SK|FK|Gençlik|Belediye|Bld\.?|U\d+)\b/gi, "")
    .trim();
  const base = cleaned || name;
  const words = base.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1].slice(0, 2)).toUpperCase();
  }
  return base.slice(0, 3).toUpperCase();
}

function TeamLogoBadge({
  teamName,
  logoUrl,
}: {
  teamName: string;
  logoUrl: string | null;
}) {
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={teamName}
        loading="lazy"
        className="w-7 h-7 rounded-lg object-contain bg-white border border-[var(--border-subtle)] p-0.5 shrink-0"
      />
    );
  }
  return (
    <span
      aria-label={teamName}
      title={teamName}
      className="w-7 h-7 rounded-lg bg-[var(--brand-navy-soft)] border border-[var(--border-subtle)] text-[var(--brand-ink)] text-[10px] font-black inline-flex items-center justify-center shrink-0"
    >
      {makeTeamCode(teamName)}
    </span>
  );
}

export default function FiksturPage() {
  const [matches, setMatches] = useState<FixtureRow[]>([]);
  const [scoresMap, setScoresMap] = useState<Record<string, MatchScoreRow>>({});
  const [selectedGroup, setSelectedGroup] = useState<string>("Tümü");
  const [loading, setLoading] = useState<boolean>(true);

  const loadFixtures = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    try {
      const [tasksRes, scoresRes] = await Promise.all([
        supabase
          .from("tasks_assignments")
          .select("*")
          .order("event_date", { ascending: true })
          .limit(120),
        supabase
          .from("match_results")
          .select("match_id, home_goals, away_goals"),
      ]);

      if (tasksRes.data) {
        setMatches(tasksRes.data as FixtureRow[]);
      }

      if (scoresRes.data) {
        const nextMap: Record<string, MatchScoreRow> = {};
        for (const r of scoresRes.data as MatchScoreRow[]) {
          if (r.match_id) nextMap[r.match_id] = r;
        }
        setScoresMap(nextMap);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFixtures(true);
    const unsubscribe = subscribeClubLiveUpdates(
      supabase,
      () => {
        void loadFixtures(false);
      },
      "fikstur-page-live"
    );
    return () => {
      unsubscribe();
    };
  }, [loadFixtures]);

  const ageGroups = useMemo(() => {
    const set = new Set<string>(["Tümü"]);
    for (const m of matches) {
      const label = normalizeGroupLabel(m.age_group);
      if (label) set.add(label);
    }
    return Array.from(set);
  }, [matches]);

  const filteredMatches = useMemo(() => {
    if (selectedGroup === "Tümü") return matches;
    // Set mantığı (mobil club-sync.yasGrubuKumesi ile aynı): "U14-U15" gibi
    // ORTAK lig etiketleri her iki çipte de görünmeli. normalizeGroupLabel
    // tek etiket döndürdüğü için eski eşitlik kontrolü ortak maçları ikinci
    // çipten (örn. U15 LİGİ) gizliyordu.
    const secilenKume = yasGrubuKumesi(selectedGroup);
    return matches.filter((m) => {
      const kume = yasGrubuKumesi(m.age_group);
      if (secilenKume.length > 0 && kume.length > 0) {
        return kume.some((k) => secilenKume.includes(k));
      }
      // Set üretilemeyen serbest metinler (GENEL, "1. Amatör Küme", …):
      // eski davranış — etiket eşitliği.
      return normalizeGroupLabel(m.age_group) === selectedGroup;
    });
  }, [matches, selectedGroup]);

  const logoCache = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of filteredMatches) {
      const { home, away } = parseMatchSides(m);
      if (!map.has(home)) map.set(home, resolveTeamLogoUrl(home));
      if (!map.has(away)) map.set(away, resolveTeamLogoUrl(away));
    }
    return map;
  }, [filteredMatches]);

  // PUAN DURUMU — skorlu tüm maçlardan hesaplanır (lig bazında).
  // Corumfit senkronu ya da panelden girilen skor match_results'ı güncellediği
  // an realtime abonesi sayfayı tazeler; tablo kendiliğinden yenilenir.
  const puanLigleri = useMemo(() => {
    const byLig = new Map<string, PuanMaaci[]>();
    for (const m of matches) {
      const sc = scoresMap[m.id];
      const hg =
        sc?.home_goals !== null && sc?.home_goals !== undefined ? sc.home_goals : m.home_goals;
      const ag =
        sc?.away_goals !== null && sc?.away_goals !== undefined ? sc.away_goals : m.away_goals;
      if (hg === null || hg === undefined || ag === null || ag === undefined) continue;
      const { home, away } = parseMatchSides(m);
      const lig = normalizeGroupLabel(m.age_group);
      const arr = byLig.get(lig) ?? [];
      arr.push({ home, away, homeGoals: hg, awayGoals: ag });
      byLig.set(lig, arr);
    }
    return byLig;
  }, [matches, scoresMap]);

  const puanLigEtiketleri = useMemo(
    () => Array.from(puanLigleri.keys()).sort((a, b) => a.localeCompare(b, "tr")),
    [puanLigleri]
  );
  const [puanLigiSecim, setPuanLigiSecim] = useState<string | null>(null);
  const aktifPuanLigi =
    selectedGroup !== "Tümü" && puanLigleri.has(selectedGroup)
      ? selectedGroup
      : puanLigiSecim && puanLigleri.has(puanLigiSecim)
        ? puanLigiSecim
        : (puanLigEtiketleri[0] ?? null);
  const puanSatirlari = useMemo(
    () => (aktifPuanLigi ? puanDurumu(puanLigleri.get(aktifPuanLigi) ?? []) : []),
    [aktifPuanLigi, puanLigleri]
  );
  const ikbalSira = puanSatirlari.findIndex((r) =>
    r.team.toLocaleLowerCase("tr-TR").includes("ikbal")
  );

  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors tabular-nums space-y-8">
      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü • Maç Takvimi & Sonuçlar"
        baslik="Fikstür & Maçlar"
        aciklama="Tüm yaş gruplarının yaklaşan ve tamamlanan müsabaka programlarını, saatlerini ve skorlarını tek ekranda takip edin."
        sagIcerik={
          <span className="k-etiket k-etiket--lacivert !bg-white/15 !text-amber-200 border border-amber-300/30">
            {loading ? "..." : `${filteredMatches.length} Müsabaka`}
          </span>
        }
      />

      <Vitrin className="max-w-6xl w-full mx-auto">
        <section className="k-artik p-5 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-[var(--border-subtle)]">
            {ageGroups.map((grp) => {
              const active = selectedGroup === grp;
              return (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setSelectedGroup(grp)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--brand-red)] text-white"
                      : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                  }`}
                >
                  {grp}
                </button>
              );
            })}
          </div>

          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <Iskelet key={n} className="h-16 w-full" radius={16} />
              ))}
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
              Seçili filtre için maç kaydı bulunmuyor.
            </div>
          ) : (
            <div>
              <div
                aria-hidden="true"
                className="hidden sm:grid grid-cols-[2.5rem_8rem_1fr_9rem] gap-3 px-4 pb-2 border-b border-[var(--border-strong)] k-koz text-[9px] !text-[var(--text-muted)]"
              >
                <span>No</span>
                <span>Tarih &amp; Saat</span>
                <span className="text-center">Karşılaşma</span>
                <span className="text-right">Saha</span>
              </div>

              <div className="divide-y divide-[var(--border-subtle)]">
                {filteredMatches.map((m, idx) => {
                  const { home, away } = parseMatchSides(m);
                  const sc = scoresMap[m.id];

                  const homeGoals =
                    sc?.home_goals !== null && sc?.home_goals !== undefined
                      ? sc.home_goals
                      : m.home_goals;
                  const awayGoals =
                    sc?.away_goals !== null && sc?.away_goals !== undefined
                      ? sc.away_goals
                      : m.away_goals;

                  const hasNumericScore =
                    homeGoals !== null &&
                    homeGoals !== undefined &&
                    awayGoals !== null &&
                    awayGoals !== undefined;

                  const scoreLabel = hasNumericScore
                    ? `${homeGoals} - ${awayGoals}`
                    : (m.score || "").trim() || "VS";

                  const hasScore = scoreLabel !== "VS";
                  const homeLogo = logoCache.get(home) ?? null;
                  const awayLogo = logoCache.get(away) ?? null;

                  return (
                    <div
                      key={m.id}
                      className="k-kilcik sm:grid-cols-[2.5rem_8rem_1fr_9rem] grid-cols-1 items-center"
                    >
                      <span
                        className="hidden sm:block k-kilcik-no text-sm"
                        aria-hidden="true"
                      >
                        {String(idx + 1).padStart(2, "0")}
                      </span>

                      <div className="space-y-0.5 min-w-0">
                        <div className="k-koz text-[10px] !text-[var(--text-primary)]">
                          {formatDateTR(m.event_date, m.match_time)}
                        </div>
                        <span className="inline-flex px-2 py-0.5 rounded-md bg-[var(--brand-red)] text-white text-[10px] font-black w-fit">
                          {normalizeGroupLabel(m.age_group)}
                        </span>
                      </div>

                      <div className="font-extrabold text-xs sm:text-sm text-[var(--text-primary)] min-w-0 grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1fr)] items-center gap-2">
                        <div className="flex items-center justify-end gap-2 min-w-0 text-right">
                          <span className="truncate">{home}</span>
                          <TeamLogoBadge teamName={home} logoUrl={homeLogo} />
                        </div>

                        <span
                          className={`mx-auto w-16 py-0.5 rounded-md border text-xs font-black text-center shrink-0 k-sayi transition-colors ${
                            hasScore
                              ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
                              : "bg-[var(--bg-subtle)] border-[var(--border-strong)]"
                          }`}
                        >
                          {scoreLabel}
                        </span>

                        <div className="flex items-center justify-start gap-2 min-w-0 text-left">
                          <TeamLogoBadge teamName={away} logoUrl={awayLogo} />
                          <span className="truncate">{away}</span>
                        </div>
                      </div>

                      <div className="text-[11px] font-bold text-[var(--text-secondary)] sm:text-right truncate">
                        {m.location || "—"}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {puanSatirlari.length > 0 ? (
          <section className="k-artik p-5 sm:p-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="k-koz text-[10px] block">/LİG SIRALAMASI</span>
                <h2 className="k-posta text-lg text-[var(--text-primary)]">Puan Durumu</h2>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {puanLigEtiketleri.map((lig) => {
                  const aktif = aktifPuanLigi === lig;
                  return (
                    <button
                      key={lig}
                      type="button"
                      onClick={() => setPuanLigiSecim(lig)}
                      className={`px-3 py-1 rounded-xl text-[11px] font-extrabold transition-colors cursor-pointer ${
                        aktif
                          ? "bg-[var(--brand-navy)] text-white"
                          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                      }`}
                    >
                      {lig}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full min-w-[560px] border-collapse">
                <thead>
                  <tr className="k-koz text-[9px] !text-[var(--text-muted)] border-b border-[var(--border-strong)]">
                    <th className="text-left font-extrabold py-2 px-2 w-8">#</th>
                    <th className="text-left font-extrabold py-2 px-2">Takım</th>
                    {["O", "G", "B", "M", "A.Gol", "Y.Gol", "AV", "P"].map((k) => (
                      <th
                        key={k}
                        className={`text-center font-extrabold py-2 px-2 ${k === "P" ? "w-10" : "w-9"}`}
                      >
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {puanSatirlari.map((s, i) => {
                    const ikbalMi = i === ikbalSira;
                    return (
                      <tr
                        key={s.team}
                        className={`border-b border-[var(--border-subtle)] last:border-b-0 ${
                          ikbalMi ? "bg-[var(--brand-navy-soft)]" : ""
                        }`}
                      >
                        <td className="py-2 px-2 text-[11px] font-bold text-[var(--text-muted)] k-sayi">
                          {i + 1}
                        </td>
                        <td className="py-2 px-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <TeamLogoBadge teamName={s.team} logoUrl={resolveTeamLogoUrl(s.team)} />
                            <span
                              className={`text-xs font-extrabold truncate ${
                                ikbalMi ? "text-[var(--brand-ink)]" : "text-[var(--text-primary)]"
                              }`}
                            >
                              {s.team}
                            </span>
                            {ikbalMi ? (
                              <span className="px-1.5 py-0.5 rounded-md bg-[var(--brand-red)] text-white text-[9px] font-black shrink-0">
                                KULÜBÜMÜZ
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-center text-xs font-bold text-[var(--text-secondary)] k-sayi">{s.played}</td>
                        <td className="py-2 px-2 text-center text-xs font-bold text-[var(--text-secondary)] k-sayi">{s.won}</td>
                        <td className="py-2 px-2 text-center text-xs font-bold text-[var(--text-secondary)] k-sayi">{s.drawn}</td>
                        <td className="py-2 px-2 text-center text-xs font-bold text-[var(--text-secondary)] k-sayi">{s.lost}</td>
                        <td className="py-2 px-2 text-center text-xs font-bold text-[var(--text-secondary)] k-sayi">{s.goalsFor}</td>
                        <td className="py-2 px-2 text-center text-xs font-bold text-[var(--text-secondary)] k-sayi">{s.goalsAgainst}</td>
                        <td className="py-2 px-2 text-center text-xs font-bold text-[var(--text-secondary)] k-sayi">
                          {s.goalDiff > 0 ? `+${s.goalDiff}` : s.goalDiff}
                        </td>
                        <td className="py-2 px-2 text-center text-sm font-black text-[var(--text-primary)] k-sayi">{s.points}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <p className="text-[10px] font-semibold text-[var(--text-muted)]">
              Sıralamada eşitlik bozma önceliği: puan → ikili averaj (kendi aralarındaki maçlar) →
              genel averaj → atılan gol. Skorlar Corumfit senkronu ve panel girişleriyle otomatik
              güncellenir.
            </p>
          </section>
        ) : null}
      </Vitrin>
    </div>
  );
}