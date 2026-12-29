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
import { Iskelet, Vitrin } from "@/components/ikbal/Motion";
import { EASE, SPRING } from "@/lib/motion";
import { sbAsync } from "@/lib/supabase/lazy";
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

/* Mevki çizgilerinin ortak kimliği: sahadaki madalyon, havuz rozeti,
   satır etiketi aynı dört renk kodunu paylaşır (koyu ve açık tema). */
const LINE_META: Record<
  MainLine,
  { short: string; dot: string; saha: string; havuz: string }
> = {
  Kaleci: {
    short: "KL",
    dot: "bg-amber-300",
    saha: "bg-[var(--brand-amber)] text-slate-950 border-amber-200/70",
    havuz: "bg-[var(--brand-amber)] text-slate-950",
  },
  Defans: {
    short: "DF",
    dot: "bg-slate-100",
    /* Zemin her temada beyaz kalır → metin de tema-duyarlı DEĞİL; --brand-navy
       iki temada da #02274c (birebir aynı boya). --brand-ink KULLANILMADI:
       koyu temada açık maviye döner ve beyaz madalyonda okunmaz olur. */
    saha: "bg-white/95 text-[var(--brand-navy)] border-white",
    havuz: "bg-[var(--brand-navy-fill)] text-white",
  },
  "Orta Saha": {
    short: "OS",
    dot: "bg-emerald-300",
    saha: "bg-emerald-500/90 text-white border-emerald-200/60",
    havuz: "bg-emerald-600 text-white",
  },
  Forvet: {
    short: "FV",
    dot: "bg-rose-400",
    saha: "bg-[var(--brand-red)] text-white border-rose-300/60",
    havuz: "bg-[var(--brand-red)] text-white",
  },
};

/* Tek çizgi dili: 2.2 stroke, yuvarlak uç — tüm minik ikonlar bundan türer. */
function IkonKulubeye({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M12 4v9" />
      <path d="m7.5 9 4.5 5 4.5-5" />
      <path d="M5 19.5h14" />
    </svg>
  );
}

function IkonYukari({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M12 19.5V5" />
      <path d="m6 11 6-6 6 6" />
    </svg>
  );
}

function IkonKapat({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </svg>
  );
}

function IkonArama({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  );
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
  const [havuzYukleniyor, setHavuzYukleniyor] = useState<boolean>(false);
  const [clubPlayers, setClubPlayers] = useState<SquadPlayer[]>([]);
  // Misafir modu boş profilleri: SquadPlayer artık birth_date değil
  // dogum_yili taşır (K2); 2012, eski "2012-01-01" yer tutucusunun yıl
  // karşılığıdır — bu profiller misafir modunda kaldığı için uygunluk
  // kontrolüne hiç girmez, değer yalnız semboliktir.
  const [customProfiles, setCustomProfiles] = useState<SquadPlayer[]>([
    {
      id: "custom-1",
      player_code: null,
      full_name: "Oyuncu 1",
      age_group: "Genel",
      dogum_yili: 2012,
      position: "Forvet",
      jersey_number: 9,
      photo_url: null,
    },
    {
      id: "custom-2",
      player_code: null,
      full_name: "Oyuncu 2",
      age_group: "Genel",
      dogum_yili: 2012,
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

    // supabase-js yalnız gerçek ihtiyaçta (sporcu girişi var) indirilir.
    const supabase = await sbAsync();
    setHavuzYukleniyor(true);
    try {
      // K2 okuma göçü: players_halka PII'siz view'ı; kolonlar AÇIK yazılır.
      // birth_date view'da YOK — yerine türetilmiş dogum_yili (TFF yaşı artık
      // yıl üzerinden: squad-rules.ts + docs/K2-OKUMA-GOÇU.md §b-1).
      // own_category_matches_count / nationality_status view'da BİLEREK yok
      // (§b-4); eski 42703 yedek dalı bu yüzden kaldırıldı — iki kolon null
      // map'lenir (yedek dalın davrandığı hâl ile aynı: kontenjan-yabancı
      // kuralları kamu okumasında askıda, kolonlar view'a eklenirse döner).
      const { data, error } = await supabase
        .from("players_halka")
        .select(
          "id, player_code, full_name, age_group, dogum_yili, position, jersey_number, photo_url"
        )
        .order("full_name", { ascending: true });

      if (error) {
        setWarningMsg(`Sporcular yüklenemedi: ${error.message}`);
        setClubPlayers([]);
        return;
      }

      const mapped: SquadPlayer[] = ((data as Array<Record<string, unknown>> | null) || []).map(
        (row) => ({
          ...(row as unknown as SquadPlayer),
          own_category_matches_count: null,
          nationality_status: null,
        })
      );
      setClubPlayers(mapped);
    } finally {
      setHavuzYukleniyor(false);
    }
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
    let iptal = false;
    let unsubscribe: (() => void) | null = null;
    // Abonelik de lazy: chunk gelince kurulur; unmount olursa kurulmaz.
    // K2/SEÇENEK C: kanal YALNIZ players'a aboneydi; players SELECT'i
    // anon'dan kapanınca olaylar bu kanalda DÜŞER (view olay üretmez) —
    // revoke öncesi çalışmaya devam eder, sonrası sessiz ve zararsız.
    // Havuz bu yüzden canlı kalmayı bırakır; docs/K2-OKUMA-GOÇU.md §e bu
    // sayfaya "odakta tazeleme + 30-60 sn periyodik çekim" öngörüyor (ayrı
    // küçük iş), kalıcı çözüm pg_notify→broadcast (FAZ2.md §2.7 SIRA 6).
    void sbAsync().then((supabase) => {
      if (iptal) return;
      unsubscribe = subscribeClubTables({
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
    });

    return () => {
      iptal = true;
      window.clearTimeout(timer);
      window.removeEventListener("ikbal-auth-changed", handleAuthChanged);
      unsubscribe?.();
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
      dogum_yili: 2012,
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
  // HİYERARŞİK SAHA KUTUSU: her satır kendi slot sayısıyla ayrı ızgara
  // kuruyordu; 4'lü defansın kutusu 3'lü orta sahada kocaman, 2'li forvette
  // minik kalıyordu. Artık TÜM satırlar en kalabalık satırı referans alan
  // aynı kutu genişliğini (CSS --kb) kullanır; az slotlu satır ortalanır.
  const sahaMaksSlot = activeFormation.rows.reduce(
    (maks, _r, i) =>
      Math.max(
        maks,
        slots.filter((s) => s.slotKey.startsWith(`${formationKey}-${i}-`)).length
      ),
    1
  );

  const selectedSlot = selectedSlotKey
    ? slots.find((s) => s.slotKey === selectedSlotKey) ?? null
    : null;

  /* Skorboard: hero'nun sağındaki canlı sayaç. Anton rakamlar, projektör
     parlaması yalnız fare üstünde — azaltılmış harekette duruk. */
  const counterBadge = (
    <div
      ref={counterBoxRef}
      onPointerEnter={(e) => {
        setCounterHovered(true);
        handleCounterPointerMove(e);
      }}
      onPointerMove={handleCounterPointerMove}
      onPointerLeave={() => setCounterHovered(false)}
      className="relative overflow-hidden w-full sm:w-auto sm:min-w-[320px] px-4 sm:px-5 py-3.5 rounded-2xl bg-[var(--stage-panel-bg)]/90 border border-white/20 shadow-md select-none"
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
        <div className="flex items-stretch gap-4">
          <div className="min-w-0">
            <div className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-amber-200">
              İlk 11
            </div>
            <div className="k-buyukyazi k-sayi text-white text-3xl leading-none mt-0.5">
              {startingCount}
              <span className="text-sm font-normal text-slate-300 align-baseline">
                /{slots.length}
              </span>
            </div>
          </div>

          <div aria-hidden="true" className="w-px bg-white/15 self-stretch" />

          <div className="min-w-0">
            <div className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-slate-300">
              Yedek
            </div>
            <div className="k-buyukyazi k-sayi text-white text-3xl leading-none mt-0.5">
              {benchPlayers.length}
            </div>
          </div>

          <div className="ml-auto text-right self-center">
            <div className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-slate-300">
              Kadro
            </div>
            <div className="text-base font-black k-sayi text-white leading-none mt-1">
              {totalAssignedCount}
              <span className="text-xs font-semibold text-slate-300">
                /{MAX_SQUAD_PLAYERS}
              </span>
            </div>
            <div className="text-[9px] font-bold text-slate-400 mt-0.5">
              Min: {MIN_SQUAD_PLAYERS}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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

          <AnimatePresence initial={false}>
            {totalAssignedCount > 0 && (
              <motion.button
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.94 }}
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
          </AnimatePresence>
        </div>

        <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
          <div
            className="h-full w-full origin-left rounded-full bg-gradient-to-r from-amber-400 via-amber-300 to-[var(--brand-red)] transition-transform duration-150 ease-out"
            style={{
              transform: `scaleX(${Math.min(
                1,
                totalAssignedCount / MAX_SQUAD_PLAYERS
              )})`,
            }}
          />
        </div>
      </div>
    </div>
  );

  // 28.12 bölüm ritmi: genel kural — ana sayfa dışındaki halka açık
  // detay sayfaları space-y-8 (kulübümüz/sponsorluk/iletişim ile birebir).
  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors tabular-nums space-y-8">
      {/* Sürükleme hayaleti: forma kartı görünümünde sabit şablon */}
      <div
        ref={dragGhostRef}
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] z-[9999] w-44 rounded-2xl bg-[var(--stage-float-bg)] text-white border-2 border-amber-300 px-3 py-2.5 shadow-2xl"
      >
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 shrink-0 rounded-full bg-[var(--brand-red)] border border-rose-300/60 grid place-items-center text-[11px] font-black k-sayi">
            {draggedPlayer?.jersey_number ?? LINE_META[normalizeLine(draggedPlayer?.position)].short}
          </span>
          <div className="min-w-0">
            <div className="text-[9px] font-black uppercase tracking-widest text-amber-200">
              {draggedPlayer?.position || "Oyuncu"}
            </div>
            <div className="text-xs font-black text-white truncate">
              {draggedPlayer?.full_name || "Oyuncu"}
            </div>
          </div>
        </div>
        <div className="mt-1 text-[9px] font-bold text-slate-300">
          Çorum İkbal Spor
        </div>
      </div>

      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü — Taktik & Kadro Planlama"
        baslik="Kadro Kur & Taktik Tahtası"
        aciklama="Kategori ve diziliş seçin, oyuncuları sahaya veya yedek kulübesine yerleştirip kadroyu paylaşın."
        sagIcerik={counterBadge}
      />

      <div className="max-w-7xl w-full mx-auto space-y-8">
        <Vitrin>
          <div className="k-artik p-4 sm:p-5 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label
                  htmlFor="kadro-kategori"
                  className="k-koz text-[10px] block mb-1.5"
                >
                  Kategori / Statü
                </label>
                <select
                  id="kadro-kategori"
                  name="category"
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
                <label
                  htmlFor="kadro-dizilis"
                  className="k-koz text-[10px] block mb-1.5"
                >
                  Diziliş (Formasyon)
                </label>
                <select
                  id="kadro-dizilis"
                  name="formation"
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
                <label
                  htmlFor="kadro-plan"
                  className="k-koz text-[10px] block mb-1.5"
                >
                  Oyun Planı
                </label>
                <select
                  id="kadro-plan"
                  name="tactic_plan"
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
                  className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--brand-red)]"
                />
                <span>Gelişim Ligi Statüsü (U14–U17 Yabancı Kuralı)</span>
              </label>

              <div className="flex flex-wrap items-center gap-2 font-bold text-[var(--text-secondary)]">
                {quotaLimit !== null && (
                  <span
                    className={`k-etiket ${
                      currentQuotaUsed >= quotaLimit
                        ? "k-etiket--uyari"
                        : "k-etiket--lacivert"
                    }`}
                  >
                    Kontenjan:{" "}
                    <span className="k-sayi">
                      {currentQuotaUsed}/{quotaLimit}
                    </span>
                  </span>
                )}
                {foreignLimit !== null && (
                  <span
                    className={`k-etiket ${
                      currentForeignUsed >= foreignLimit
                        ? "k-etiket--uyari"
                        : "k-etiket--lacivert"
                    }`}
                  >
                    Yabancı:{" "}
                    <span className="k-sayi">
                      {currentForeignUsed}/{foreignLimit}
                    </span>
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
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: EASE.yumusak }}
              className="p-3.5 rounded-2xl bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] text-xs font-extrabold border border-amber-400/50"
              role="status"
            >
              {warningMsg}
            </motion.div>
          )}
        </AnimatePresence>

        {!rosterValidation.valid && rosterValidation.errors.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-xs font-bold border border-[var(--status-danger-text)]/25 space-y-1">
            <div className="text-[10px] uppercase tracking-widest font-extrabold k-sayi">
              {rosterValidation.errors.length} kural ihlali
            </div>
            {rosterValidation.errors.map((err, i) => (
              <div key={i}>• {err}</div>
            ))}
          </div>
        )}

        {rosterValidation.warnings.length > 0 && (
          <div className="p-3 rounded-2xl bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] text-xs font-semibold border border-[var(--status-warning-text)]/25">
            {rosterValidation.warnings.join(" • ")}
          </div>
        )}

        {totalAssignedCount >= MIN_SQUAD_PLAYERS &&
          rosterValidation.valid &&
          rosterValidation.warnings.length === 0 && (
            <motion.div
              initial={azaltilmis ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: EASE.yumusak }}
              className="p-3 rounded-2xl bg-[var(--status-success-bg)] text-[var(--status-success-text)] text-xs font-extrabold border border-[var(--status-success-text)]/25"
              role="status"
            >
              Kadro kurallara uygun — paylaşım kartı oluşturmaya hazır.
            </motion.div>
          )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-5">
            {/* Taktik tahtası: çim, biçme şeritleri ve saha çizgileriyle */}
            <section
              aria-label="Taktik sahası"
              className="relative flex flex-col rounded-3xl bg-gradient-to-b from-emerald-700 via-emerald-800 to-emerald-950 text-white p-4 sm:p-6 min-h-[480px] sm:min-h-[560px] border border-emerald-300/25 shadow-lg shadow-emerald-950/30 [box-shadow:inset_0_2px_28px_rgba(0,0,0,0.35),0_18px_40px_-22px_rgba(1,24,48,0.45)] overflow-hidden"
            >
              {/* Çim biçme şeritleri */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-60"
                style={{
                  background:
                    "repeating-linear-gradient(90deg, rgba(255,255,255,0.045) 0 48px, rgba(0,0,0,0.07) 48px 96px)",
                }}
              />
              {/* Saha çizgileri: dış hat, orta yuvarlak + orta çizgi, ceza sahaları */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-4 sm:inset-6 border border-white/25 rounded-2xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 sm:inset-x-6 top-1/2 border-t border-white/20"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-24 h-24 sm:w-28 sm:h-28 rounded-full border border-white/20"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-white/40"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-4 sm:top-6 left-1/2 -translate-x-1/2 w-[44%] h-[11%] border border-white/20 border-t-0 rounded-b-lg"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 w-[44%] h-[11%] border border-white/20 border-b-0 rounded-t-lg"
              />

              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                <span className="px-3 py-1 rounded-full bg-black/30 border border-white/15">
                  Diziliş: {activeFormation.label}
                </span>
                <span className="px-3 py-1 rounded-full bg-black/30 border border-white/15">
                  {tacticPlan}
                </span>
              </div>

              <AnimatePresence initial={false}>
                {selectedSlotKey && !selectedSlot?.player && (
                  <motion.div
                    initial={azaltilmis ? false : { opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: EASE.yumusak }}
                    className="relative z-10 mt-2 self-center px-3 py-1 rounded-full bg-amber-400/90 text-slate-950 text-[11px] font-black"
                  >
                    Slot seçili — havuzdan &ldquo;Slota Koy&rdquo; ile
                    yerleştirin
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Dokunmatik: dolu slot seçilince aksiyonlar 36px hedefli
                  alt şeride taşınır (kart içi butonlar yalnız sm+). */}
              <AnimatePresence initial={false}>
                {selectedSlot?.player && (
                  <motion.div
                    key="slot-actions"
                    initial={azaltilmis ? false : { opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: EASE.yumusak }}
                    className="relative z-10 sm:hidden mt-2 flex items-center justify-between gap-2 rounded-2xl bg-black/35 border border-white/20 px-2.5 py-2"
                  >
                    <span className="text-xs font-extrabold truncate min-w-0">
                      {selectedSlot.player.full_name}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleMoveSlotToBench(selectedSlot.slotKey)
                        }
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-xl bg-amber-400 text-slate-950 text-[11px] font-black cursor-pointer active:scale-95 transition-transform"
                      >
                        <IkonKulubeye className="w-3.5 h-3.5" />
                        Yedek
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleRemoveFromSlot(selectedSlot.slotKey)
                        }
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-xl bg-[var(--brand-red)] text-white text-[11px] font-black cursor-pointer active:scale-95 transition-transform"
                      >
                        <IkonKapat className="w-3 h-3" />
                        Çıkar
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div
                className="relative z-10 flex-1 flex flex-col justify-between gap-2 pt-2 pb-1"
                style={
                  {
                    // Ortak kutu genişliği: sahayı en kalabalık satıra göre
                    // böler (gap ~8px ortalaması; sm'de 10px'den ~2px fark).
                    "--kb": `calc((100% - ${(sahaMaksSlot - 1) * 8}px) / ${sahaMaksSlot})`,
                  } as React.CSSProperties
                }
              >
                {activeFormation.rows.map((row, rIdx) => {
                  const rowSlots = slots.filter((s) =>
                    s.slotKey.startsWith(`${formationKey}-${rIdx}-`)
                  );
                  const line = normalizeLine(row.role);
                  const meta = LINE_META[line];
                  const prevLine =
                    rIdx > 0
                      ? normalizeLine(activeFormation.rows[rIdx - 1].role)
                      : null;
                  const showLabel = prevLine !== line;
                  const rowFilled = rowSlots.filter((s) => s.player).length;

                  return (
                    <div key={`${formationKey}-${rIdx}`} className="min-w-0">
                      <div className="flex items-center justify-between px-1.5 pb-1">
                        <span className="inline-flex items-center gap-1.5 text-[9px] font-extrabold uppercase tracking-[0.16em] text-white/85">
                          <span
                            aria-hidden="true"
                            className={`w-2 h-2 rounded-full ${meta.dot}`}
                          />
                          {showLabel ? line : ""}
                        </span>
                        <span className="text-[9px] font-extrabold text-white/60 k-sayi">
                          {rowFilled}/{rowSlots.length}
                        </span>
                      </div>
                      <div
                        className="grid gap-1.5 sm:gap-2.5"
                        style={{
                          // --kb = saha kökündeki ortak kutu genişliği; her
                          // satır aynı boy kutuları kullanır, az slotlu satır
                          // ortalanır (17.12: "hepsini uyumlu yap").
                          gridTemplateColumns: `repeat(${rowSlots.length}, var(--kb))`,
                          justifyContent: "center",
                        }}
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
                                ? "bg-amber-400/85 text-slate-950 border-amber-100 ring-2 ring-amber-300 shadow-lg"
                                : "bg-amber-400/25 text-amber-100 border-amber-300/80 shadow-md";
                            } else {
                              slotColorClass = isHovered
                                ? "bg-rose-500/80 text-white border-rose-200 ring-2 ring-rose-300 shadow-lg"
                                : "bg-rose-500/25 text-rose-100 border-rose-400/60 shadow-md";
                            }
                          } else if (isPicked) {
                            slotColorClass =
                              "bg-amber-400 text-slate-950 border-white shadow-lg";
                          } else if (slot.player) {
                            slotColorClass =
                              "bg-[var(--stage-float-bg)]/95 text-white border-white/45 shadow-md";
                          }

                          const playerLine = slot.player
                            ? LINE_META[normalizeLine(slot.player.position)]
                            : meta;

                          return (
                            <motion.div
                              whileHover={
                                azaltilmis ? undefined : { y: -2, scale: 1.02 }
                              }
                              whileTap={azaltilmis ? undefined : { scale: 0.96 }}
                              animate={
                                azaltilmis
                                  ? undefined
                                  : { scale: isHovered ? 1.06 : 1 }
                              }
                              transition={SPRING.keskin}
                              key={slot.slotKey}
                              role="group"
                              aria-label={
                                slot.player
                                  ? `${slot.role} slotu: ${slot.player.full_name}`
                                  : `${slot.role} slotu: boş`
                              }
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
                              className={`min-w-0 rounded-2xl px-1 sm:px-2 pt-1.5 pb-1 text-center border cursor-pointer transition-colors ${slotColorClass}`}
                            >
                              <button
                                type="button"
                                aria-pressed={isPicked}
                                onClick={() =>
                                  setSelectedSlotKey((prev) =>
                                    prev === slot.slotKey ? null : slot.slotKey
                                  )
                                }
                                className="block w-full cursor-pointer"
                              >
                                {/* Yerleşme anı: madalyon hafifçe üzerinden gelir */}
                                <motion.div
                                key={slot.player?.id ?? "empty"}
                                initial={
                                  azaltilmis ? false : { scale: 0.9, opacity: 0.6 }
                                }
                                animate={{ scale: 1, opacity: 1 }}
                                transition={SPRING.yay}
                              >
                                <span
                                  className={`mx-auto w-8 h-8 sm:w-9 sm:h-9 rounded-full grid place-items-center border text-[12px] sm:text-[13px] font-black k-sayi shadow-sm ${
                                    slot.player
                                      ? playerLine.saha
                                      : "border-dashed border-white/40 bg-black/20 text-white/70"
                                  }`}
                                >
                                  {slot.player?.jersey_number ?? meta.short}
                                </span>
                                <div
                                  className={`text-[10px] sm:text-[11px] font-extrabold leading-tight truncate mt-1 ${
                                    slot.player ? "" : "opacity-60"
                                  }`}
                                >
                                  {slot.player
                                    ? slot.player.full_name
                                    : "Boş"}
                                </div>
                                <div className="text-[8px] sm:text-[9px] font-bold uppercase tracking-[0.12em] opacity-75 truncate">
                                  {slot.role}
                                </div>
                                </motion.div>
                              </button>

                              {slot.player && (
                                <div className="hidden sm:flex mt-1.5 pt-1 border-t border-white/15 items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    title="Yedek kulübesine al"
                                    aria-label={`${slot.player.full_name} oyuncusunu yedek kulübesine al`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleMoveSlotToBench(slot.slotKey);
                                    }}
                                    className={`w-7 h-7 rounded-lg grid place-items-center transition-[background-color,transform] cursor-pointer active:scale-90 border ${
                                      isPicked
                                        ? "bg-slate-950/10 text-slate-900 border-slate-950/25 hover:bg-slate-950/20"
                                        : "bg-amber-400/20 hover:bg-amber-400/35 text-amber-200 border-amber-300/35"
                                    }`}
                                  >
                                    <IkonKulubeye className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Sahadan çıkar"
                                    aria-label={`${slot.player.full_name} oyuncusunu sahada çıkar`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRemoveFromSlot(slot.slotKey);
                                    }}
                                    className={`w-7 h-7 rounded-lg grid place-items-center transition-[background-color,transform] cursor-pointer active:scale-90 border ${
                                      isPicked
                                        ? "bg-slate-950/10 text-slate-900 border-slate-950/25 hover:bg-slate-950/20"
                                        : "bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border-rose-400/35"
                                    }`}
                                  >
                                    <IkonKapat className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </motion.div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Yedek kulübesi: tümüyle çerçeveli amber düşme bölgesi */}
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
              className={`k-artik p-4 sm:p-5 space-y-3 transition-[border-color,box-shadow,background-color] ${
                hoverBench
                  ? "border-amber-400/70 ring-2 ring-amber-400/60 bg-[color-mix(in_srgb,var(--brand-amber)_8%,var(--bg-surface))]"
                  : ""
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="k-koz text-[10px] text-[var(--status-warning-text)]">
                    Maç Kadrosu Yedekleri
                  </span>
                  <span className="k-etiket k-etiket--uyari k-sayi">
                    {benchPlayers.length}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Dokunarak seç ve yerleştir; masaüstünde
                  sürükleyebilirsiniz
                </span>
              </div>

              {benchPlayers.length === 0 ? (
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] px-4 py-4 text-xs text-[var(--text-secondary)]">
                  Kulübe boş — oyuncuları buraya sürükleyin ya da havuzdan{" "}
                  <span className="font-black text-[var(--text-primary)]">
                    + Yedek
                  </span>{" "}
                  ile ekleyin.
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <AnimatePresence initial={false} mode="popLayout">
                    {benchPlayers.map((bp) => (
                      <motion.div
                        layout={!azaltilmis}
                        key={bp.id}
                        initial={azaltilmis ? false : { opacity: 0, scale: 0.94 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={azaltilmis ? undefined : { opacity: 0, scale: 0.94 }}
                        transition={SPRING.keskin}
                        draggable
                        onDragStart={(e) =>
                          startPlayerDrag(
                            e as unknown as React.DragEvent<HTMLElement>,
                            bp
                          )
                        }
                        onDragEnd={finishPlayerDrag}
                        className="inline-flex items-center gap-2 pl-1 pr-1.5 py-1 k-artik--yumusuk rounded-full border text-xs font-bold cursor-grab active:cursor-grabbing hover:border-[var(--border-strong)] transition-colors"
                      >
                        <span
                          className={`w-6 h-6 shrink-0 rounded-full grid place-items-center text-[10px] font-black k-sayi border border-[var(--border-strong)] ${
                            LINE_META[normalizeLine(bp.position)].havuz
                          }`}
                        >
                          {bp.jersey_number ??
                            LINE_META[normalizeLine(bp.position)].short}
                        </span>
                        <span className="max-w-[130px] truncate">
                          {bp.full_name}
                        </span>
                        <button
                          type="button"
                          title="İlk 11'e al"
                          aria-label={`${bp.full_name} oyuncusunu ilk 11'e al`}
                          onClick={() => handleAssignToStarting(bp)}
                          className="w-8 h-8 sm:w-7 sm:h-7 rounded-full grid place-items-center bg-[var(--brand-red)] text-white hover:opacity-90 active:scale-90 transition-[opacity,transform] cursor-pointer"
                        >
                          <IkonYukari className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Kadro dışı bırak"
                          aria-label={`${bp.full_name} oyuncusunu kadro dışı bırak`}
                          onClick={() => handleRemoveFromBench(bp.id)}
                          className="w-8 h-8 sm:w-7 sm:h-7 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[var(--status-danger-text)] hover:bg-[var(--status-danger-bg)] active:scale-90 transition-colors cursor-pointer"
                        >
                          <IkonKapat className="w-3 h-3" />
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </section>
          </div>

          <aside className="lg:col-span-5 k-artik p-5 sm:p-6 space-y-4">
            <div className="space-y-1.5">
              <span
                className={`k-etiket ${
                  isPlayerLoggedIn ? "k-etiket--bilgi" : "k-etiket--uyari"
                }`}
              >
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
                  ? "Mevkiler Kaleci, Defans, Orta Saha ve Forvet olarak düzenlenir. Sürüklemede aynı mevki kehribar, farklı mevki kurumsal kırmızı yanar."
                  : "Sporcu girişi yapılmadığı için kayıtlı sporcular gizlidir. İsim vererek boş profiller oluşturup kadroya yerleştirebilirsiniz."}
              </p>
            </div>

            {!isPlayerLoggedIn && (
              <form
                onSubmit={handleCreateCustomProfile}
                className="k-artik--yumusuk rounded-2xl border p-3.5 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    name="profile_name"
                    autoComplete="off"
                    aria-label="Oyuncu adı"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="Oyuncu adı…"
                    className="sm:col-span-2 k-alan text-xs font-bold"
                  />
                  <input
                    type="number"
                    min={1}
                    max={99}
                    name="profile_number"
                    autoComplete="off"
                    aria-label="Forma numarası"
                    value={newProfileNumber}
                    onChange={(e) => setNewProfileNumber(e.target.value)}
                    placeholder="No"
                    className="k-alan text-xs font-bold"
                  />
                </div>
                <div className="flex gap-2">
                  <select
                    name="profile_position"
                    aria-label="Mevki"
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
                    whileTap={azaltilmis ? undefined : { scale: 0.97 }}
                    type="submit"
                    className="k-buton k-buton--lacivert shrink-0"
                  >
                    + Profil Ekle
                  </motion.button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              <div className="relative">
                <IkonArama className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                <input
                  type="text"
                  name="pool_search"
                  autoComplete="off"
                  aria-label="Havuzda oyuncu, mevki veya forma no ara"
                  value={poolSearch}
                  onChange={(e) => setPoolSearch(e.target.value)}
                  placeholder="Oyuncu, mevki veya forma no ara…"
                  className="k-alan !pl-9 text-xs font-semibold"
                />
              </div>
              {isPlayerLoggedIn && (
                <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyEligiblePlayers}
                    onChange={(e) => setOnlyEligiblePlayers(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[var(--border-strong)] accent-[var(--brand-red)]"
                  />
                  <span>Yalnızca seçili kategoriye uygun oyuncuları göster</span>
                </label>
              )}
            </div>

            <div className="max-h-[420px] overflow-y-auto rounded-2xl border border-[var(--border-subtle)]">
              {availablePool.length === 0 ? (
                havuzYukleniyor && isPlayerLoggedIn ? (
                  // Giriş yapmış sporcunun havuzu henüz geliyor — "oyuncu
                  // yok" YALANI yerine iskelet satırlar.
                  <div className="p-3 space-y-2" aria-hidden="true">
                    <Iskelet className="h-12" radius={14} />
                    <Iskelet className="h-12" radius={14} />
                    <Iskelet className="h-12" radius={14} />
                    <Iskelet className="h-12" radius={14} />
                  </div>
                ) : (
                <div className="px-4 py-6 text-center space-y-2">
                  <div className="text-xs font-extrabold text-[var(--text-primary)]">
                    Havuzda eşleşen oyuncu yok
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {poolSearch.trim()
                      ? "Aramanızı gevşetin veya temizleyip tüm havuza dönün."
                      : "Bu kategoriye uygun oyuncu görünmüyor; filtreyi kapatıp yeniden bakın."}
                  </p>
                  {poolSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => setPoolSearch("")}
                      className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-[11px]"
                    >
                      Aramayı Temizle
                    </button>
                  )}
                </div>
                )
              ) : (
                availablePool.map((item) => {
                  const isStarter = slots.some((s) => s.player?.id === item.id);
                  const isBench = benchPlayers.some((b) => b.id === item.id);
                  const elig = isPlayerLoggedIn
                    ? checkPlayerEligibility(item, selectedCategory)
                    : { eligible: true, isQuota: false };
                  const itemLine = LINE_META[normalizeLine(item.position)];

                  return (
                    <div
                      key={item.id}
                      draggable
                      onDragStart={(e) => startPlayerDrag(e, item)}
                      onDragEnd={finishPlayerDrag}
                      className="k-kilcik grid-cols-[auto_minmax(0,1fr)_auto] cursor-grab active:cursor-grabbing"
                    >
                      <span
                        className={`w-8 h-8 rounded-full grid place-items-center text-[11px] font-black k-sayi border border-[var(--border-strong)] ${itemLine.havuz}`}
                        aria-hidden="true"
                      >
                        {item.jersey_number ?? itemLine.short}
                      </span>

                      <div className="min-w-0">
                        <div className="font-extrabold text-xs text-[var(--text-primary)] truncate">
                          {item.full_name}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="text-[11px] text-[var(--text-secondary)]">
                            {item.position || "Oyuncu"}
                            {isPlayerLoggedIn && item.age_group
                              ? ` • ${item.age_group}`
                              : ""}
                          </span>
                          {isStarter && (
                            <span className="k-etiket k-etiket--basari !text-[9px] !py-0">
                              Sahada
                            </span>
                          )}
                          {isBench && (
                            <span className="k-etiket k-etiket--uyari !text-[9px] !py-0">
                              Yedek
                            </span>
                          )}
                          {elig.isQuota && (
                            <span className="k-etiket k-etiket--bilgi !text-[9px] !py-0">
                              Kontenjan
                            </span>
                          )}
                          {isPlayerLoggedIn && !elig.eligible && (
                            <span className="k-etiket k-etiket--tehlike !text-[9px] !py-0">
                              Uygun değil
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <motion.button
                          whileTap={azaltilmis ? undefined : { scale: 0.96 }}
                          type="button"
                          onClick={() => handleAssignToStarting(item)}
                          className={`k-buton !py-1.5 !px-2.5 !text-[11px] !min-h-9 ${
                            isStarter
                              ? "!bg-[var(--status-danger-bg)] !text-[var(--status-danger-text)]"
                              : "k-buton--kirmizi"
                          }`}
                        >
                          {selectedSlotKey ? "Slota Koy" : "İlk 11"}
                        </motion.button>

                        <motion.button
                          whileTap={azaltilmis ? undefined : { scale: 0.96 }}
                          type="button"
                          onClick={() => handleAssignToBench(item)}
                          className={`min-h-9 px-2.5 py-1.5 rounded-xl text-[11px] font-black border cursor-pointer transition-colors ${
                            isBench
                              ? "bg-amber-400 text-slate-950 border-amber-400"
                              : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                          }`}
                        >
                          {isBench ? "− Yedek" : "+ Yedek"}
                        </motion.button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
