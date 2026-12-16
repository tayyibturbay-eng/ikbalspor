"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { Iskelet, Vitrin } from "@/components/ikbal/Motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
import {
  fetchFixtureData,
  type FixtureData,
  type FixtureRow,
  type MatchScoreRow,
} from "@/lib/fixture-data";
import { resolveTeamLogoUrl } from "@/lib/team-logo-matcher";
import { yasGrubuKumesi } from "@/lib/club-sync";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import {
  puanDurumuGruplari,
  puanLigEtiketi,
  type PuanMaaci,
} from "@/lib/puan-durumu";

const supabase = createClient();

function formatDateTR(raw?: string | null, timeStr?: string | null): string {
  if (!raw) return "Tarih belirtilmedi";
  const dateOnly = raw.slice(0, 10);
  const parts = dateOnly.split("-");
  const formatted =
    parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : dateOnly;
  const cleanTime = (timeStr || "").slice(0, 5);
  return cleanTime ? `${formatted} • ${cleanTime}` : formatted;
}

/** Tek kaynak: puan-durumu kütüphanesindeki lig kovası etiketi. */
function normalizeGroupLabel(raw?: string | null): string {
  return puanLigEtiketi(raw);
}

/**
 * Satır MAÇ satırı mı? Etkinlik/görev satırları fikstür listesinde ve puan
 * durumunda yeri yok. Boş task_type eski kayıt → maç sayılır (web'in
 * AnaSayfaFikstur.isMatchTask / mobil club-utils.maçGöreviMi kararıyla birebir).
 */
function macSatiriMi(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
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
      <Image
        src={logoUrl}
        alt={teamName}
        width={28}
        height={28}
        sizes="28px"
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

/**
 * FİKSTÜR GÖRÜNÜMÜ. İlk veri sunucudan gelir (page.tsx → unstable_cache);
 * realtime yalnız tasks_assignments + match_results'e abonedir ve payload'ı
 * doğrudan state'e işler. Tam yeniden-çekme yalnız bağlantı kopunca.
 */
export default function FiksturView({
  initial,
}: {
  initial?: FixtureData | null;
}) {
  const [matches, setMatches] = useState<FixtureRow[]>(
    () => initial?.matches ?? []
  );
  const [scoresMap, setScoresMap] = useState<Record<string, MatchScoreRow>>(
    () => {
      const map: Record<string, MatchScoreRow> = {};
      for (const r of initial?.scores ?? []) {
        if (r.match_id) map[r.match_id] = r;
      }
      return map;
    }
  );
  const [selectedGroup, setSelectedGroup] = useState<string>("Tümü");
  const [loading, setLoading] = useState<boolean>(!initial);

  // Tam tazeleme (bağlantı kopması / sunucu ilk çekimi yok) — sunucuyla
  // aynı sayfalamalı sorgu modülden çağrılır.
  const reloadFixtures = useCallback(async () => {
    try {
      const { matches: tumSatirlar, scores } = await fetchFixtureData(supabase);
      setMatches(tumSatirlar);
      const nextMap: Record<string, MatchScoreRow> = {};
      for (const r of scores) {
        if (r.match_id) nextMap[r.match_id] = r;
      }
      setScoresMap(nextMap);
    } finally {
      setLoading(false);
    }
  }, []);

  const applyFixtureEvents = useCallback(
    (events: ClubTableEvent[]) => {
      const taskUpserts = new Map<string, FixtureRow>();
      const taskRemoves = new Set<string>();
      const scoreUpserts = new Map<string, MatchScoreRow>();
      const scoreRemoves = new Set<string>();
      let fullReload = false;

      for (const e of events) {
        if (e.table === "tasks_assignments") {
          const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as FixtureRow;
          if (!row?.id) {
            fullReload = true;
            continue;
          }
          if (e.eventType === "DELETE") {
            taskRemoves.add(row.id);
          } else {
            taskUpserts.set(row.id, row);
            taskRemoves.delete(row.id);
          }
        } else if (e.table === "match_results") {
          const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as MatchScoreRow;
          if (!row?.match_id) {
            fullReload = true;
            continue;
          }
          if (e.eventType === "DELETE") {
            scoreRemoves.add(row.match_id);
          } else {
            scoreUpserts.set(row.match_id, row);
            scoreRemoves.delete(row.match_id);
          }
        }
      }

      if (taskUpserts.size > 0 || taskRemoves.size > 0) {
        setMatches((prev) => {
          let next = taskRemoves.size
            ? prev.filter((m) => !taskRemoves.has(m.id))
            : prev.slice();
          for (const r of taskUpserts.values()) {
            const i = next.findIndex((m) => m.id === r.id);
            if (i >= 0) next[i] = r;
            else next.push(r);
          }
          next.sort((a, b) =>
            String(a.event_date || "").localeCompare(String(b.event_date || ""))
          );
          return next;
        });
      }

      if (scoreUpserts.size > 0 || scoreRemoves.size > 0) {
        setScoresMap((prev) => {
          const next = { ...prev };
          for (const k of scoreRemoves) delete next[k];
          for (const [k, v] of scoreUpserts) next[k] = v;
          return next;
        });
      }

      if (fullReload) void reloadFixtures();
    },
    [reloadFixtures]
  );

  useEffect(() => {
    if (!initial) void reloadFixtures();
    // PUAN DURUMU lig genelinin TÜM maçlarına muhtaç: tasks_assignments
    // şart. match_results skorları için abone eksikti; eklendi. Eski
    // subscribeClubLiveUpdates 5 tablonun 3'ünü (club_messages,
    // prayer_attendance, players) bu sayfa hiç kullanmıyordu.
    const unsubscribe = subscribeClubTables({
      supabase,
      tables: ["tasks_assignments", "match_results"],
      channelName: "fikstur-page-live",
      onEvents: applyFixtureEvents,
      onReload: () => {
        void reloadFixtures();
      },
    });
    return () => {
      unsubscribe();
    };
  }, [initial, reloadFixtures, applyFixtureEvents]);

  // FİKS TÜR LİSTESİ YALNIZ KULÜBÜMÜZÜN MAÇLARINI GÖSTERİR. Corumfit senkronu
  // lig genelinin tamamını yazar (puan durumu buna muhtaç); ikbalMacMi()
  // süzgeci listeyi 350+ satırdan ~50 İkbal maçına indirir. Etkinlik/görev
  // satırları maç olmadığı için bu listede hiç gösterilmez — puan durumu
  // hesabıysa aşağıda süzgeçSİZ tüm maçlarla çalışmaya devam eder.
  const ikbalMaclar = useMemo(
    () => matches.filter((m) => macSatiriMi(m.task_type) && ikbalMacMi(m)),
    [matches]
  );

  const ageGroups = useMemo(() => {
    const set = new Set<string>(["Tümü"]);
    for (const m of ikbalMaclar) {
      const label = normalizeGroupLabel(m.age_group);
      if (label) set.add(label);
    }
    return Array.from(set);
  }, [ikbalMaclar]);

  const filteredMatches = useMemo(() => {
    if (selectedGroup === "Tümü") return ikbalMaclar;
    // Set mantığı (mobil club-sync.yasGrubuKumesi ile aynı): "U14-U15" gibi
    // ORTAK lig etiketleri her iki çipte de görünmeli. normalizeGroupLabel
    // tek etiket döndürdüğü için eski eşitlik kontrolü ortak maçları ikinci
    // çipten (örn. U15 LİGİ) gizliyordu.
    const secilenKume = yasGrubuKumesi(selectedGroup);
    return ikbalMaclar.filter((m) => {
      const kume = yasGrubuKumesi(m.age_group);
      if (secilenKume.length > 0 && kume.length > 0) {
        return kume.some((k) => secilenKume.includes(k));
      }
      // Set üretilemeyen serbest metinler (GENEL, "1. Amatör Küme", …):
      // eski davranış — etiket eşitliği.
      return normalizeGroupLabel(m.age_group) === selectedGroup;
    });
  }, [ikbalMaclar, selectedGroup]);

  const logoCache = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of filteredMatches) {
      const { home, away } = parseMatchSides(m);
      if (!map.has(home)) map.set(home, resolveTeamLogoUrl(home));
      if (!map.has(away)) map.set(away, resolveTeamLogoUrl(away));
    }
    return map;
  }, [filteredMatches]);

  // PUAN DURUMU — skorlu TÜM maçlardan hesaplanır (lig bazında, ikbal
  // süzgeci YOK: tablo lig genelinin tamamına muhtaç). Corumfit senkronu ya
  // da panelden girilen skor match_results'ı güncellediği an realtime abonesi
  // sayfayı tazeler; tablo kendiliğinden yenilenir.
  const puanLigleri = useMemo(() => {
    const byLig = new Map<string, PuanMaaci[]>();
    for (const m of matches) {
      if (!macSatiriMi(m.task_type)) continue;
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

  // İkbal'in oynadığı ligler öne gelsin: etiketler alfabetik ama VARSAYILAN
  // seçim İkbal'li lig.
  const puanLigEtiketleri = useMemo(
    () => Array.from(puanLigleri.keys()).sort((a, b) => a.localeCompare(b, "tr")),
    [puanLigleri]
  );
  const varsayilanPuanLigi = useMemo(() => {
    const ikballi = puanLigEtiketleri.find((lig) =>
      (puanLigleri.get(lig) ?? []).some(
        (m) =>
          m.home.toLocaleLowerCase("tr-TR").includes("ikbal") ||
          m.away.toLocaleLowerCase("tr-TR").includes("ikbal")
      )
    );
    return ikballi ?? (puanLigEtiketleri[0] ?? null);
  }, [puanLigEtiketleri, puanLigleri]);
  const [puanLigiSecim, setPuanLigiSecim] = useState<string | null>(null);
  const aktifPuanLigi =
    selectedGroup !== "Tümü" && puanLigleri.has(selectedGroup)
      ? selectedGroup
      : puanLigiSecim && puanLigleri.has(puanLigiSecim)
        ? puanLigiSecim
        : varsayilanPuanLigi;

  // A/B GRUPLARI: grup etiketi DB'de tutulmuyor; puanDurumuGruplari() oynanan
  // maçların bağlantısından ayırıyor (U17 ve 1. Amatör'de gerçek ikişer grup,
  // U14 tek grup — Aralık 2026 verisiyle doğrulandı). Tek grublu ligde tek
  // tablo, etiket çipi ÇIKMAZ.
  const puanGruplari = useMemo(
    () => (aktifPuanLigi ? puanDurumuGruplari(puanLigleri.get(aktifPuanLigi) ?? []) : []),
    [aktifPuanLigi, puanLigleri]
  );
  const [grupSecim, setGrupSecim] = useState<string | null>(null);
  const aktifGrup = useMemo(() => {
    if (puanGruplari.length === 0) return null;
    const secili = grupSecim
      ? puanGruplari.find((g) => g.ad === grupSecim)
      : undefined;
    if (secili) return secili;
    return (
      puanGruplari.find((g) =>
        g.satirlar.some((s) => s.team.toLocaleLowerCase("tr-TR").includes("ikbal"))
      ) ?? puanGruplari[0]
    );
  }, [puanGruplari, grupSecim]);
  const puanSatirlari = aktifGrup?.satirlar ?? [];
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
                <h2 className="k-posta text-lg text-[var(--text-primary)]">
                  Puan Durumu
                  {aktifGrup && puanGruplari.length > 1 ? (
                    <span className="ml-2 text-xs align-middle text-[var(--text-muted)] font-bold">
                      • {aktifGrup.ad}
                    </span>
                  ) : null}
                </h2>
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

            {puanGruplari.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="k-koz text-[9px] !text-[var(--text-muted)] mr-1">
                  GRUP
                </span>
                {puanGruplari.map((g) => {
                  const aktif = aktifGrup?.ad === g.ad;
                  return (
                    <button
                      key={g.ad}
                      type="button"
                      onClick={() => setGrupSecim(g.ad)}
                      className={`px-3 py-1 rounded-xl text-[11px] font-extrabold transition-colors cursor-pointer ${
                        aktif
                          ? "bg-[var(--brand-red)] text-white"
                          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--brand-red)]"
                      }`}
                    >
                      {g.ad}
                      <span className={aktif ? "text-amber-200" : "text-[var(--text-muted)]"}>
                        {" "}
                        • {g.takimSayisi} takım
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div className="max-h-[32rem] overflow-auto -mx-1 px-1">
              <table className="w-full min-w-[560px] border-separate border-spacing-0">
                <thead>
                  <tr className="k-koz text-[9px] !text-[var(--text-muted)]">
                    <th className="sticky top-0 z-10 text-left font-extrabold py-2 px-2 w-8 bg-[var(--bg-surface)] border-b border-[var(--border-strong)]">
                      #
                    </th>
                    <th className="sticky top-0 z-10 text-left font-extrabold py-2 px-2 bg-[var(--bg-surface)] border-b border-[var(--border-strong)]">
                      Takım
                    </th>
                    {["O", "G", "B", "M", "A.Gol", "Y.Gol", "AV", "P"].map((k) => (
                      <th
                        key={k}
                        className={`sticky top-0 z-10 text-center font-extrabold py-2 px-2 bg-[var(--bg-surface)] border-b border-[var(--border-strong)] ${
                          k === "P" ? "w-10" : "w-9"
                        }`}
                      >
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {puanSatirlari.map((s, i) => {
                    const ikbalMi = i === ikbalSira;
                    const toplam = puanSatirlari.length;
                    const ustBant = toplam >= 5 && i < 4;
                    const dusmeBant = toplam >= 6 && i >= toplam - 2;
                    const kenar = ikbalMi
                      ? "border-l-[3px] border-l-[var(--brand-red)]"
                      : dusmeBant
                        ? "border-l-[3px] border-l-red-500"
                        : ustBant
                          ? "border-l-[3px] border-l-emerald-500"
                          : "border-l-[3px] border-l-transparent";
                    const zemin = ikbalMi
                      ? "bg-[var(--brand-navy-soft)]"
                      : dusmeBant
                        ? "bg-red-500/[0.07]"
                        : ustBant
                          ? "bg-emerald-500/[0.07]"
                          : i % 2 === 1
                            ? "bg-[var(--bg-subtle)]"
                            : "";
                    const tdTaban = "py-2 px-2 border-b border-[var(--border-subtle)]";
                    return (
                      <tr
                        key={s.team}
                        className={`transition-colors hover:bg-[var(--brand-navy-soft)] last:[&>td]:border-b-0 ${zemin}`}
                      >
                        <td className={`${tdTaban} ${kenar} text-[11px] font-bold text-[var(--text-muted)] k-sayi`}>
                          {i + 1}
                        </td>
                        <td className={`${tdTaban} ${ikbalMi ? "font-extrabold" : ""}`}>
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
                        <td className={`${tdTaban} text-center text-xs font-bold text-[var(--text-secondary)] k-sayi`}>{s.played}</td>
                        <td className={`${tdTaban} text-center text-xs font-bold text-[var(--text-secondary)] k-sayi`}>{s.won}</td>
                        <td className={`${tdTaban} text-center text-xs font-bold text-[var(--text-secondary)] k-sayi`}>{s.drawn}</td>
                        <td className={`${tdTaban} text-center text-xs font-bold text-[var(--text-secondary)] k-sayi`}>{s.lost}</td>
                        <td className={`${tdTaban} text-center text-xs font-bold text-[var(--text-secondary)] k-sayi`}>{s.goalsFor}</td>
                        <td className={`${tdTaban} text-center text-xs font-bold text-[var(--text-secondary)] k-sayi`}>{s.goalsAgainst}</td>
                        <td className={`${tdTaban} text-center text-xs font-bold text-[var(--text-secondary)] k-sayi`}>
                          {s.goalDiff > 0 ? `+${s.goalDiff}` : s.goalDiff}
                        </td>
                        <td className={`${tdTaban} text-center text-sm font-black text-[var(--text-primary)] k-sayi`}>{s.points}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[10px] font-bold text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/70 inline-block" aria-hidden="true" />
                İlk 4 sıra
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-red-500/70 inline-block" aria-hidden="true" />
                Son 2 — düşme hattı
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[var(--brand-navy-soft)] border border-[var(--border-strong)] inline-block" aria-hidden="true" />
                Kulübümüz
              </span>
            </div>
            <p className="text-[10px] font-semibold text-[var(--text-muted)]">
              Sıralamada eşitlik bozma önceliği: puan → ikili averaj (kendi aralarındaki maçlar) →
              genel averaj → atılan gol. Skorlar Corumfit senkronu ve panel girişleriyle otomatik
              güncellenir. A/B grupları oynanan maçların bağlantısından otomatik ayrıştırılır;
              lig tek küme oynuyorsa tek tablo gösterilir.
            </p>
          </section>
        ) : null}
      </Vitrin>
    </div>
  );
}