"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { SquadShareBar } from "@/components/kadro/SquadShareBar";
import { Vitrin } from "@/components/ikbal/Motion";
import { EASE, SPRING } from "@/lib/motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubTables } from "@/lib/realtime-club";
import {
  checkPlayerEligibility,
  FORMATIONS,
  getCategoryQuotaLimit,
  getForeignPlayerLimit,
  MAX_SQUAD_PLAYERS,
  MIN_SQUAD_PLAYERS,
  SQUAD_CATEGORIES,
  SquadPlayer,
  TACTIC_PLANS,
  validateSquadRoster,
} from "@/lib/squad-rules";

const supabase = createClient();

interface PlacedSlot {
  slotKey: string;
  role: string;
  player: SquadPlayer | null;
}

type MainLine = "Kaleci" | "Defans" | "Orta Saha" | "Forvet";

function normalizeLine(raw?: string | null): MainLine {
  const v = (raw || "").toLocaleLowerCase("tr-TR");
  if (v.includes("kaleci") || v === "kl") return "Kaleci";
  if (
    v.includes("defans") ||
    v.includes("stoper") ||
    v.includes("bek") ||
    v === "stp" ||
    v === "slb" ||
    v === "sğb"
  ) {
    return "Defans";
  }
  if (
    v.includes("forvet") ||
    v.includes("santrafor") ||
    v.includes("açık") ||
    v === "fv"
  ) {
    return "Forvet";
  }
  return "Orta Saha";
}

export default function SquadBuilderPage() {
  const [selectedCategory, setSelectedCategory] = useState<string>(
    SQUAD_CATEGORIES[0]?.key || "Çorum Süper Amatör Ligi-U13"
  );
  const [formationKey, setFormationKey] = useState<string>("4-3-3");
  const [tacticPlan, setTacticPlan] = useState<string>(TACTIC_PLANS[0]);
  const [isGelisimLigi, setIsGelisimLigi] = useState<boolean>(false);
  const azaltilmis = useReducedMotion();

  const [isPlayerLoggedIn, setIsPlayerLoggedIn] = useState<boolean>(false);
  const [clubPlayers, setClubPlayers] = useState<SquadPlayer[]>([]);
  const [customProfiles, setCustomProfiles] = useState<SquadPlayer[]>([
    {
      id: "custom-1",
      player_code: null,
      full_name: "Oyuncu 1",
      age_group: "Genel",
      birth_date: "2012-01-01",
      position: "Forvet",
      jersey_number: 9,
      photo_url: null,
    },
    {
      id: "custom-2",
      player_code: null,
      full_name: "Oyuncu 2",
      age_group: "Genel",
      birth_date: "2012-01-01",
      position: "Orta Saha",
      jersey_number: 8,
      photo_url: null,
    },
  ]);

  const [newProfileName, setNewProfileName] = useState<string>("");
  const [newProfilePosition, setNewProfilePosition] =
    useState<string>("Orta Saha");
  const [newProfileNumber, setNewProfileNumber] = useState<string>("");

  const [poolSearch, setPoolSearch] = useState<string>("");
  const [onlyEligiblePlayers, setOnlyEligiblePlayers] =
    useState<boolean>(false);

  const [slots, setSlots] = useState<PlacedSlot[]>([]);
  const [benchPlayers, setBenchPlayers] = useState<SquadPlayer[]>([]);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [draggedPlayer, setDraggedPlayer] = useState<SquadPlayer | null>(null);
  const [hoverSlotKey, setHoverSlotKey] = useState<string | null>(null);
  const [hoverBench, setHoverBench] = useState<boolean>(false);
  const [warningMsg, setWarningMsg] = useState<string>("");

  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const counterBoxRef = useRef<HTMLDivElement | null>(null);
  const rawMouseX = useMotionValue(150);
  const rawMouseY = useMotionValue(55);
  const smoothX = useSpring(rawMouseX, { stiffness: 190, damping: 24 });
  const smoothY = useSpring(rawMouseY, { stiffness: 190, damping: 24 });
  const [counterHovered, setCounterHovered] = useState<boolean>(false);

  const paintSpillBackground = useMotionTemplate`
    radial-gradient(240px circle at ${smoothX}px ${smoothY}px, rgba(220, 38, 38, 0.52), rgba(245, 158, 11, 0.22) 42%, rgba(11, 34, 57, 0) 76%)
  `;
  const paintRimBackground = useMotionTemplate`
    radial-gradient(150px circle at ${smoothX}px ${smoothY}px, rgba(251, 191, 36, 0.45), rgba(220, 38, 38, 0.25) 55%, transparent 80%)
  `;

  const handleCounterPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (azaltilmis || !counterBoxRef.current) return;
      const rect = counterBoxRef.current.getBoundingClientRect();
      rawMouseX.set(e.clientX - rect.left);
      rawMouseY.set(e.clientY - rect.top);
    },
    [azaltilmis, rawMouseX, rawMouseY]
  );

  const startPlayerDrag = useCallback(
    (e: React.DragEvent<HTMLElement>, player: SquadPlayer) => {
      setDraggedPlayer(player);
      try {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", player.id);
        if (dragGhostRef.current && typeof e.dataTransfer.setDragImage === "function") {
          const rect = dragGhostRef.current.getBoundingClientRect();
          e.dataTransfer.setDragImage(
            dragGhostRef.current,
            Math.round(rect.width / 2),
            Math.round(rect.height / 2)
          );
        }
      } catch {
        // Tarayici surukleme verisi kisitlarinda sessizce devam et
      }
    },
    []
  );

  const finishPlayerDrag = useCallback(() => {
    setDraggedPlayer(null);
    setHoverSlotKey(null);
    setHoverBench(false);
  }, []);

  const syncLoginAndPlayers = useCallback(async () => {
    const loggedId =
      typeof window !== "undefined"
        ? localStorage.getItem("ikbal_logged_player_id")
        : null;
    const hasLogin = Boolean(loggedId && loggedId.trim());
    setIsPlayerLoggedIn(hasLogin);

    if (!hasLogin) {
      setClubPlayers([]);
      return;
    }

    let { data, error } = await supabase
      .from("players")
      .select(
        "id, player_code, full_name, age_group, birth_date, position, jersey_number, photo_url, own_category_matches_count, nationality_status"
      )
      .order("full_name", { ascending: true });

    if (error) {
      const fallback = await supabase
        .from("players")
        .select(
          "id, player_code, full_name, age_group, birth_date, position, jersey_number, photo_url"
        )
        .order("full_name", { ascending: true });

      if (fallback.error) {
        setWarningMsg(`Sporcular yüklenemedi: ${fallback.error.message}`);
        setClubPlayers([]);
        return;
      }

      const mappedFallback: SquadPlayer[] = ((fallback.data as Array<Record<string, unknown>> | null) || []).map(
        (row) => ({
          ...(row as unknown as SquadPlayer),
          own_category_matches_count: null,
          nationality_status: null,
        })
      );
      setClubPlayers(mappedFallback);
      return;
    }

    setClubPlayers((data as SquadPlayer[] | null) || []);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void syncLoginAndPlayers();
    }, 0);

    const handleAuthChanged = () => {
      void syncLoginAndPlayers();
    };
    window.addEventListener("ikbal-auth-changed", handleAuthChanged);

    // Bu sayfanın tek canlı verisi kadro (players). Eski
    // subscribeClubLiveUpdates 5 tabloya aboneydi; club_messages/prayer/…
    // değişiklikleri boşuna players listelerini yeniden çekiyordu.
    const unsubscribe = subscribeClubTables({
      supabase,
      tables: ["players"],
      channelName: "web-squad-builder-live",
      onEvents: () => {
        void syncLoginAndPlayers();
      },
      onReload: () => {
        void syncLoginAndPlayers();
      },
    });

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("ikbal-auth-changed", handleAuthChanged);
      unsubscribe();
    };
  }, [syncLoginAndPlayers]);

  useEffect(() => {
    const def = FORMATIONS[formationKey] || FORMATIONS["4-3-3"];
    const nextSlots: PlacedSlot[] = [];
    def.rows.forEach((row, rIdx) => {
      for (let i = 0; i < row.count; i++) {
        nextSlots.push({
          slotKey: `${formationKey}-${rIdx}-${i}`,
          role: row.role,
          player: null,
        });
      }
    });
    const timer = window.setTimeout(() => {
      setSlots(nextSlots);
      setSelectedSlotKey(null);
      setWarningMsg("");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [formationKey]);

  const availablePool = useMemo(() => {
    const base = isPlayerLoggedIn ? clubPlayers : customProfiles;
    const q = poolSearch.trim().toLocaleLowerCase("tr-TR");
    return base.filter((p) => {
      if (isPlayerLoggedIn && onlyEligiblePlayers) {
        if (!checkPlayerEligibility(p, selectedCategory).eligible) {
          return false;
        }
      }
      if (!q) return true;
      return (
        p.full_name.toLocaleLowerCase("tr-TR").includes(q) ||
        (p.position || "").toLocaleLowerCase("tr-TR").includes(q) ||
        String(p.jersey_number || "").includes(q)
      );
    });
  }, [
    isPlayerLoggedIn,
    clubPlayers,
    customProfiles,
    poolSearch,
    onlyEligiblePlayers,
    selectedCategory,
  ]);

  const startingCount = useMemo(
    () => slots.filter((s) => Boolean(s.player)).length,
    [slots]
  );

  const totalAssignedCount = startingCount + benchPlayers.length;

  const currentRosterPlayers = useMemo<SquadPlayer[]>(
    () => [
      ...slots.map((s) => s.player).filter((p): p is SquadPlayer => Boolean(p)),
      ...benchPlayers,
    ],
    [slots, benchPlayers]
  );

  const rosterValidation = useMemo(
    () =>
      validateSquadRoster(currentRosterPlayers, selectedCategory, {
        isGelisimLigi,
      }),
    [currentRosterPlayers, selectedCategory, isGelisimLigi]
  );

  const quotaLimit = useMemo(
    () => getCategoryQuotaLimit(selectedCategory),
    [selectedCategory]
  );

  const foreignLimit = useMemo(
    () => getForeignPlayerLimit(selectedCategory, { isGelisimLigi }),
    [selectedCategory, isGelisimLigi]
  );

  const currentQuotaUsed = useMemo(
    () =>
      currentRosterPlayers.filter(
        (p) => checkPlayerEligibility(p, selectedCategory).isQuota
      ).length,
    [currentRosterPlayers, selectedCategory]
  );

  const currentForeignUsed = useMemo(
    () =>
      currentRosterPlayers.filter(
        (p) => p.nationality_status === "yabanci_izinli"
      ).length,
    [currentRosterPlayers]
  );

  function validatePlayerAddition(
    candidate: SquadPlayer,
    ignoreExistingPosition = false
  ): boolean {
    const alreadyInSlots = slots.some((s) => s.player?.id === candidate.id);
    const alreadyInBench = benchPlayers.some((b) => b.id === candidate.id);

    if (!ignoreExistingPosition && (alreadyInSlots || alreadyInBench)) {
      setWarningMsg(`${candidate.full_name} zaten kadroda yer alıyor.`);
      return false;
    }

    if (
      !alreadyInSlots &&
      !alreadyInBench &&
      totalAssignedCount >= MAX_SQUAD_PLAYERS
    ) {
      setWarningMsg(`Kadro en fazla ${MAX_SQUAD_PLAYERS} oyuncu içerebilir.`);
      return false;
    }

    if (isPlayerLoggedIn) {
      const eligibility = checkPlayerEligibility(candidate, selectedCategory);
      if (!eligibility.eligible) {
        setWarningMsg(
          eligibility.reason ||
            `${candidate.full_name} bu kategori için uygun değil.`
        );
        return false;
      }

      if (eligibility.isQuota && quotaLimit !== null) {
        const otherQuotaCount = currentRosterPlayers
          .filter((p) => p.id !== candidate.id)
          .filter((p) => checkPlayerEligibility(p, selectedCategory).isQuota)
          .length;

        if (otherQuotaCount >= quotaLimit) {
          setWarningMsg(
            `Bu kategori için kontenjan sınırı (${quotaLimit} oyuncu) doldu.`
          );
          return false;
        }
      }

      if (candidate.nationality_status === "yabanci_izinsiz") {
        setWarningMsg(
          `${candidate.full_name} için yabancı uyruk/oturma izni koşulu sağlanmıyor.`
        );
        return false;
      }

      if (
        candidate.nationality_status === "yabanci_izinli" &&
        foreignLimit !== null
      ) {
        const otherForeignCount = currentRosterPlayers
          .filter((p) => p.id !== candidate.id)
          .filter((p) => p.nationality_status === "yabanci_izinli").length;

        if (otherForeignCount >= foreignLimit) {
          setWarningMsg(
            `Bu kategori için yabancı uyruklu oyuncu sınırı (${foreignLimit}) doldu.`
          );
          return false;
        }
      }
    }

    return true;
  }

  function handleCreateCustomProfile(e: React.FormEvent) {
    e.preventDefault();
    setWarningMsg("");
    const cleanName = newProfileName.trim();
    if (!cleanName) {
      setWarningMsg("Lütfen boş profil için bir isim girin.");
      return;
    }
    const parsedNo = newProfileNumber.trim()
      ? parseInt(newProfileNumber.trim(), 10)
      : null;

    const created: SquadPlayer = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      player_code: null,
      full_name: cleanName,
      age_group: "Özel Profil",
      birth_date: "2012-01-01",
      position: newProfilePosition,
      jersey_number:
        parsedNo && !isNaN(parsedNo) && parsedNo >= 1 && parsedNo <= 99
          ? parsedNo
          : null,
      photo_url: null,
    };

    setCustomProfiles((prev) => [...prev, created]);
    setNewProfileName("");
    setNewProfileNumber("");
  }

  function handlePlaceInSpecificSlot(slotKey: string, candidate: SquadPlayer) {
    setWarningMsg("");
    if (!validatePlayerAddition(candidate, true)) return;

    setBenchPlayers((prev) => prev.filter((b) => b.id !== candidate.id));
    setSlots((prev) =>
      prev.map((slot) => {
        if (slot.slotKey === slotKey) return { ...slot, player: candidate };
        if (slot.player?.id === candidate.id) return { ...slot, player: null };
        return slot;
      })
    );
    setSelectedSlotKey(null);
  }

  function handleAssignToStarting(candidate: SquadPlayer) {
    setWarningMsg("");
    if (!validatePlayerAddition(candidate, true)) return;

    if (selectedSlotKey) {
      handlePlaceInSpecificSlot(selectedSlotKey, candidate);
      return;
    }

    const candLine = normalizeLine(candidate.position);
    const sameRoleEmpty = slots.find(
      (s) => !s.player && normalizeLine(s.role) === candLine
    );
    if (sameRoleEmpty) {
      handlePlaceInSpecificSlot(sameRoleEmpty.slotKey, candidate);
      return;
    }

    const anyEmpty = slots.find((s) => !s.player);
    if (anyEmpty) {
      handlePlaceInSpecificSlot(anyEmpty.slotKey, candidate);
      return;
    }

    setWarningMsg(
      "İlk 11 tamamen dolu; oyuncuyu yedek kulübesine ekleyebilirsiniz."
    );
  }

  function handleAssignToBench(candidate: SquadPlayer) {
    setWarningMsg("");
    const alreadyInBench = benchPlayers.some((b) => b.id === candidate.id);
    if (alreadyInBench) {
      setBenchPlayers((prev) => prev.filter((b) => b.id !== candidate.id));
      return;
    }

    if (!validatePlayerAddition(candidate, true)) return;

    setSlots((prev) =>
      prev.map((s) =>
        s.player?.id === candidate.id ? { ...s, player: null } : s
      )
    );
    setBenchPlayers((prev) => [...prev, candidate]);
  }

  function handleMoveSlotToBench(slotKey: string) {
    const target = slots.find((s) => s.slotKey === slotKey)?.player;
    if (!target) return;
    handleAssignToBench(target);
  }

  function handleRemoveFromSlot(slotKey: string) {
    setSlots((prev) =>
      prev.map((s) => (s.slotKey === slotKey ? { ...s, player: null } : s))
    );
  }

  function handleRemoveFromBench(playerId: string) {
    setBenchPlayers((prev) => prev.filter((p) => p.id !== playerId));
  }

  function handleAutoFillSquad() {
    setWarningMsg("");
    const usedIds = new Set<string>();
    let quotaUsed = 0;
    let foreignUsed = 0;

    const eligibleList = availablePool.filter((p) => {
      if (!isPlayerLoggedIn) return true;
      if (p.nationality_status === "yabanci_izinsiz") return false;
      return checkPlayerEligibility(p, selectedCategory).eligible;
    });

    const canPick = (p: SquadPlayer) => {
      if (usedIds.has(p.id)) return false;
      if (isPlayerLoggedIn) {
        if (quotaLimit !== null) {
          const isQ = checkPlayerEligibility(p, selectedCategory).isQuota;
          if (isQ && quotaUsed >= quotaLimit) return false;
        }
        if (
          foreignLimit !== null &&
          p.nationality_status === "yabanci_izinli" &&
          foreignUsed >= foreignLimit
        ) {
          return false;
        }
      }
      return true;
    };

    const markPicked = (p: SquadPlayer) => {
      usedIds.add(p.id);
      if (isPlayerLoggedIn) {
        if (checkPlayerEligibility(p, selectedCategory).isQuota) {
          quotaUsed += 1;
        }
        if (p.nationality_status === "yabanci_izinli") {
          foreignUsed += 1;
        }
      }
    };

    const filledSlots = slots.map((slot) => {
      const targetLine = normalizeLine(slot.role);
      const exactMatch = eligibleList.find(
        (p) => canPick(p) && normalizeLine(p.position) === targetLine
      );
      const fallback = eligibleList.find((p) => canPick(p));
      const chosen = exactMatch || fallback || null;
      if (chosen) markPicked(chosen);
      return { ...slot, player: chosen };
    });

    const nextBench: SquadPlayer[] = [];
    for (const p of eligibleList) {
      if (usedIds.size >= MAX_SQUAD_PLAYERS) break;
      if (canPick(p)) {
        nextBench.push(p);
        markPicked(p);
      }
    }

    setSlots(filledSlots);
    setBenchPlayers(nextBench);
    setSelectedSlotKey(null);
  }

  function handleClearSquad() {
    setSlots((prev) => prev.map((s) => ({ ...s, player: null })));
    setBenchPlayers([]);
    setSelectedSlotKey(null);
    setWarningMsg("");
  }

  const activeFormation = FORMATIONS[formationKey] || FORMATIONS["4-3-3"];

  const counterBadge = (
    <div
      ref={counterBoxRef}
      onPointerEnter={(e) => {
        setCounterHovered(true);
        handleCounterPointerMove(e);
      }}
      onPointerMove={handleCounterPointerMove}
      onPointerLeave={() => setCounterHovered(false)}
      className="relative overflow-hidden px-5 py-3.5 rounded-2xl bg-[#07182d]/90 min-w-[270px] border border-white/20 shadow-md select-none"
    >
      {!azaltilmis && (
        <>
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ background: paintSpillBackground }}
            animate={{ opacity: counterHovered ? 1 : 0.25 }}
            transition={{ duration: 0.35 }}
          />
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-px rounded-2xl"
            style={{ background: paintRimBackground }}
            animate={{ opacity: counterHovered ? 0.9 : 0 }}
            transition={{ duration: 0.3 }}
          />
        </>
      )}

      <div className="relative z-10 space-y-2.5">
        <div className="flex items-center justify-between text-[10px] uppercase text-amber-200 font-extrabold tracking-widest">
          <span>
            İLK 11: {startingCount}/{slots.length}
          </span>
          <span>YEDEK: {benchPlayers.length}</span>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="text-lg font-black text-white">
            {totalAssignedCount} / {MAX_SQUAD_PLAYERS}{" "}
            <span className="text-xs font-semibold text-slate-200">
              (Min: {MIN_SQUAD_PLAYERS})
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <motion.button
              whileHover={azaltilmis ? undefined : { scale: 1.04 }}
              whileTap={azaltilmis ? undefined : { scale: 0.94 }}
              transition={SPRING.keskin}
              type="button"
              onClick={handleAutoFillSquad}
              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black shadow-xs transition-colors cursor-pointer"
            >
              Oto Doldur
            </motion.button>

            {totalAssignedCount > 0 && (
              <motion.button
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                whileHover={azaltilmis ? undefined : { scale: 1.04 }}
                whileTap={azaltilmis ? undefined : { scale: 0.94 }}
                transition={SPRING.keskin}
                type="button"
                onClick={handleClearSquad}
                className="px-3 py-1.5 rounded-xl bg-[var(--brand-red)] hover:opacity-90 text-white text-xs font-black shadow-xs transition-opacity cursor-pointer"
              >
                Temizle
              </motion.button>
            )}
          </div>
        </div>

        <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-amber-400 via-amber-300 to-[var(--brand-red)] transition-all duration-300"
            style={{
              width: `${Math.min(
                100,
                Math.round((totalAssignedCount / MAX_SQUAD_PLAYERS) * 100)
              )}%`,
            }}
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors tabular-nums space-y-6">
      <div
        ref={dragGhostRef}
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] z-[9999] w-48 rounded-2xl bg-[var(--brand-navy)] text-white border-2 border-amber-300 px-3.5 py-2.5 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider text-amber-200">
          <span>{draggedPlayer?.position || "Oyuncu"}</span>
          {draggedPlayer?.jersey_number ? (
            <span className="px-1.5 py-0.5 rounded bg-[var(--brand-red)] text-white text-[10px]">
              #{draggedPlayer.jersey_number}
            </span>
          ) : null}
        </div>
        <div className="mt-1 text-xs font-black text-white truncate">
          {draggedPlayer?.full_name || "Oyuncu"}
        </div>
        <div className="mt-0.5 text-[10px] font-semibold text-slate-200 truncate">
          Çorum İkbal Spor
        </div>
      </div>

      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü • Taktik & Kadro Planlama"
        baslik="Kadro Kur & Taktik Tahtası"
        aciklama="Kategori ve diziliş seçin, oyuncuları sahaya veya yedek kulübesine yerleştirip kadroyu paylaşın."
        sagIcerik={counterBadge}
      />

      <div className="max-w-7xl w-full mx-auto space-y-6">
        <Vitrin>
          <div className="k-artik p-4 sm:p-5 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="k-koz text-[10px] block mb-1.5">
                  Kategori / Statü
                </label>
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="k-alan font-bold text-xs sm:text-sm"
                >
                  {SQUAD_CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="k-koz text-[10px] block mb-1.5">
                  Diziliş (Formasyon)
                </label>
                <select
                  value={formationKey}
                  onChange={(e) => setFormationKey(e.target.value)}
                  className="k-alan font-bold text-xs sm:text-sm"
                >
                  {Object.entries(FORMATIONS).map(([key, val]) => (
                    <option key={key} value={key}>
                      {val.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="k-koz text-[10px] block mb-1.5">
                  Oyun Planı
                </label>
                <select
                  value={tacticPlan}
                  onChange={(e) => setTacticPlan(e.target.value)}
                  className="k-alan font-bold text-xs sm:text-sm"
                >
                  {TACTIC_PLANS.map((tp) => (
                    <option key={tp} value={tp}>
                      {tp}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
              <label className="inline-flex items-center gap-2 font-semibold text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isGelisimLigi}
                  onChange={(e) => setIsGelisimLigi(e.target.checked)}
                  className="rounded border-[var(--border-strong)]"
                />
                <span>Gelişim Ligi Statüsü (U14–U17 Yabancı Kuralı)</span>
              </label>

              <div className="flex flex-wrap items-center gap-2 font-bold text-[var(--text-secondary)]">
                {quotaLimit !== null && (
                  <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                    Kontenjan: {currentQuotaUsed}/{quotaLimit}
                  </span>
                )}
                {foreignLimit !== null && (
                  <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                    Yabancı: {currentForeignUsed}/{foreignLimit}
                  </span>
                )}
              </div>
            </div>
          </div>
        </Vitrin>

        <SquadShareBar
          categoryLabel={
            SQUAD_CATEGORIES.find((c) => c.key === selectedCategory)?.label ||
            selectedCategory
          }
          formationLabel={activeFormation.label}
          formationRows={activeFormation.rows}
          tacticPlan={tacticPlan}
          slots={slots}
          benchPlayers={benchPlayers}
        />

        <AnimatePresence>
          {warningMsg && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: EASE.yumusak }}
              className="p-3.5 rounded-2xl bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] text-xs font-extrabold border border-amber-400/50"
            >
              {warningMsg}
            </motion.div>
          )}
        </AnimatePresence>

        {!rosterValidation.valid && rosterValidation.errors.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-rose-500/10 text-rose-700 text-xs font-bold border border-rose-400/40 space-y-1">
            {rosterValidation.errors.map((err, i) => (
              <div key={i}>• {err}</div>
            ))}
          </div>
        )}

        {rosterValidation.warnings.length > 0 && (
          <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-800 text-xs font-semibold border border-amber-400/35">
            {rosterValidation.warnings.join(" • ")}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-5">
            <section className="relative rounded-3xl bg-gradient-to-b from-emerald-700 via-emerald-800 to-emerald-950 text-white p-5 sm:p-6 border-2 border-emerald-400/50 shadow-lg space-y-5 overflow-hidden">
              <div className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 border-t border-white/20" />
              <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-28 h-28 rounded-full border border-white/20" />

              <div className="relative z-10 flex items-center justify-between text-xs font-extrabold">
                <span className="px-3 py-1 rounded-full bg-black/25 backdrop-blur-xs">
                  Diziliş: {activeFormation.label}
                </span>
                <span className="px-3 py-1 rounded-full bg-black/25 backdrop-blur-xs">
                  {tacticPlan}
                </span>
              </div>

              <div className="relative z-10 space-y-4 py-3">
                {activeFormation.rows.map((row, rIdx) => {
                  const rowSlots = slots.filter((s) =>
                    s.slotKey.startsWith(`${formationKey}-${rIdx}-`)
                  );
                  return (
                    <div
                      key={`${formationKey}-${rIdx}`}
                      className="flex flex-wrap items-center justify-center gap-3"
                    >
                      {rowSlots.map((slot) => {
                        const isPicked = selectedSlotKey === slot.slotKey;
                        const isHovered = hoverSlotKey === slot.slotKey;
                        const isRoleMatch = draggedPlayer
                          ? normalizeLine(draggedPlayer.position) ===
                            normalizeLine(slot.role)
                          : false;

                        let slotColorClass =
                          "bg-black/25 text-emerald-100 border-dashed border-white/40 hover:bg-black/35";

                        if (draggedPlayer) {
                          if (isRoleMatch) {
                            slotColorClass = isHovered
                              ? "bg-emerald-500/75 text-white border-emerald-200 ring-2 ring-emerald-300 shadow-lg"
                              : "bg-emerald-500/45 text-white border-emerald-300 shadow-md";
                          } else {
                            slotColorClass = isHovered
                              ? "bg-amber-500/75 text-slate-950 border-amber-200 ring-2 ring-amber-300 shadow-lg"
                              : "bg-amber-500/40 text-amber-100 border-amber-300 shadow-md";
                          }
                        } else if (isPicked) {
                          slotColorClass =
                            "bg-amber-400 text-slate-950 border-white shadow-lg";
                        } else if (slot.player) {
                          slotColorClass =
                            "bg-[var(--brand-navy)]/95 text-white border-white/45 shadow-md";
                        }

                        return (
                          <motion.div
                            whileHover={
                              azaltilmis ? undefined : { y: -3, scale: 1.03 }
                            }
                            whileTap={azaltilmis ? undefined : { scale: 0.96 }}
                            animate={
                              azaltilmis
                                ? undefined
                                : { scale: isHovered ? 1.07 : 1 }
                            }
                            transition={SPRING.keskin}
                            key={slot.slotKey}
                            draggable={Boolean(slot.player)}
                            onDragStart={(e) => {
                              if (slot.player) {
                                startPlayerDrag(
                                  e as unknown as React.DragEvent<HTMLElement>,
                                  slot.player
                                );
                              }
                            }}
                            onDragEnd={finishPlayerDrag}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (hoverSlotKey !== slot.slotKey) {
                                setHoverSlotKey(slot.slotKey);
                              }
                            }}
                            onDragLeave={() => {
                              if (hoverSlotKey === slot.slotKey) {
                                setHoverSlotKey(null);
                              }
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (draggedPlayer) {
                                handlePlaceInSpecificSlot(
                                  slot.slotKey,
                                  draggedPlayer
                                );
                              }
                              finishPlayerDrag();
                            }}
                            onClick={() =>
                              setSelectedSlotKey((prev) =>
                                prev === slot.slotKey ? null : slot.slotKey
                              )
                            }
                            className={`min-w-[118px] rounded-2xl px-3.5 py-2.5 text-center border cursor-pointer transition-colors ${slotColorClass}`}
                          >
                            <div className="flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-wider opacity-90">
                              <span>{slot.role}</span>
                              {slot.player?.jersey_number && (
                                <span className="px-1.5 py-0.2 rounded bg-[var(--brand-red)] text-white text-[9px]">
                                  #{slot.player.jersey_number}
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-extrabold truncate mt-0.5">
                              {slot.player ? slot.player.full_name : "Boş Slot"}
                            </div>
                            {slot.player && (
                              <div className="mt-2 pt-1.5 border-t border-white/15 flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleMoveSlotToBench(slot.slotKey);
                                  }}
                                  className="px-2 py-0.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/35 active:scale-95 text-amber-200 border border-amber-300/35 text-[10px] font-black tracking-wide transition-all cursor-pointer"
                                >
                                  Yedek
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveFromSlot(slot.slotKey);
                                  }}
                                  className="px-2 py-0.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 active:scale-95 text-rose-200 border border-rose-400/35 text-[10px] font-black tracking-wide transition-all cursor-pointer"
                                >
                                  Sil
                                </button>
                              </div>
                            )}
                          </motion.div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </section>

            <section
              onDragOver={(e) => {
                e.preventDefault();
                if (!hoverBench) setHoverBench(true);
              }}
              onDragLeave={() => setHoverBench(false)}
              onDrop={(e) => {
                e.preventDefault();
                if (draggedPlayer) {
                  handleAssignToBench(draggedPlayer);
                }
                finishPlayerDrag();
              }}
              className={`k-artik p-4 sm:p-5 space-y-3 border-l-4 border-l-amber-400 transition-colors ${
                hoverBench ? "ring-2 ring-amber-400 bg-amber-50/40" : ""
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <span className="k-koz text-[10px] text-amber-600 block">
                    Maç Kadrosu Yedekleri
                  </span>
                  <h3 className="text-base font-black text-[var(--text-primary)]">
                    Yedek Kulübesi ({benchPlayers.length})
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Sürükleyebilir veya &ldquo;İlk 11&apos;e Al&rdquo; diyebilirsiniz
                </span>
              </div>

              {benchPlayers.length === 0 ? (
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-subtle)] px-4 py-3.5 text-xs text-[var(--text-secondary)]">
                  Yedek kulübesi boş. Oyuncuları buraya sürükleyebilir veya
                  sağdaki listeden &ldquo;+ Yedek&rdquo; ile ekleyebilirsiniz.
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {benchPlayers.map((bp) => (
                    <div
                      key={bp.id}
                      draggable
                      onDragStart={(e) => startPlayerDrag(e, bp)}
                      onDragEnd={finishPlayerDrag}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-xs font-bold cursor-grab active:cursor-grabbing"
                    >
                      {bp.jersey_number && (
                        <span className="font-black text-[var(--brand-navy)]">
                          #{bp.jersey_number}
                        </span>
                      )}
                      <span>{bp.full_name}</span>
                      <button
                        type="button"
                        onClick={() => handleAssignToStarting(bp)}
                        className="text-[10px] font-black text-[var(--brand-red)] hover:underline cursor-pointer"
                      >
                        İlk 11&apos;e Al
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveFromBench(bp.id)}
                        className="text-slate-400 hover:text-rose-600 font-black cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside className="lg:col-span-5 k-artik p-5 sm:p-6 space-y-4">
            <div className="space-y-1">
              <span className="k-koz text-[10px] text-[var(--brand-red)] block">
                {isPlayerLoggedIn
                  ? "Sporcu Girişi Aktif"
                  : "Misafir Modu • Boş Profiller"}
              </span>
              <h2 className="k-posta text-xl text-[var(--text-primary)]">
                {isPlayerLoggedIn
                  ? "Kulüp Sporcularımız"
                  : "Özel / Boş Profil Oluştur & Yerleştir"}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {isPlayerLoggedIn
                  ? "Mevkiler Kaleci, Defans, Orta Saha ve Forvet olarak düzenlenir. Sürüklemede aynı mevki yeşil, farklı mevki kurumsal kehribar sarı yanar."
                  : "Sporcu girişi yapılmadığı için kayıtlı sporcular gizlidir. İsim vererek boş profiller oluşturup kadroya yerleştirebilirsiniz."}
              </p>
            </div>

            {!isPlayerLoggedIn && (
              <form
                onSubmit={handleCreateCustomProfile}
                className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-3.5 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="Oyuncu adı..."
                    className="sm:col-span-2 k-alan text-xs font-bold"
                  />
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={newProfileNumber}
                    onChange={(e) => setNewProfileNumber(e.target.value)}
                    placeholder="No"
                    className="k-alan text-xs font-bold"
                  />
                </div>
                <div className="flex gap-2">
                  <select
                    value={newProfilePosition}
                    onChange={(e) => setNewProfilePosition(e.target.value)}
                    className="flex-1 k-alan text-xs font-bold"
                  >
                    <option value="Kaleci">Kaleci</option>
                    <option value="Defans">Defans</option>
                    <option value="Orta Saha">Orta Saha</option>
                    <option value="Forvet">Forvet</option>
                  </select>
                  <motion.button
                    whileTap={{ scale: 0.97 }}
                    type="submit"
                    className="k-buton k-buton--lacivert shrink-0"
                  >
                    + Profil Ekle
                  </motion.button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              <input
                type="text"
                value={poolSearch}
                onChange={(e) => setPoolSearch(e.target.value)}
                placeholder="Havuzda oyuncu, mevki veya forma no ara..."
                className="k-alan text-xs font-semibold"
              />
              {isPlayerLoggedIn && (
                <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyEligiblePlayers}
                    onChange={(e) => setOnlyEligiblePlayers(e.target.checked)}
                    className="rounded border-[var(--border-strong)]"
                  />
                  <span>Yalnızca seçili kategoriye uygun oyuncuları göster</span>
                </label>
              )}
            </div>

            <div className="divide-y divide-[var(--border-subtle)] max-h-[420px] overflow-y-auto">
              {availablePool.map((item) => {
                const isStarter = slots.some((s) => s.player?.id === item.id);
                const isBench = benchPlayers.some((b) => b.id === item.id);
                const elig = isPlayerLoggedIn
                  ? checkPlayerEligibility(item, selectedCategory)
                  : { eligible: true, isQuota: false };

                return (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={(e) => startPlayerDrag(e, item)}
                    onDragEnd={finishPlayerDrag}
                    className="py-3 flex items-center justify-between gap-2 text-xs cursor-grab active:cursor-grabbing"
                  >
                    <div className="min-w-0">
                      <div className="font-extrabold text-[var(--text-primary)] truncate">
                        {item.full_name}
                        {item.jersey_number ? ` #${item.jersey_number}` : ""}
                        {elig.isQuota ? " • Kontenjan" : ""}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {item.position || "Oyuncu"}
                        {isPlayerLoggedIn && item.age_group
                          ? ` • ${item.age_group}`
                          : ""}
                        {isStarter
                          ? " • Sahada (İlk 11)"
                          : isBench
                            ? " • Yedek Kulübesi"
                            : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        onClick={() => handleAssignToStarting(item)}
                        className={`k-buton !py-1.5 !px-2.5 text-[11px] ${
                          isStarter
                            ? "!bg-rose-100 !text-rose-700"
                            : "k-buton--kirmizi"
                        }`}
                      >
                        {selectedSlotKey ? "Slota Koy" : "İlk 11"}
                      </motion.button>

                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        onClick={() => handleAssignToBench(item)}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black border cursor-pointer transition-colors ${
                          isBench
                            ? "bg-amber-400 text-slate-950 border-amber-400"
                            : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                        }`}
                      >
                        + Yedek
                      </motion.button>
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}