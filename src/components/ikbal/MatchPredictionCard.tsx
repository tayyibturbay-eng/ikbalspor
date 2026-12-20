"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubTables } from "@/lib/realtime-club";
import { isDateInCurrentWeek } from "@/lib/club-utils";
import { yasGrubuKumesi } from "@/lib/club-sync";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { Iskelet } from "@/components/ikbal/Motion";
import { EASE } from "@/lib/motion";
import { OTURUM_YOK_MESAJI, sporcuIstem } from "@/lib/player-api";

const supabase = createClient();

function yerelSporcuKimligiOku(): string {
  try {
    return (
      localStorage.getItem("ikbal_logged_player_id") ||
      localStorage.getItem("ikbal_player_id") ||
      ""
    ).trim();
  } catch {
    return "";
  }
}

function yerelKimlikAboneOl(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const olay = () => cb();
  window.addEventListener("storage", olay);
  window.addEventListener("ikbal-auth-changed", olay);
  return () => {
    window.removeEventListener("storage", olay);
    window.removeEventListener("ikbal-auth-changed", olay);
  };
}

function useYerelSporcuKimligi(): string {
  return useSyncExternalStore(
    yerelKimlikAboneOl,
    yerelSporcuKimligiOku,
    () => ""
  );
}

interface MatchTaskRow {
  id: string;
  title: string;
  age_group?: string | null;
  task_type?: string | null;
  event_date?: string | null;
  match_time?: string | null;
  location?: string | null;
  created_at?: string | null;
  home_team?: string | null;
  away_team?: string | null;
}

interface MatchResultRow {
  match_id: string;
  home_goals: number;
  away_goals: number;
  scorer_player_ids?: string[] | null;
  goal_events?: Array<{ player_id: string; player_name: string; goals: number }> | null;
  is_finalized?: boolean | null;
}

interface PredictionRecord {
  id: string;
  player_id: string;
  age_group: string;
  match_title: string;
  home_score: number;
  away_score: number;
  first_scorer_name?: string | null;
  scorer_multiplier?: number | null;
  actual_home_score?: number | null;
  actual_away_score?: number | null;
  actual_scorer_name?: string | null;
  awarded_points?: number | null;
  reward_claimed?: boolean | null;
  created_at?: string | null;
}

interface SquadPlayerRow {
  welcome_bonus_claimed?: boolean | null;
  id: string;
  full_name: string;
  age_group: string;
  secondary_age_group?: string | null;
  jersey_number?: number | null;
}

interface MatchPredictionCardProps {
  playerId?: string | null;
  playerAgeGroup?: string | null;
  currentSkillPoints?: number;
  onRewardClaimed?: (pointsAdded: number) => void;
}

function formatMatchDateShort(raw?: string | null): string {
  if (!raw) return "";
  const clean = String(raw).trim().slice(0, 10);
  const parts = clean.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }
  return clean;
}

function getMatchStartDate(match: MatchTaskRow): Date | null {
  if (!match.event_date) return null;
  const datePart = match.event_date.slice(0, 10);
  const timePart = (match.match_time || "23:59").slice(0, 5);
  const parsed = new Date(`${datePart}T${timePart}:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isMatchStarted(match: MatchTaskRow, nowMs: number): boolean {
  if (!nowMs) return false;
  const start = getMatchStartDate(match);
  if (!start) return false;
  return nowMs >= start.getTime();
}

function getOutcomeCode(home: number, away: number): "HOME" | "AWAY" | "DRAW" {
  if (home > away) return "HOME";
  if (away > home) return "AWAY";
  return "DRAW";
}

export function scorePredictionAgainstResult(params: {
  predHome: number;
  predAway: number;
  actualHome: number;
  actualAway: number;
  predScorerName?: string | null;
  actualScorerNames?: string[];
  multiplier?: number | null;
}): {
  points: number;
  outcomeHit: boolean;
  homeGoalHit: boolean;
  awayGoalHit: boolean;
  scorerHit: boolean;
  usedMultiplier: 1 | 2 | 3;
} {
  const outcomeHit =
    getOutcomeCode(params.predHome, params.predAway) ===
    getOutcomeCode(params.actualHome, params.actualAway);
  const homeGoalHit = params.predHome === params.actualHome;
  const awayGoalHit = params.predAway === params.actualAway;

  const cleanPredScorer = (params.predScorerName || "")
    .trim()
    .toLocaleLowerCase("tr-TR");
  const actualScorers = (params.actualScorerNames || []).map((s) =>
    s.trim().toLocaleLowerCase("tr-TR")
  );
  const scorerHit = Boolean(
    cleanPredScorer && actualScorers.includes(cleanPredScorer)
  );

  const rawMult = Number(params.multiplier ?? 1);
  const usedMultiplier: 1 | 2 | 3 =
    rawMult === 1 || rawMult === 2 || rawMult === 3 ? rawMult : 1;

  let points = 0;
  if (outcomeHit) points += 3;
  if (homeGoalHit) points += 1;
  if (awayGoalHit) points += 1;
  if (scorerHit) points += usedMultiplier;

  return {
    points,
    outcomeHit,
    homeGoalHit,
    awayGoalHit,
    scorerHit,
    usedMultiplier,
  };
}

export function MatchPredictionCard({
  playerId,
  playerAgeGroup,
  onRewardClaimed,
}: MatchPredictionCardProps) {
  const azaltilmis = useReducedMotion();
  const [yukleniyor, setYukleniyor] = useState<boolean>(true);
  const [matches, setMatches] = useState<MatchTaskRow[]>([]);
  const [resultsByMatchTitle, setResultsByMatchTitle] = useState<
    Record<string, MatchResultRow>
  >({});
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [players, setPlayers] = useState<SquadPlayerRow[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>("");
  const [homeScore, setHomeScore] = useState<string>("1");
  const [awayScore, setAwayScore] = useState<string>("0");
  const [firstScorer, setFirstScorer] = useState<string>("");
  const [extraScorerIds, setExtraScorerIds] = useState<string[]>([]);
  const [showExtraSearch, setShowExtraSearch] = useState<boolean>(false);
  const [extraSearchQuery, setExtraSearchQuery] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [welcomeClaiming, setWelcomeClaiming] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(0);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    try {
    const [mRes, pRes, plRes, rRes] = await Promise.all([
      // limit(120) eski → en eski 120 satırı getiriyordu; Corumfit lig
      // genelinin tamamını yazdığı için yaklaşan maçlar kaybolabiliyordu.
      // SüzgeçSİZ çekilir, aşağıda yalnız İKBAL MAÇLARI bırakılır.
      supabase
        .from("tasks_assignments")
        .select(
          "id, title, age_group, task_type, event_date, match_time, location, created_at, home_team, away_team"
        )
        .order("event_date", { ascending: true }),
      supabase
        .from("match_predictions")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(120),
      // K2 okuma göçü: 6 kolonun tamamı PII'siz players_halka view'ında var.
      supabase
        .from("players_halka")
        .select(
          "id, full_name, age_group, secondary_age_group, jersey_number, welcome_bonus_claimed"
        )
        .order("full_name", { ascending: true }),
      supabase.from("match_results").select("*"),
    ]);

    // Tahmin listesi YALNIZ kulübümüzün maçları: Corumfit lig genelinin
    // tamamını yazıyor; sporcu rakip takımların maçını tahmin edemez.
    const matchRows = ((mRes.data as MatchTaskRow[] | null) || []).filter(
      (m) => {
        const t = (m.task_type || "").toLowerCase();
        const title = (m.title || "").toLowerCase();
        const matchLike =
          t.includes("maç") ||
          t.includes("mac") ||
          t.includes("match") ||
          title.includes("maç") ||
          title.includes("vs") ||
          title.includes("-") ||
          !m.task_type;
        return matchLike && ikbalMacMi(m);
      }
    );

    const idToTitle = new Map<string, string>();
    for (const mr of matchRows) {
      idToTitle.set(mr.id, mr.title);
    }

    const resMap: Record<string, MatchResultRow> = {};
    for (const r of (rRes.data as MatchResultRow[] | null) || []) {
      const mTitle = idToTitle.get(r.match_id);
      if (mTitle && r.is_finalized) {
        resMap[mTitle] = r;
      }
    }

    setMatches(matchRows);
    setResultsByMatchTitle(resMap);
    setPredictions((pRes.data as PredictionRecord[] | null) || []);
    setPlayers((plRes.data as SquadPlayerRow[] | null) || []);
    } finally {
      // Yükleme bitmeden "maç yok / tahmin yok" YALANI gösterilmesin.
      setYukleniyor(false);
    }
  }, []);

  useEffect(() => {
    const syncClock = () => setNowMs(Date.now());
    const initTimer = window.setTimeout(() => {
      syncClock();
      void loadData();
    }, 0);

    const clockInterval = window.setInterval(syncClock, 15000);

    // DAR abone: yalnız bu kartın yüklediği 4 tablo. (Eski
    // subscribeClubLiveUpdates club_messages + prayer_attendance'a da
    // aboneydi, match_results'a ise hiç abone değildi — skor değişimi
    // tahmin kartını tazelemiyordu.) Burst'ler helper'da tek reload'a iner.
    // K2/SEÇENEK C: players SELECT'i anon'dan kapanınca players olayları bu
    // abonelikte DÜŞER (view olay üretmez). Handler zaten saf refetch'ti
    // (onEvents → loadData); kadro değişikliği artık diğer üç tablonun
    // olayında ya da bağlantı yenilenince (onReload) geliyor. Kalıcı çözüm:
    // pg_notify→broadcast (FAZ2.md §2.7 SIRA 6). Abonelik revoke öncesi
    // çalışmaya devam ettiği için BİLİNÇLİ bırakıldı.
    const unsubscribe = subscribeClubTables({
      supabase,
      tables: ["tasks_assignments", "match_predictions", "players", "match_results"],
      channelName: "web-match-predictions-live",
      onEvents: () => {
        void loadData();
      },
      onReload: () => {
        void loadData();
      },
    });

    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(clockInterval);
      unsubscribe();
    };
  }, [loadData]);

  // Pazartesi 00:00 - Pazar 23:59:59 hafta penceresi; her Pazartesi 00:00'da otomatik yenilenir.
  const weeklyMatches = useMemo(() => {
    if (!nowMs) return [];
    return matches.filter((m) => isDateInCurrentWeek(m.event_date, nowMs));
  }, [matches, nowMs]);

  useEffect(() => {
    setSelectedMatchId((prev) => {
      if (prev && weeklyMatches.some((x) => x.id === prev)) return prev;
      return weeklyMatches[0]?.id || "";
    });
  }, [weeklyMatches]);

  const selectedMatch = useMemo(
    () =>
      weeklyMatches.find((m) => m.id === selectedMatchId) ||
      weeklyMatches[0] ||
      null,
    [weeklyMatches, selectedMatchId]
  );

  const lockedByTime = useMemo(
    () => (selectedMatch ? isMatchStarted(selectedMatch, nowMs) : false),
    [selectedMatch, nowMs]
  );

  const propId = playerId && playerId.trim() ? playerId.trim() : "";
  const depolananId = useYerelSporcuKimligi();
  const effectivePlayerId = propId || depolananId || "guest";

  const isPlayerAuthenticated = Boolean(
    (playerId && playerId.trim()) ||
      (effectivePlayerId && effectivePlayerId !== "guest")
  );

  const groupScorerOptions = useMemo(() => {
    // Set mantığı: "U14-U15" gibi ortak gruplarda her iki grubun oyuncuları da oynar.
    const hedef = yasGrubuKumesi(selectedMatch?.age_group || playerAgeGroup || "");
    const baseFiltered =
      hedef.length === 0 || hedef.includes("TÜMÜ")
        ? players
        : players.filter((p) => {
            const kume = [
              ...yasGrubuKumesi(p.age_group),
              ...yasGrubuKumesi(p.secondary_age_group),
            ];
            return (
              kume.includes("TÜMÜ") ||
              kume.some((k) => hedef.includes(k)) ||
              extraScorerIds.includes(p.id)
            );
          });

    const scorerStats = new Map<
      string,
      { totalGoals: number; recentGoals: number; lastTs: number }
    >();

    const hasClientClock = nowMs > 0;
    const recentWindowMs = 21 * 24 * 60 * 60 * 1000;

    for (const pr of predictions) {
      if (!pr.actual_scorer_name || !pr.actual_scorer_name.trim()) continue;
      const names = pr.actual_scorer_name
        .split(",")
        .map((s) => s.trim().toLocaleLowerCase("tr-TR"))
        .filter(Boolean);
      const ts = pr.created_at ? new Date(pr.created_at).getTime() : 0;
      const isRecent =
        hasClientClock && ts > 0 && nowMs - ts <= recentWindowMs;

      for (const key of names) {
        const prev = scorerStats.get(key) || {
          totalGoals: 0,
          recentGoals: 0,
          lastTs: 0,
        };
        scorerStats.set(key, {
          totalGoals: prev.totalGoals + 1,
          recentGoals: prev.recentGoals + (isRecent ? 1 : 0),
          lastTs: Math.max(prev.lastTs, Number.isNaN(ts) ? 0 : ts),
        });
      }
    }

    return baseFiltered.map((p) => {
      const key = p.full_name.trim().toLocaleLowerCase("tr-TR");
      const stat = scorerStats.get(key) || {
        totalGoals: 0,
        recentGoals: 0,
        lastTs: 0,
      };

      let mult: 1 | 2 | 3 = 2;
      if (hasClientClock) {
        if (stat.totalGoals >= 3 && stat.recentGoals >= 2) {
          mult = 1;
        } else if (stat.totalGoals === 0 || stat.recentGoals === 0) {
          mult = 3;
        } else {
          mult = 2;
        }
      }

      return { ...p, multiplier: mult };
    });
  }, [players, predictions, selectedMatch, playerAgeGroup, nowMs, extraScorerIds]);

  const searchedOutsidePlayers = useMemo(() => {
    const q = extraSearchQuery.trim().toLocaleLowerCase("tr-TR");
    const existingIds = new Set(groupScorerOptions.map((p) => p.id));
    const candidates = players.filter((p) => !existingIds.has(p.id));
    if (!q) return candidates.slice(0, 8);
    return candidates
      .filter(
        (p) =>
          p.full_name.toLocaleLowerCase("tr-TR").includes(q) ||
          (p.age_group || "").toLocaleLowerCase("tr-TR").includes(q)
      )
      .slice(0, 8);
  }, [players, groupScorerOptions, extraSearchQuery]);

  function handlePickExtraScorer(pl: SquadPlayerRow) {
    setExtraScorerIds((prev) => (prev.includes(pl.id) ? prev : [...prev, pl.id]));
    setFirstScorer(pl.full_name);
    setExtraSearchQuery("");
    setShowExtraSearch(false);
  }

  const selectedScorerMult = useMemo(() => {
    if (!firstScorer) return 1;
    const found = groupScorerOptions.find((x) => x.full_name === firstScorer);
    return found ? found.multiplier : 1;
  }, [firstScorer, groupScorerOptions]);

  function resolvePredictionPoints(pred: PredictionRecord): {
    isDeclared: boolean;
    points: number;
    detailLabel: string;
  } {
    const officialResult = resultsByMatchTitle[pred.match_title];
    const hasActualScores =
      typeof pred.actual_home_score === "number" &&
      typeof pred.actual_away_score === "number";

    const actualHome = officialResult
      ? Number(officialResult.home_goals ?? 0)
      : hasActualScores
      ? Number(pred.actual_home_score)
      : null;
    const actualAway = officialResult
      ? Number(officialResult.away_goals ?? 0)
      : hasActualScores
      ? Number(pred.actual_away_score)
      : null;

    if (actualHome === null || actualAway === null) {
      return {
        isDeclared: false,
        points: 0,
        detailLabel: "Maç sonucu açıklanmadı (0p)",
      };
    }

    const actualScorerNames = officialResult?.goal_events?.length
      ? officialResult.goal_events.map((g) => g.player_name)
      : (pred.actual_scorer_name || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

    const calc = scorePredictionAgainstResult({
      predHome: Number(pred.home_score ?? 0),
      predAway: Number(pred.away_score ?? 0),
      actualHome,
      actualAway,
      predScorerName: pred.first_scorer_name,
      actualScorerNames,
      multiplier: pred.scorer_multiplier,
    });

    const parts: string[] = [];
    if (calc.outcomeHit) parts.push("Sonuç +3");
    if (calc.homeGoalHit) parts.push("Ev Gol +1");
    if (calc.awayGoalHit) parts.push("Dep Gol +1");
    if (calc.scorerHit) parts.push(`Golcü +${calc.usedMultiplier}`);

    return {
      isDeclared: true,
      points: calc.points,
      detailLabel:
        parts.length > 0
          ? `Sonuç ${actualHome}-${actualAway} • ${parts.join(", ")}`
          : `Sonuç ${actualHome}-${actualAway} • Puan gelmedi`,
    };
  }

  async function handleSavePrediction() {
    setFeedback(null);

    if (!selectedMatch) {
      setFeedback({
        ok: false,
        text: "Bu hafta tahmin yapılacak maç bulunmuyor.",
      });
      return;
    }

    if (lockedByTime) {
      setFeedback({
        ok: false,
        text: "Maç saati geldiği için tahmin girişi kilitlendi.",
      });
      return;
    }

    const hNum = Math.max(0, Math.min(30, parseInt(homeScore, 10) || 0));
    const aNum = Math.max(0, Math.min(30, parseInt(awayScore, 10) || 0));
    const cleanScorer = firstScorer.trim() || null;
    const multVal = cleanScorer ? selectedScorerMult : 1;
    const createdAt = new Date().toISOString();
    const tempId = `temp-pred-${Date.now()}`;
    const snapshot = predictions;

    const optimisticPred: PredictionRecord = {
      id: tempId,
      player_id: effectivePlayerId,
      age_group: selectedMatch.age_group || playerAgeGroup || "Genel",
      match_title: selectedMatch.title,
      home_score: hNum,
      away_score: aNum,
      first_scorer_name: cleanScorer,
      scorer_multiplier: multVal,
      awarded_points: 0,
      reward_claimed: false,
      created_at: createdAt,
    };

    setSaving(true);
    setPredictions((prev) => [optimisticPred, ...prev]);
    setFirstScorer("");
    setFeedback({
      ok: true,
      text: `"${selectedMatch.title}" için ${hNum}-${aNum} skor tahmininiz kaydedildi. Puanlar maç sonucu açıklandığında hesaplanacaktır.`,
    });

    const sonuc = await sporcuIstem("tahmin", {
      matchTitle: optimisticPred.match_title,
      ageGroup: optimisticPred.age_group,
      homeScore: hNum,
      awayScore: aNum,
      firstScorer: cleanScorer,
      scorerMultiplier: multVal,
    });
    setSaving(false);

    if (!sonuc.ok) {
      setPredictions(snapshot);
      setFeedback({
        ok: false,
        text:
          sonuc.durum === 401
            ? OTURUM_YOK_MESAJI
            : "Tahmin kaydedilemedi, geri alındı: " +
              (sonuc.error || "bilinmeyen hata"),
      });
      return;
    }

    const kayit = sonuc.prediction as { id?: string; created_at?: string } | undefined;
    const yeniId = kayit?.id;
    if (yeniId) {
      setPredictions((prev) =>
        prev.map((x) =>
          x.id === tempId
            ? { ...x, id: yeniId, created_at: kayit?.created_at || x.created_at }
            : x
        )
      );
    }

    await loadData();
  }

  async function handleClaimReward(pred: PredictionRecord) {
    if (pred.reward_claimed) return;
    const resolved = resolvePredictionPoints(pred);
    if (!resolved.isDeclared) {
      setFeedback({
        ok: false,
        text: "Maç sonucu açıklanmadan puan aktarımı yapılamaz.",
      });
      return;
    }

    const rewardPts = resolved.points;
    if (rewardPts <= 0) {
      setFeedback({
        ok: false,
        text: "Bu maç tahmininden kazanılan puan bulunmuyor.",
      });
      return;
    }

    const snapshot = predictions;

    setClaimingId(pred.id);
    setFeedback(null);
    setPredictions((prev) =>
      prev.map((x) =>
        x.id === pred.id
          ? { ...x, awarded_points: rewardPts, reward_claimed: true }
          : x
      )
    );

    const sonuc = await sporcuIstem("odul-talep", { predictionId: pred.id });

    if (!sonuc.ok) {
      setPredictions(snapshot);
      setClaimingId(null);
      setFeedback({
        ok: false,
        text:
          sonuc.durum === 401
            ? OTURUM_YOK_MESAJI
            : sonuc.kod === "already_claimed"
            ? "Bu ödül zaten aktarılmış."
            : sonuc.kod === "not_declared"
            ? "Maç sonucu açıklanmadan puan aktarımı yapılamaz."
            : sonuc.kod === "not_owner"
            ? "Bu tahmin sizin adınıza kayıtlı değil."
            : sonuc.kod === "incomplete_result"
            ? "Maç sonucu eksik kaydedilmiş; yönetim skorları tamamlamalı."
            : sonuc.kod === "player_missing"
            ? "Sporcu kaydı bulunamadı; yönetimle görüşün."
            : (sonuc.error as string) || "Ödül aktarılamadı.",
      });
      await loadData();
      return;
    }

    const aktarilan = Number(sonuc.awardedPoints ?? 0);

    setPredictions((prev) =>
      prev.map((x) =>
        x.id === pred.id
          ? { ...x, awarded_points: aktarilan, reward_claimed: true }
          : x
      )
    );

    setClaimingId(null);
    if (aktarilan > 0) onRewardClaimed?.(aktarilan);
    setFeedback({
      ok: true,
      text:
        aktarilan > 0
          ? `+${aktarilan} puan oyuncu kartınıza aktarıldı!`
          : "Talebiniz kaydedildi; bu tahminden puan kazanılmamış.",
    });
    await loadData();
  }

  const welcomeRow = useMemo(
    () => players.find((p) => p.id === effectivePlayerId) || null,
    [players, effectivePlayerId]
  );
  const welcomeUnclaimed = Boolean(welcomeRow && !welcomeRow.welcome_bonus_claimed);

  async function handleClaimWelcome() {
    if (welcomeClaiming) return;
    setWelcomeClaiming(true);
    setFeedback(null);
    const sonuc = await sporcuIstem("hos-geldin", {});
    setWelcomeClaiming(false);
    if (!sonuc.ok) {
      setFeedback({
        ok: false,
        text:
          sonuc.durum === 401
            ? OTURUM_YOK_MESAJI
            : sonuc.kod === "already_claimed"
            ? "Hoş geldin hediyen zaten kartına aktarılmış."
            : (sonuc.error as string) || "Hoş geldin hediyesi aktarılamadı.",
      });
      return;
    }
    const pts = Number(sonuc.awardedPoints ?? 20);
    if (welcomeRow) {
      setPlayers((prev) =>
        prev.map((p) =>
          p.id === welcomeRow.id ? { ...p, welcome_bonus_claimed: true } : p
        )
      );
    }
    onRewardClaimed?.(pts);
    setFeedback({
      ok: true,
      text: `🎁 Hoş geldin hediyen kartına aktarıldı: +${pts} puan!`,
    });
    await loadData();
  }

  return (
    <section className="k-artik p-4 sm:p-6 space-y-5 text-[var(--text-primary)] tabular-nums min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
        <div className="space-y-0.5 min-w-0 flex-1">
          <span className="k-koz text-[10px] text-[var(--brand-red-text)] block">
            Çorum İkbal Spor Kulübü • Haftalık Tahmin (Pzt–Paz)
          </span>
          <h2 className="k-posta text-lg sm:text-2xl text-[var(--text-primary)] break-words">
            Maç Skor &amp; Golcü Tahmini
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Yalnızca bu haftanın (Pazartesi–Pazar) maçları listelenir; her
            Pazartesi 00:00&apos;da otomatik yenilenir. Sonuç +3p • Tek takım
            golü +1p (iki takım skoru +2p) • Golcü 1x/2x/3x.
          </p>
        </div>
        <span className="k-etiket k-etiket--lacivert shrink-0">
          Bu Hafta: {weeklyMatches.length} Maç
        </span>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSavePrediction();
        }}
        className="space-y-4 min-w-0"
      >
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 min-w-0">
          <div className="col-span-2 min-w-0">
            <label
              htmlFor="tahmin-mac-secim"
              className="k-koz text-[10px] block mb-1.5"
            >
              Haftanın Maçları (Pazartesi – Pazar)
            </label>
            <select
              id="tahmin-mac-secim"
              value={selectedMatch?.id || ""}
              onChange={(e) => {
                setSelectedMatchId(e.target.value);
                setFirstScorer("");
              }}
              className="k-alan font-bold min-h-[42px]"
            >
              {weeklyMatches.length === 0 ? (
                <option value="">
                  {yukleniyor
                    ? "Maçlar yükleniyor…"
                    : "Bu hafta (Pzt–Paz) tahmin yapılacak maç yok"}
                </option>
              ) : (
                weeklyMatches.map((m) => (
                  <option key={m.id} value={m.id}>
                    [{m.age_group || "Genel"}] {m.title}
                    {m.event_date ? ` • ${formatMatchDateShort(m.event_date)}` : ""}
                    {m.match_time ? ` • ${String(m.match_time).slice(0, 5)}` : ""}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="tahmin-ikbal-skor"
              className="k-koz text-[10px] block mb-1.5 truncate"
            >
              İkbal Spor Skor
            </label>
            <input
              id="tahmin-ikbal-skor"
              type="number"
              min={0}
              max={30}
              disabled={lockedByTime || !selectedMatch}
              value={homeScore}
              onChange={(e) => setHomeScore(e.target.value)}
              className="k-alan font-black text-center text-base min-h-[42px]"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor="tahmin-rakip-skor"
              className="k-koz text-[10px] block mb-1.5 truncate"
            >
              Rakip Skor
            </label>
            <input
              id="tahmin-rakip-skor"
              type="number"
              min={0}
              max={30}
              disabled={lockedByTime || !selectedMatch}
              value={awayScore}
              onChange={(e) => setAwayScore(e.target.value)}
              className="k-alan font-black text-center text-base min-h-[42px]"
            />
          </div>
        </div>

        <div className="space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="k-koz text-[10px]"
              id="tahmin-golcu-baslik"
            >
              Golcü Tahmini ({selectedMatch?.age_group || "Kadro"} Oyuncuları
              &amp; Çarpanlar)
            </span>
            {firstScorer && (
              <button
                type="button"
                onClick={() => setFirstScorer("")}
                className="text-[11px] font-extrabold text-[var(--brand-red-text)] hover:underline cursor-pointer"
              >
                Seçimi Temizle ({firstScorer} • {selectedScorerMult}x)
              </button>
            )}
          </div>

          {yukleniyor ? (
            <div className="flex flex-wrap gap-2" aria-hidden="true">
              <Iskelet className="h-10 w-32" radius={12} />
              <Iskelet className="h-10 w-40" radius={12} />
              <Iskelet className="h-10 w-28" radius={12} />
              <Iskelet className="h-10 w-36" radius={12} />
            </div>
          ) : groupScorerOptions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
              Bu yaş grubunda kayıtlı oyuncu bulunamadı.
            </div>
          ) : (
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-labelledby="tahmin-golcu-baslik"
            >
              {groupScorerOptions.map((pl) => {
                const selected = firstScorer === pl.full_name;
                return (
                  <motion.button
                    whileTap={azaltilmis ? undefined : { scale: 0.96 }}
                    key={pl.id}
                    type="button"
                    disabled={lockedByTime || !selectedMatch}
                    onClick={() =>
                      setFirstScorer(selected ? "" : pl.full_name)
                    }
                    className={`inline-flex items-center gap-2 min-h-[40px] px-3 py-2 rounded-xl border text-xs font-extrabold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed max-w-full ${
                      selected
                        ? "bg-[var(--brand-red)] border-[var(--brand-red)] text-white shadow-xs"
                        : "bg-[var(--bg-subtle)] border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--brand-navy)]"
                    }`}
                  >
                    <span className="truncate">
                      {pl.jersey_number ? `#${pl.jersey_number} ` : ""}
                      {pl.full_name}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-black shrink-0 ${
                        selected
                          ? "bg-white/20 text-white"
                          : pl.multiplier === 3
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : pl.multiplier === 2
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : "bg-[var(--brand-navy-soft)] text-[var(--brand-ink)]"
                      }`}
                    >
                      {pl.multiplier}x
                    </span>
                  </motion.button>
                );
              })}
            </div>
          )}

          <div className="pt-1">
            <button
              type="button"
              disabled={lockedByTime || !selectedMatch}
              onClick={() => setShowExtraSearch((prev) => !prev)}
              className="k-buton k-buton--hayalet min-h-[38px] !py-1.5 !px-3 !text-xs"
            >
              <span className="inline-flex w-4 h-4 items-center justify-center rounded-full bg-[var(--brand-red)] text-white text-[11px] font-black leading-none">
                +
              </span>
              <span>
                {showExtraSearch
                  ? "Arama Alanını Kapat"
                  : "Listede Olmayan Oyuncu Ekle"}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {showExtraSearch && (
                <motion.div
                  initial={azaltilmis ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={azaltilmis ? undefined : { opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: EASE.yumusak }}
                  className="mt-2 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-3 space-y-2"
                >
                  <input
                    type="text"
                    value={extraSearchQuery}
                    onChange={(e) => setExtraSearchQuery(e.target.value)}
                    placeholder="Oyuncu adı veya yaş grubu ara..."
                    className="k-alan text-xs sm:text-sm min-h-[40px]"
                  />
                  <div className="max-h-40 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {searchedOutsidePlayers.length === 0 ? (
                      <div className="py-2 text-xs text-[var(--text-muted)]">
                        Eşleşen başka oyuncu bulunamadı.
                      </div>
                    ) : (
                      searchedOutsidePlayers.map((op) => (
                        <div
                          key={op.id}
                          className="py-2 flex items-center justify-between gap-2 text-xs min-w-0"
                        >
                          <span className="font-bold text-[var(--text-primary)] truncate">
                            {op.full_name}{" "}
                            <span className="text-[var(--text-muted)]">
                              ({op.age_group})
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handlePickExtraScorer(op)}
                            className="k-buton k-buton--kirmizi min-h-[36px] !py-1 !px-2.5 !text-[11px] shrink-0"
                          >
                            + Seç
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {lockedByTime && (
          <div className="p-3.5 rounded-2xl bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-xs font-extrabold">
            Maç saati geldiği için tahmin girişi kilitlendi.
          </div>
        )}

        <AnimatePresence>
          {feedback && (
            <motion.div
              role="status"
              aria-live="polite"
              initial={azaltilmis ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={azaltilmis ? undefined : { opacity: 0 }}
              transition={{ duration: 0.22, ease: EASE.yumusak }}
              className={`p-3.5 rounded-2xl text-xs font-extrabold ${
                feedback.ok
                  ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
                  : "bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]"
              }`}
            >
              {feedback.text}
            </motion.div>
          )}
        </AnimatePresence>

        {!isPlayerAuthenticated ? (
          <Link
            href="/sporcu"
            className="k-buton k-buton--kirmizi w-full min-h-[44px] !py-3 !text-sm"
          >
            Tahmin için Sporcu Girişi Yapın
          </Link>
        ) : lockedByTime ? (
          <div className="w-full min-h-[44px] py-3.5 px-4 rounded-2xl bg-[var(--bg-subtle)] text-[var(--status-danger-text)] border border-[var(--status-danger-text)]/35 text-center text-xs sm:text-sm font-black">
            Maç saati geldiği için tahmin girişi kilitlendi.
          </div>
        ) : (
          <motion.button
            whileTap={azaltilmis ? undefined : { scale: 0.98 }}
            type="button"
            disabled={saving || !selectedMatch}
            onClick={() => {
              void handleSavePrediction();
            }}
            className="k-buton k-buton--kirmizi w-full min-h-[44px] !py-3.5 !text-sm"
          >
            {saving ? "Kaydediliyor..." : "Skor & Golcü Tahminini Kaydet"}
          </motion.button>
        )}
      </form>

      <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)] min-w-0">
        <span className="k-koz text-[10px] block">TAHMİN GEÇMİŞİ</span>
        <h3 className="k-posta text-lg text-[var(--text-primary)]">
          Tahminlerim &amp; Ödül Aktarımı
        </h3>

        {welcomeUnclaimed ? (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
            <div className="min-w-0 flex-1">
              <div className="font-extrabold text-[var(--text-primary)]">
                🎁 Hoş Geldin Hediyen: 20 Puan
              </div>
              <div className="text-[var(--text-secondary)] mt-0.5">
                Ailemizdesin! Tek seferlik hoş geldin puanlarını oyuncu kartına
                aktar; kartını geliştirmek için kullan.
              </div>
            </div>
            <button
              type="button"
              disabled={welcomeClaiming}
              onClick={() => void handleClaimWelcome()}
              className="k-buton k-buton--lacivert !py-2 !px-3.5 min-h-[36px] rounded-xl font-extrabold text-xs shrink-0 disabled:opacity-50"
            >
              {welcomeClaiming ? "Aktarılıyor..." : "+20 Puanı Al"}
            </button>
          </div>
        ) : null}
        {yukleniyor ? (
          <div className="space-y-2" aria-hidden="true">
            <Iskelet className="h-[70px]" radius={16} />
            <Iskelet className="h-[70px]" radius={16} />
          </div>
        ) : predictions.filter(
          (p) =>
            !isPlayerAuthenticated ||
            effectivePlayerId === "guest" ||
            p.player_id === effectivePlayerId
        ).length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3.5 text-xs text-[var(--text-secondary)]">
            Henüz kayıtlı tahmin bulunmuyor. Bu haftanın maçını yukarıdan
            seçip skor ve golcü tahminini yap.
          </div>
        ) : (
          <div className="space-y-2">
            {predictions
              .filter(
                (p) =>
                  !isPlayerAuthenticated ||
                  effectivePlayerId === "guest" ||
                  p.player_id === effectivePlayerId
              )
              .slice(0, 8)
              .map((pred) => {
                const resolved = resolvePredictionPoints(pred);
                const canClaim =
                  resolved.isDeclared &&
                  resolved.points > 0 &&
                  !pred.reward_claimed;

                return (
                  <div
                    key={pred.id}
                    className="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-extrabold text-[var(--text-primary)] break-words">
                        {pred.match_title} ({pred.home_score} - {pred.away_score})
                      </div>
                      <div className="text-[var(--text-secondary)] mt-0.5 break-words">
                        {pred.age_group}
                        {pred.first_scorer_name
                          ? ` • Golcü: ${pred.first_scorer_name} (${Math.round(
                              Number(pred.scorer_multiplier ?? 1)
                            )}x)`
                          : ""}
                        {` • ${resolved.detailLabel}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!canClaim || claimingId === pred.id}
                      onClick={() => void handleClaimReward(pred)}
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl font-extrabold text-xs transition shrink-0 ${
                        pred.reward_claimed
                          ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 cursor-default"
                          : canClaim
                          ? "k-buton k-buton--lacivert !py-2 !px-3.5"
                          : "bg-[var(--bg-canvas)] text-[var(--text-muted)] border border-[var(--border-subtle)] cursor-not-allowed"
                      }`}
                    >
                      {pred.reward_claimed
                        ? "Kartına Aktarıldı ✓"
                        : claimingId === pred.id
                        ? "Aktarılıyor..."
                        : !resolved.isDeclared
                        ? "Sonuç Bekleniyor"
                        : resolved.points > 0
                        ? `+${resolved.points}p Karta Aktar`
                        : "0 Puan"}
                    </button>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </section>
  );
}