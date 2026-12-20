"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { isDateInCurrentWeek } from "@/lib/club-utils";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { Player, TaskAssignment } from "@/types/club";
import { PlayerPicker } from "@/components/admin/PlayerPicker";
import { EASE, SPRING } from "@/lib/motion";
import { uygunKategoriler, ligEtikettenKategori } from "@/lib/age-groups";
import { subscribeClubTables } from "@/lib/realtime-club";

/** Corumfit "maç" yazar; "mac"/"match"/boş (eski) yazımlar da maç sayılır. */
function macGoreviMi(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

const supabase = createClient();

/**
 * K1: Yetkili /api/* çağrıları için kimlik başlıkları (AttendanceReport deseni).
 * Antrenörler HttpOnly `ikbal_staff` çerezini tarayıcı otomatik gönderir;
 * Supabase Auth ile giriş yapan yönetici için access token Bearer eklenir.
 */
async function personelBasliklari(): Promise<Record<string, string>> {
  const basliklar: Record<string, string> = { "Content-Type": "application/json" };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) basliklar.Authorization = `Bearer ${token}`;
  return basliklar;
}

/**
 * K1: FAZ 2 — tarayıcıdan doğrudan Supabase yazmaları /api/admin/record tek
 * kapısına taşındı (kanonik desen: AttendanceReport.tsx). Okumalar (skor
 * hydrate, tahmin listeleri, oyuncu toplamları) anon kalır. `upsert` yalnız
 * match_results için geçerlidir ve onConflict="match_id" sunucuda SABİTTİR.
 */
async function adminYaz(params: {
  table: string;
  islem: "insert" | "update" | "delete" | "upsert";
  veri?: Record<string, unknown>;
  filtre?: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/admin/record", {
      method: "POST",
      headers: await personelBasliklari(),
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin." };
  }
}

interface GoalEntry {
  player_id: string;
  player_name: string;
  goals: number;
}

export interface MatchResultsTabProps {
  players: Player[];
  tasks: TaskAssignment[];
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void> | void;
}

function getPlayerMultiplier(p: Player, allPlayers: Player[]): 1 | 2 | 3 {
  const playerWithGoals = p as Player & { goals_scored?: number | null };
  const goals = Math.max(0, Number(playerWithGoals.goals_scored ?? 0));
  const maxGoals = Math.max(
    0,
    ...allPlayers.map((item) =>
      Math.max(
        0,
        Number(
          (item as Player & { goals_scored?: number | null }).goals_scored ?? 0
        )
      )
    )
  );
  if (goals <= 0) return 3;
  if (maxGoals > 0 && goals >= maxGoals) return 1;
  return 2;
}

export function MatchResultsTab({
  players,
  tasks,
  onFeedback,
  onLogActivity,
}: MatchResultsTabProps) {
  const azaltilmis = useReducedMotion();

  // SKOR GİRİŞİ YALNIZ KULÜBÜMÜZÜN MAÇLARI İÇİNDİR. Eski kontrol
  // task_type === "mac" arıyordu ama Corumfit "maç" yazdığı için hiç
  // eşleşmiyor, fallback tüm ligi (374 maç) listeye sızdırıyordu.
  const matchList = useMemo(
    () => tasks.filter((t) => macGoreviMi(t.task_type) && ikbalMacMi(t)),
    [tasks]
  );

  const [finalizedMatchIds, setFinalizedMatchIds] = useState<Set<string>>(
    () => new Set()
  );
  const [onlyCurrentWeek, setOnlyCurrentWeek] = useState<boolean>(true);
  const [onlyUnscoredMatches, setOnlyUnscoredMatches] = useState<boolean>(true);

  // (a) KENDİ KAYNAĞINDAN CANLI: skorlar artık match_results realtime
  // aboneliğiyle taze (subscribeClubTables: 180 ms burst, satır bazlı merge,
  // kopuş/bulkThreshold üstü yazımda tek tam tazeleme). Eski [tasks]
  // bağımlılığı kaldırıldı — tasks değişse de skor durumu kendi kanalından
  // gelir; keep-alive ile sekme gizliyken de canlı kalır.
  const skorlariYenile = useCallback(async () => {
    const { data } = await supabase
      .from("match_results")
      .select("match_id, is_finalized, home_goals, away_goals");
    if (!data) return;
    const doneSet = new Set<string>();
    for (const row of data as Array<{
      match_id?: string | null;
      is_finalized?: boolean | null;
      home_goals?: number | null;
      away_goals?: number | null;
    }>) {
      if (!row.match_id) continue;
      if (
        row.is_finalized ||
        (row.home_goals !== null &&
          row.home_goals !== undefined &&
          row.away_goals !== null &&
          row.away_goals !== undefined)
      ) {
        doneSet.add(row.match_id);
      }
    }
    setFinalizedMatchIds(doneSet);
  }, []);

  useEffect(() => {
    void skorlariYenile();
  }, [skorlariYenile]);

  useEffect(
    () =>
      subscribeClubTables({
        supabase,
        tables: ["match_results"],
        channelName: "admin-mac-sonucu-skor",
        onReload: () => void skorlariYenile(),
        onEvents: (events) => {
          setFinalizedMatchIds((prev) => {
            let next: Set<string> | null = null;
            for (const e of events) {
              const satir = e.eventType === "DELETE" ? e.old : e.new;
              const matchId =
                typeof satir.match_id === "string" ? satir.match_id : "";
              if (!matchId) continue;
              const bitti =
                e.eventType !== "DELETE" &&
                Boolean(
                  satir.is_finalized ||
                    (satir.home_goals != null && satir.away_goals != null)
                );
              if (bitti === prev.has(matchId)) continue;
              next = next ?? new Set(prev);
              if (bitti) next.add(matchId);
              else next.delete(matchId);
            }
            return next ?? prev;
          });
        },
      }),
    [skorlariYenile]
  );

  const weeklyMatchList = useMemo(() => {
    if (!onlyCurrentWeek) return matchList;
    return matchList.filter((m) => isDateInCurrentWeek(m.event_date));
  }, [matchList, onlyCurrentWeek]);

  const visibleMatches = useMemo(() => {
    const sorted = [...weeklyMatchList].sort((a, b) => {
      const aDone = finalizedMatchIds.has(a.id) ? 1 : 0;
      const bDone = finalizedMatchIds.has(b.id) ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return String(a.event_date || "").localeCompare(String(b.event_date || ""));
    });
    if (!onlyUnscoredMatches) return sorted;
    const unscored = sorted.filter((m) => !finalizedMatchIds.has(m.id));
    return unscored.length > 0 ? unscored : sorted;
  }, [weeklyMatchList, finalizedMatchIds, onlyUnscoredMatches]);

  const [selectedMatchId, setSelectedMatchId] = useState<string>(
    visibleMatches[0]?.id || matchList[0]?.id || ""
  );
  const [homeGoalsInput, setHomeGoalsInput] = useState<string>("0");
  const [awayGoalsInput, setAwayGoalsInput] = useState<string>("0");
  // Kadro dışı eklenen oyuncular artık ORTAK PlayerPicker ile seçiliyor
  // (eski: el yazımı extraSearchQuery + 6 satırlık arama listesi).
  const [extraSquadIds, setExtraSquadIds] = useState<string[]>([]);
  const [selectedScorerId, setSelectedScorerId] = useState<string>("");
  const [scorerGoalCountInput, setScorerGoalCountInput] = useState<string>("1");
  const [goalEvents, setGoalEvents] = useState<GoalEntry[]>([]);
  const [previousGoalEvents, setPreviousGoalEvents] = useState<GoalEntry[]>([]);
  const [alreadyRecorded, setAlreadyRecorded] = useState<boolean>(false);
  const [editConfirmed, setEditConfirmed] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);

  const [showExtraSearch, setShowExtraSearch] = useState(false);

  const activeMatch =
    visibleMatches.find((m) => m.id === selectedMatchId) ||
    visibleMatches[0] ||
    null;

  const homeGoals = Math.max(0, parseInt(homeGoalsInput || "0", 10) || 0);
  const awayGoals = Math.max(0, parseInt(awayGoalsInput || "0", 10) || 0);
  const scorerGoalCount = Math.max(
    1,
    parseInt(scorerGoalCountInput || "1", 10) || 1
  );

  const hydrateMatchResult = useCallback(async (matchId: string) => {
    if (!matchId) {
      setAlreadyRecorded(false);
      setEditConfirmed(false);
      return;
    }
    const { data } = await supabase
      .from("match_results")
      .select("home_goals, away_goals, goal_events, is_finalized")
      .eq("match_id", matchId)
      .maybeSingle();

    if (data && (data.is_finalized || Array.isArray(data.goal_events))) {
      const loadedGoals = Array.isArray(data.goal_events)
        ? (data.goal_events as GoalEntry[])
        : [];
      setHomeGoalsInput(String(Number(data.home_goals ?? 0)));
      setAwayGoalsInput(String(Number(data.away_goals ?? 0)));
      setGoalEvents(loadedGoals);
      setPreviousGoalEvents(loadedGoals);
      setAlreadyRecorded(true);
      setEditConfirmed(false);
    } else {
      setHomeGoalsInput("0");
      setAwayGoalsInput("0");
      setGoalEvents([]);
      setPreviousGoalEvents([]);
      setAlreadyRecorded(false);
      setEditConfirmed(true);
    }
  }, []);

  useEffect(() => {
    const targetId = activeMatch?.id || "";
    const timer = window.setTimeout(() => {
      void hydrateMatchResult(targetId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeMatch?.id, hydrateMatchResult]);

  const matchPlayers = useMemo(() => {
    if (!activeMatch) return players;

    const matchWithSquad = activeMatch as TaskAssignment & {
      squad_player_ids?: string[] | null;
    };

    const squadIds = Array.isArray(matchWithSquad.squad_player_ids)
      ? matchWithSquad.squad_player_ids
      : [];

    let baseList: Player[];
    if (squadIds.length > 0) {
      baseList = players.filter((p) => squadIds.includes(p.id));
    } else if (activeMatch.age_group && activeMatch.age_group !== "Tümü") {
      // TFF yaşı motoru: doğum yılından HANGİ kategoriye uygun olduğu hesaplanır
      // (etiket eşitliği yerine); 2011'li bir çocuk U19 maçının golcü havuzuna
      // düşmez. Doğum yılı yoksa eski etiket eşitliğine düşülür.
      const kategori = ligEtikettenKategori(activeMatch.age_group);
      const groupFiltered = players.filter((p) => {
        if (kategori) {
          const izinli = uygunKategoriler(p.birth_date);
          if (izinli.length > 0) return izinli.includes(kategori);
        }
        return p.age_group === activeMatch.age_group;
      });
      baseList = groupFiltered.length > 0 ? groupFiltered : players;
    } else {
      baseList = players;
    }

    const combinedIds = new Set<string>([
      ...baseList.map((p) => p.id),
      ...extraSquadIds,
      ...goalEvents.map((g) => g.player_id),
    ]);

    return players.filter((p) => combinedIds.has(p.id));
  }, [activeMatch, players, extraSquadIds, goalEvents]);

  const effectiveScorerId = useMemo(() => {
    if (matchPlayers.length === 0) return "";
    return matchPlayers.some((p) => p.id === selectedScorerId)
      ? selectedScorerId
      : matchPlayers[0].id;
  }, [matchPlayers, selectedScorerId]);

  function handleSelectMatch(matchId: string) {
    setSelectedMatchId(matchId);
    setExtraSquadIds([]);
    setShowExtraSearch(false);
  }

  /** PlayerPicker'ın kadro-dışı seçimi: sporcuyu kadroya ekler + golcü yapar. */
  function handlePickExtraPlayer(playerId: string) {
    if (!playerId) return;
    setExtraSquadIds((prev) =>
      prev.includes(playerId) ? prev : [...prev, playerId]
    );
    setSelectedScorerId(playerId);
    setShowExtraSearch(false);
  }

  function addScorerToList() {
    if (!effectiveScorerId || scorerGoalCount < 1) return;
    const foundPlayer = players.find((p) => p.id === effectiveScorerId);
    if (!foundPlayer) return;

    setGoalEvents((prev) => {
      const existingIdx = prev.findIndex((g) => g.player_id === foundPlayer.id);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = {
          ...copy[existingIdx],
          goals: copy[existingIdx].goals + scorerGoalCount,
        };
        return copy;
      }
      return [
        ...prev,
        {
          player_id: foundPlayer.id,
          player_name: foundPlayer.full_name,
          goals: scorerGoalCount,
        },
      ];
    });
    setScorerGoalCountInput("1");
  }

  function removeScorer(playerId: string) {
    setGoalEvents((prev) => prev.filter((g) => g.player_id !== playerId));
  }

  async function handleSaveResult(e: React.FormEvent) {
    e.preventDefault();
    if (!activeMatch) {
      onFeedback("Lütfen önce bir maç seçin.");
      return;
    }

    if (alreadyRecorded && !editConfirmed) {
      onFeedback(
        "Bu maç için zaten skor ve golcü kaydı bulunuyor! Düzenlemek için 'Kaydı Düzenle' butonuna basın."
      );
      return;
    }

    setSaving(true);
    try {
      const scorerIds = goalEvents.map((g) => g.player_id);
      const scorerNames = goalEvents.map((g) => g.player_name);
      const actualScorerText = scorerNames.join(", ");

      // K1: FAZ 2 yazma kapısı — upsert artık /api/admin/record'da. Eski
      // { onConflict: "match_id" } istemci argümanı kalktı; çakışma anahtarı
      // sunucuda sabit (UPSERT_ON_CONFLICT), gövdedeki match_id UUID olmalı.
      const skorYazim = await adminYaz({
        table: "match_results",
        islem: "upsert",
        veri: {
          match_id: activeMatch.id,
          home_goals: homeGoals,
          away_goals: awayGoals,
          scorer_player_ids: scorerIds,
          goal_events: goalEvents,
          is_finalized: true,
          updated_at: new Date().toISOString(),
        },
      });

      if (!skorYazim.ok) {
        onFeedback(
          `Maç sonucu kaydedilemedi: ${skorYazim.error || "bilinmeyen hata"}`
        );
        return;
      }

      const prevMap = new Map<string, number>();
      for (const pg of previousGoalEvents) {
        if (pg.player_id) {
          prevMap.set(
            pg.player_id,
            (prevMap.get(pg.player_id) || 0) + Number(pg.goals || 0)
          );
        }
      }
      const nextMap = new Map<string, number>();
      for (const ng of goalEvents) {
        if (ng.player_id) {
          nextMap.set(
            ng.player_id,
            (nextMap.get(ng.player_id) || 0) + Number(ng.goals || 0)
          );
        }
      }
      const allGoalPlayerIds = new Set<string>([
        ...prevMap.keys(),
        ...nextMap.keys(),
      ]);

      for (const pid of allGoalPlayerIds) {
        const deltaGoals = (nextMap.get(pid) || 0) - (prevMap.get(pid) || 0);
        if (deltaGoals === 0) continue;
        // K2: players ANA TABLO okuması players_halka view'ına taşındı — tek
        // tüketilen kolon goals_scored sayacı view'da var
        // (20261220180000:122), PII gerekmez. View definer semantiğiyle AYNI
        // tabloyu okur; delta hesabının tazelik davranışı birebir aynıdır.
        const { data: scorerRow } = await supabase
          .from("players_halka")
          .select("goals_scored")
          .eq("id", pid)
          .maybeSingle();
        if (scorerRow && "goals_scored" in scorerRow) {
          const prevGoals = Number(scorerRow.goals_scored ?? 0);
          // K1: yazma /api/admin/record'dan (goals_scored kolon beyaz
          // listesinde). Eski kodda bu güncellemenin hatası YOK sayılıyordu —
          // ana kayıt (skor) yazıldıktan sonra gol istatistiği akışı
          // kesmesin; burada da aynı şekilde ihmal ediliyor.
          await adminYaz({
            table: "players",
            islem: "update",
            veri: { goals_scored: Math.max(0, prevGoals + deltaGoals) },
            filtre: { id: pid },
          });
        }
      }

      const [byTitleRes, byIdRes] = await Promise.all([
        supabase
          .from("match_predictions")
          .select("*")
          .eq("match_title", activeMatch.title),
        supabase
          .from("match_predictions")
          .select("*")
          .eq("match_id", activeMatch.id),
      ]);

      const mergedPredsMap = new Map<string, Record<string, unknown>>();
      for (const row of [...(byTitleRes.data || []), ...(byIdRes.data || [])]) {
        if (row && typeof row.id === "string") {
          mergedPredsMap.set(row.id, row as Record<string, unknown>);
        }
      }
      const preds = Array.from(mergedPredsMap.values());
      const addedPointsByPlayer = new Map<string, number>();

      for (const pred of preds) {
        let earned = 0;
        const predHome = Number(
          pred.home_score ?? pred.predicted_home_goals ?? -1
        );
        const predAway = Number(
          pred.away_score ?? pred.predicted_away_goals ?? -1
        );

        if (predHome === Number(homeGoals)) earned += 1;
        if (predAway === Number(awayGoals)) earned += 1;

        const predScorerName = String(pred.first_scorer_name || "").trim();
        const matchedScorerPlayer = predScorerName
          ? players.find(
              (p) =>
                p.full_name.trim().toLocaleLowerCase("tr-TR") ===
                predScorerName.toLocaleLowerCase("tr-TR")
            )
          : null;

        const scorerHit = Boolean(
          (pred.predicted_scorer_id &&
            scorerIds.includes(String(pred.predicted_scorer_id))) ||
            (predScorerName &&
              scorerNames.some(
                (sn) =>
                  sn.trim().toLocaleLowerCase("tr-TR") ===
                  predScorerName.toLocaleLowerCase("tr-TR")
              ))
        );

        const mult: 1 | 2 | 3 =
          pred.scorer_multiplier === 1 ||
          pred.scorer_multiplier === 2 ||
          pred.scorer_multiplier === 3
            ? pred.scorer_multiplier
            : matchedScorerPlayer
            ? getPlayerMultiplier(matchedScorerPlayer, players)
            : 1;

        if (scorerHit) earned += mult;

        const prevAwarded = Number(
          pred.awarded_points ?? pred.points_earned ?? 0
        );
        const deltaPoints = Math.max(0, earned - prevAwarded);

        // K1: FAZ 2 yazma kapısı. Tahmin puan matematiği (earned/deltaPoints
        // hesabı) yukarıda AYNEN duruyor; yalnız UPDATE /api/admin/record'dan
        // geçiyor (match_predictions beyaz listesi update-only — beş kolon da
        // listede). Eski kodda hata yok sayılıyordu, burada da aynı.
        await adminYaz({
          table: "match_predictions",
          islem: "update",
          veri: {
            actual_home_score: homeGoals,
            actual_away_score: awayGoals,
            actual_scorer_name: actualScorerText || null,
            awarded_points: earned,
            points_earned: earned,
          },
          filtre: { id: pred.id },
        });

        const targetPlayerId = String(pred.player_id || "").trim();
        if (deltaPoints > 0 && targetPlayerId) {
          addedPointsByPlayer.set(
            targetPlayerId,
            (addedPointsByPlayer.get(targetPlayerId) || 0) + deltaPoints
          );
        }
      }

      let totalAwardedPlayers = 0;
      for (const [playerId, delta] of addedPointsByPlayer.entries()) {
        // K2: Eski okuma select("*") ile ana tablodan tüm satırı çekiyordu ama
        // döngü YALNIZ points ve skill_points sayaçlarını okuyor — ikisi de
        // players_halka'da var (20261220180000:117). Kolonlar artık açıkça
        // seçiliyor; PII hiç ağa çıkmaz. "kolon var mı" kontelleri geçerliliğini
        // korur: view bu iki kolonla tanımlıdır (migration'da kolon düşerse
        // view zaten oluşturulamaz), dolayısıyla view varsa anahtarlar payload'ta
        // her zaman vardır ve eski select("*")'ın sağlıklı-şema davranışıyla
        // birebir aynı dal yürür.
        const { data: freshPlayer } = await supabase
          .from("players_halka")
          .select("points, skill_points")
          .eq("id", playerId)
          .maybeSingle();

        if (!freshPlayer) continue;
        totalAwardedPlayers += 1;

        const updatePayload: Record<string, number> = {};
        if ("points" in freshPlayer) {
          updatePayload.points = Number(freshPlayer.points ?? 0) + delta;
        }
        if ("skill_points" in freshPlayer) {
          updatePayload.skill_points =
            Number(freshPlayer.skill_points ?? 20) + delta;
        }
        if (Object.keys(updatePayload).length === 0) {
          updatePayload.points = delta;
        }

        // K1: puan işleme yazması da /api/admin/record'da (points ve
        // skill_points kolon beyaz listesinde). Delta hesabı yukarıda
        // olduğu gibi kaldı; eski koddaki gibi hata yok sayılıyor.
        await adminYaz({
          table: "players",
          islem: "update",
          veri: updatePayload,
          filtre: { id: playerId },
        });
      }

      setPreviousGoalEvents(goalEvents);
      setAlreadyRecorded(true);
      setEditConfirmed(false);
      setFinalizedMatchIds((prev) => new Set([...prev, activeMatch.id]));

      await onLogActivity(
        alreadyRecorded ? "Maç Sonucu Düzenleme" : "Maç Sonucu & Golcüler",
        `${activeMatch.title}: ${homeGoals} - ${awayGoals} | Gol atanlar: ${
          goalEvents.map((g) => `${g.player_name} (${g.goals})`).join(", ") ||
          "Yok"
        } | Puan işlenen oyuncu: ${totalAwardedPlayers}`
      );

      onFeedback(
        `Maç skoru, gol atanlar ve tahmin puanları kaydedildi (${totalAwardedPlayers} oyuncuya puan aktarıldı).`
      );
    } finally {
      setSaving(false);
    }
  }

  const formLocked = alreadyRecorded && !editConfirmed;

  return (
    <form
      onSubmit={handleSaveResult}
      className="k-artik p-4 sm:p-6 space-y-4 tabular-nums min-w-0"
    >
      <div className="k-sahne text-white rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="k-koz text-[10px] text-[var(--brand-amber)] block">
            SKOR &amp; GOLCÜLER • HAFTALIK GÖRÜNÜM
          </span>
          <h2 className="k-posta text-lg sm:text-xl text-white truncate">
            Maç Skoru &amp; Golcüler
          </h2>
        </div>

        <div className="px-3.5 py-2 rounded-xl k-cam--marka flex items-center gap-2.5 shrink-0">
          <span className="text-xl sm:text-2xl font-black text-[var(--brand-amber)]">
            {homeGoals}
          </span>
          <span className="text-sm font-black text-white/60">:</span>
          <span className="text-xl sm:text-2xl font-black text-white">
            {awayGoals}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOnlyCurrentWeek((prev) => !prev)}
            className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
              onlyCurrentWeek
                ? "bg-[var(--brand-red)] text-white border-[var(--brand-red)]"
                : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-strong)]"
            }`}
          >
            {onlyCurrentWeek ? "Bu Haftanın Maçları (Pzt–Paz)" : "Tüm Haftalar"}
          </button>

          <button
            type="button"
            onClick={() => setOnlyUnscoredMatches((prev) => !prev)}
            className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
              onlyUnscoredMatches
                ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"
                : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-strong)]"
            }`}
          >
            {onlyUnscoredMatches
              ? "Skoru Girilmeyen Maçlar Gösteriliyor"
              : "Tüm Maçlar Gösteriliyor"}
          </button>
        </div>

        <span className="text-[11px] font-bold text-[var(--text-muted)]">
          {visibleMatches.length} maç listeleniyor
        </span>
      </div>

      {alreadyRecorded && (
        <div className="rounded-2xl border border-[var(--status-warning-text)]/40 bg-[var(--status-warning-bg)]/55 p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-[var(--text-primary)]">
            Bu maç için kayıt mevcut ({homeGoals} - {awayGoals}).
          </span>
          <button
            type="button"
            onClick={() => setEditConfirmed((prev) => !prev)}
            className="k-buton k-buton--lacivert min-h-[34px] !py-1 !px-3 !text-xs"
          >
            {editConfirmed ? "Kilitle" : "Kaydı Düzenle"}
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <select
          value={activeMatch?.id || ""}
          onChange={(e) => handleSelectMatch(e.target.value)}
          className="col-span-2 k-alan font-bold min-h-[42px] text-xs sm:text-sm"
        >
          {visibleMatches.length === 0 ? (
            <option value="">Bu hafta maç kaydı bulunmuyor</option>
          ) : (
            visibleMatches.map((m) => (
              <option key={m.id} value={m.id}>
                {finalizedMatchIds.has(m.id) ? "✓ " : "○ "}
                {m.age_group} — {m.title} ({m.event_date?.slice(0, 10)})
              </option>
            ))
          )}
        </select>

        <input
          type="text"
          inputMode="numeric"
          disabled={formLocked}
          value={homeGoalsInput}
          onFocus={(e) => {
            if (e.currentTarget.value === "0") {
              setHomeGoalsInput("");
            }
          }}
          onBlur={() => {
            setHomeGoalsInput(String(homeGoals));
          }}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "");
            setHomeGoalsInput(digits);
          }}
          aria-label="İkbal Spor Gol"
          className="k-alan font-black text-center text-base min-h-[42px] disabled:opacity-60"
        />

        <input
          type="text"
          inputMode="numeric"
          disabled={formLocked}
          value={awayGoalsInput}
          onFocus={(e) => {
            if (e.currentTarget.value === "0") {
              setAwayGoalsInput("");
            }
          }}
          onBlur={() => {
            setAwayGoalsInput(String(awayGoals));
          }}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "");
            setAwayGoalsInput(digits);
          }}
          aria-label="Rakip Gol"
          className="k-alan font-black text-center text-base min-h-[42px] disabled:opacity-60"
        />
      </div>

      <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2 items-start">
          {/* ORTAK PlayerPicker: eski kadro <select>'i yerine aranabilir seçim */}
          <PlayerPicker
            players={matchPlayers}
            value={effectiveScorerId}
            onChange={setSelectedScorerId}
            disabled={formLocked}
            placeholder="Golcü ara..."
            className="flex-1 min-w-0 w-full"
          />

          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              disabled={formLocked}
              value={scorerGoalCountInput}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "");
                setScorerGoalCountInput(digits);
              }}
              onBlur={() => {
                setScorerGoalCountInput(String(scorerGoalCount));
              }}
              className="w-20 k-alan font-black text-center min-h-[40px] disabled:opacity-60"
              aria-label="Gol sayısı"
            />
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              disabled={formLocked}
              onClick={addScorerToList}
              className="k-buton k-buton--lacivert flex-1 sm:flex-initial min-h-[40px] !px-4 !text-xs disabled:opacity-50"
            >
              + Golcü Ekle
            </motion.button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={formLocked}
            onClick={() => setShowExtraSearch((prev) => !prev)}
            className="k-buton k-buton--hayalet min-h-[34px] !py-1 !px-2.5 !text-[11px] disabled:opacity-50"
          >
            <span>
              {showExtraSearch ? "Aramayı Kapat" : "+ Listede Olmayan Oyuncu"}
            </span>
          </button>
          <span className="text-[11px] font-bold text-[var(--text-muted)]">
            {matchPlayers.length} kadro oyuncusu
          </span>
        </div>

        <AnimatePresence initial={false}>
          {showExtraSearch && (
            <motion.div
              initial={azaltilmis ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: EASE.yumusak }}
              className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2.5"
            >
              {/* ORTAK PlayerPicker: kadro dışı oyuncu araması (eski: özel
                  6 satırlık arama listesi + "Seç" butonları) */}
              <PlayerPicker
                players={players}
                value=""
                onChange={handlePickExtraPlayer}
                excludeIds={matchPlayers.map((p) => p.id)}
                placeholder="Oyuncu veya yaş grubu ara..."
                autoFocus
                disabled={formLocked}
                className="w-full"
              />
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {goalEvents.length > 0 && (
            <motion.div layout className="flex flex-wrap gap-1.5">
              {goalEvents.map((g) => (
                <motion.span
                  layout
                  initial={azaltilmis ? false : { opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={SPRING.keskin}
                  key={g.player_id}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs font-extrabold"
                >
                  <span>
                    {g.player_name} ({g.goals})
                  </span>
                  {!formLocked && (
                    <button
                      type="button"
                      onClick={() => removeScorer(g.player_id)}
                      className="text-[var(--brand-red)] font-black cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </motion.span>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <motion.button
        whileTap={{ scale: 0.98 }}
        type="submit"
        disabled={saving || formLocked || !activeMatch}
        className="k-buton k-buton--kirmizi w-full min-h-[44px] !py-3 !text-xs sm:!text-sm disabled:opacity-50"
      >
        {saving
          ? "Kaydediliyor..."
          : formLocked
          ? "Kayıt Mevcut — Düzenlemek İçin 'Kaydı Düzenle' Seçin"
          : alreadyRecorded
          ? "Düzenlemeyi Kaydet"
          : "Skor ve Golcüleri Kaydet"}
      </motion.button>
    </form>
  );
}

export default MatchResultsTab;