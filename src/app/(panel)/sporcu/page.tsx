"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Iskelet, Metrik, Sira, SiraOgesi, Vitrin } from "@/components/ikbal/Motion";
import { EASE, SPRING, sekmeGecis } from "@/lib/motion";
import { createClient } from "@/lib/supabase/client";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import {
  normalizeDueRecord,
  normalizeEquipmentLog,
  playerMatchesAgeGroup,
} from "@/lib/club-sync";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
import {
  Due,
  EquipmentLog,
  JerseySetMini,
  Player,
  PrayerAttendance,
  PrayerSession,
  StockItemMini,
  TaskAssignment,
  Training,
} from "@/types/club";
import { PlayerLogin } from "@/components/sporcu/PlayerLogin";
import { PlayerCardSection } from "@/components/sporcu/PlayerCardSection";
import { PlayerQrTab } from "@/components/sporcu/PlayerQrTab";
import { PlayerProgramTab } from "@/components/sporcu/PlayerProgramTab";
import { PlayerEquipmentTab } from "@/components/sporcu/PlayerEquipmentTab";
import { DueDisplayItem, PlayerDuesTab } from "@/components/sporcu/PlayerDuesTab";
import { PlayerProfileTab } from "@/components/sporcu/PlayerProfileTab";
import { PlayerRewardsSection } from "@/components/sporcu/PlayerRewardsSection";
import { PlayerPuanDurumuSection } from "@/components/sporcu/PlayerPuanDurumuSection";
import { MatchPredictionCard } from "@/components/ikbal/MatchPredictionCard";
import { PlayerRankingBadge } from "@/components/kadro/PlayerRankingBadge";
import SmartImage from "@/components/ui/SmartImage";

const supabase = createClient();
const PLAYER_SESSION_KEY = "ikbal_logged_player_id";
const SPORCU_TAB_KEY = "ikbal_sporcu_tab";

/**
 * Görev MAÇ mı? (Corumfit "maç" yazar; "mac"/"match"/boş eski kayıt da maç.)
 * Program listesi yalnız KULÜBÜMÜZÜN maçlarını gösterir; etkinlik/görev
 * kayıtları olduğu gibi kalır. İkbal süzgeci: ikbalMacMi().
 */
function macGoreviMi(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

type SporcuProfile = Player & {
  skill_points?: number | null;
  secondary_age_group?: string | null;
};

type SporcuTab =
  | "kartim"
  | "tahmin"
  | "siralama"
  | "qr"
  | "program"
  | "malzeme"
  | "aidat"
  | "profil";

const VALID_SPORCU_TABS: SporcuTab[] = [
  "kartim",
  "siralama",
  "tahmin",
  "qr",
  "program",
  "malzeme",
  "aidat",
  "profil",
];

function getSavedSporcuTab(): SporcuTab {
  if (typeof window === "undefined") return "kartim";
  try {
    const saved = localStorage.getItem(SPORCU_TAB_KEY) as SporcuTab | null;
    if (saved && VALID_SPORCU_TABS.includes(saved)) return saved;
  } catch {
    // yoksay
  }
  return "kartim";
}

function SporcuShellSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="max-w-6xl mx-auto px-4 pt-6 space-y-5">
        <Iskelet className="h-32 w-full" radius={24} />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[1, 2, 3].map((n) => (
            <Iskelet key={n} className="h-24 w-full" radius={18} />
          ))}
        </div>
        <Iskelet className="h-14 w-full" radius={16} />
        <Iskelet className="h-96 w-full" radius={24} />
      </div>
    </div>
  );
}

export default function SporcuPage() {
  const [player, setPlayer] = useState<SporcuProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTabState] = useState<SporcuTab>("kartim");
  const [yon, setYon] = useState(1);
  const azaltilmis = useReducedMotion();

  const [dues, setDues] = useState<Due[]>([]);
  const [tasks, setTasks] = useState<TaskAssignment[]>([]);
  const [trainings, setTrainings] = useState<Training[]>([]);
  const [sessions, setSessions] = useState<PrayerSession[]>([]);
  const [attendances, setAttendances] = useState<PrayerAttendance[]>([]);
  const [teamPlayers, setTeamPlayers] = useState<Player[]>([]);
  const [equipmentLogs, setEquipmentLogs] = useState<EquipmentLog[]>([]);
  const [jerseySets, setJerseySets] = useState<JerseySetMini[]>([]);
  const [stockItems, setStockItems] = useState<StockItemMini[]>([]);
  const [feedback, setFeedback] = useState("");

  const setActiveTab = (next: SporcuTab) => {
    if (next !== activeTab) {
      setYon(
        VALID_SPORCU_TABS.indexOf(next) >= VALID_SPORCU_TABS.indexOf(activeTab)
          ? 1
          : -1
      );
    }
    setActiveTabState(next);
    try {
      localStorage.setItem(SPORCU_TAB_KEY, next);
    } catch {
      // yoksay
    }
  };

  // FAZ 1 — önce sporcunun kendisi: is_representative bilgisine göre
  // prayer_attendance sorgusu aşağıda ya FİLTRELİ (normal sporcu: yalnız
  // kendi katılımları) ya da tam (saha görevlisi takım arkadaşlarının
  // katılımını da göstermek zorunda) çekilir. Eski hâlde filtresiz
  // "select *" tüm kulübün katılım tablolarını her açılışta indiriyordu.
  const loadPlayerData = useCallback(async (playerId: string) => {
    const pRes = await supabase
      .from("players")
      .select("*")
      .eq("id", playerId)
      .maybeSingle();

    if (!pRes.data) {
      setPlayer(null);
      return;
    }
    const profile = pRes.data as SporcuProfile;
    setPlayer(profile);

    // FAZ 2 — panelin kalan verileri.
    const [dRes, tRes, trRes, sRes, aRes, tpRes, eqRes, jsRes, stRes] =
      await Promise.all([
        supabase
          .from("dues")
          .select("*")
          .eq("player_id", playerId)
          .order("created_at", { ascending: false }),
        // limit YOK: Corumfit lig genelinin tamamını yazıyor; eski limit(40)
        // en eski 40 satırı getirip sporcunun programını OTHER teams' maçlarıyla
        // dolduruyordu. Liste tarafında macGoreviMi+ikbalMacMi süzülüyor.
        supabase
          .from("tasks_assignments")
          .select("*")
          .order("event_date", { ascending: true }),
        supabase
          .from("trainings")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase
          .from("prayer_sessions")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(50),
        profile.is_representative
          ? supabase.from("prayer_attendance").select("*")
          : supabase
              .from("prayer_attendance")
              .select("*")
              .eq("player_id", playerId),
        supabase
          .from("players")
          .select(
            "id, full_name, age_group, secondary_age_group, position, jersey_number"
          ),
        supabase
          .from("equipment_logs")
          .select("*")
          .eq("player_id", playerId)
          .order("created_at", { ascending: false }),
        supabase.from("jersey_sets").select("id, set_name, kit_type, photo_url"),
        supabase
          .from("equipment_stock")
          .select("id, product_name, category, photo_url"),
      ]);

    setDues((dRes.data as Due[] | null) || []);
    setTasks((tRes.data as TaskAssignment[] | null) || []);
    setTrainings((trRes.data as Training[] | null) || []);
    setSessions((sRes.data as PrayerSession[] | null) || []);
    setAttendances((aRes.data as PrayerAttendance[] | null) || []);
    setTeamPlayers((tpRes.data as Player[] | null) || []);

    const normalizedLogs = (
      (eqRes.data as Array<
        EquipmentLog & {
          size_label?: string | null;
          jersey_number?: number | null;
          item_type?: string | null;
          created_at?: string | null;
        }
      > | null) || []
    ).map((row) => normalizeEquipmentLog(row));
    setEquipmentLogs(normalizedLogs);

    setJerseySets((jsRes.data as JerseySetMini[] | null) || []);
    setStockItems((stRes.data as StockItemMini[] | null) || []);
  }, []);

  // Realtime gelen satırları ilgili state listesine yerleştirir
  // (upsert/remove + sıralı kalır). Eskiden TEK satır değişince 10
  // sorguluk loadPlayerData'nın tamamı yeniden atılıyordu.
  const applySporcuEvents = useCallback(
    (events: ClubTableEvent[], pid: string) => {
      const merge = <T extends { id: string }>(
        setter: React.Dispatch<React.SetStateAction<T[]>>,
        ups: Map<string, T>,
        dels: Set<string>,
        sort?: (a: T, b: T) => number
      ) => {
        if (ups.size === 0 && dels.size === 0) return;
        setter((prev) => {
          const next = dels.size
            ? prev.filter((x) => !dels.has(x.id))
            : prev.slice();
          for (const r of ups.values()) {
            const i = next.findIndex((x) => x.id === r.id);
            if (i >= 0) next[i] = r;
            else next.push(r);
          }
          if (sort) next.sort(sort);
          return next;
        });
      };
      // EkipmanLog tipinde created_at görünmediği için broad imzalı sıralayıcı.
      const byCreatedDesc = (a: { [k: string]: unknown }, b: { [k: string]: unknown }) =>
        String(b.created_at || b.display_date || "").localeCompare(
          String(a.created_at || a.display_date || "")
        );

      const duesUp = new Map<string, Due>();
      const duesDel = new Set<string>();
      const taskUp = new Map<string, TaskAssignment>();
      const taskDel = new Set<string>();
      const trainUp = new Map<string, Training>();
      const trainDel = new Set<string>();
      const sessUp = new Map<string, PrayerSession>();
      const sessDel = new Set<string>();
      const attUp = new Map<string, PrayerAttendance>();
      const attDel = new Set<string>();
      const eqUp = new Map<string, EquipmentLog>();
      const eqDel = new Set<string>();
      const jsUp = new Map<string, JerseySetMini>();
      const jsDel = new Set<string>();
      const stUp = new Map<string, StockItemMini>();
      const stDel = new Set<string>();
      let playerPatch: SporcuProfile | null = null;
      let fullReload = false;

      for (const e of events) {
        const raw = (e.eventType === "DELETE" ? e.old : e.new) as Record<
          string,
          unknown
        > & { id?: string };
        const isDel = e.eventType === "DELETE";
        switch (e.table) {
          case "players":
            // Yalnız KENDİ satırımız ilgi alanımızda; kadro güncellemeleri
            // eski davranışta 10 sorgu tetikliyordu artık tetiklemesin.
            if (raw?.id === pid && !isDel) {
              playerPatch = raw as unknown as SporcuProfile;
            } else if (raw?.id === pid && isDel) {
              fullReload = true;
            }
            break;
          case "dues":
            if (!raw?.id) fullReload = true;
            else if (isDel) duesDel.add(raw.id);
            else duesUp.set(raw.id, raw as unknown as Due);
            break;
          case "tasks_assignments":
            if (!raw?.id) fullReload = true;
            else if (isDel) taskDel.add(raw.id);
            else taskUp.set(raw.id, raw as unknown as TaskAssignment);
            break;
          case "trainings":
            if (!raw?.id) fullReload = true;
            else if (isDel) trainDel.add(raw.id);
            else trainUp.set(raw.id, raw as unknown as Training);
            break;
          case "prayer_sessions":
            if (!raw?.id) fullReload = true;
            else if (isDel) sessDel.add(raw.id);
            else sessUp.set(raw.id, raw as unknown as PrayerSession);
            break;
          case "prayer_attendance":
            if (!raw?.id) fullReload = true;
            else if (isDel) attDel.add(raw.id);
            else attUp.set(raw.id, raw as unknown as PrayerAttendance);
            break;
          case "equipment_logs":
            if (!raw?.id) fullReload = true;
            else if (isDel) eqDel.add(raw.id);
            else
              eqUp.set(
                raw.id,
                normalizeEquipmentLog(
                  raw as unknown as Parameters<typeof normalizeEquipmentLog>[0]
                ) as unknown as EquipmentLog
              );
            break;
          case "jersey_sets":
            if (!raw?.id) fullReload = true;
            else if (isDel) jsDel.add(raw.id);
            else jsUp.set(raw.id, raw as unknown as JerseySetMini);
            break;
          case "equipment_stock":
            if (!raw?.id) fullReload = true;
            else if (isDel) stDel.add(raw.id);
            else stUp.set(raw.id, raw as unknown as StockItemMini);
            break;
          default:
            break; // aboneliği olmayan tablo olayı — yoksay
        }
      }

      if (playerPatch) {
        const patch = playerPatch;
        setPlayer((prev) => (prev ? { ...prev, ...patch } : prev));
      }
      merge(setDues, duesUp, duesDel, byCreatedDesc);
      merge(setTasks, taskUp, taskDel, (a, b) =>
        String(a.event_date || "").localeCompare(String(b.event_date || ""))
      );
      merge(setTrainings, trainUp, trainDel, byCreatedDesc);
      merge(setSessions, sessUp, sessDel, byCreatedDesc);
      merge(setAttendances, attUp, attDel);
      merge(setEquipmentLogs, eqUp, eqDel, byCreatedDesc);
      merge(setJerseySets, jsUp, jsDel);
      merge(setStockItems, stUp, stDel);

      if (fullReload) void loadPlayerData(pid);
    },
    [loadPlayerData]
  );

  useEffect(() => {
    let active = true;
    const initSession = async () => {
      try {
        if (active) setActiveTabState(getSavedSporcuTab());
        const savedId =
          typeof window !== "undefined"
            ? localStorage.getItem(PLAYER_SESSION_KEY)
            : null;
        if (savedId?.trim()) {
          await loadPlayerData(savedId.trim());
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void initSession();
    return () => {
      active = false;
    };
  }, [loadPlayerData]);

  useEffect(() => {
    if (!player?.id) return;
    const pid = player.id;
    const rep = Boolean(player.is_representative);
    // DAR abone listesi: panelin beslendiği tablolar + satır filtreleri.
    // Eskiden 17 tablonun HERhangi birindeki HER satır 10 sorgu atıyordu.
    return subscribeClubTables({
      supabase,
      channelName: `web-sporcu-${pid}`,
      tables: [
        "players",
        { table: "dues", filter: `player_id=eq.${pid}` },
        "tasks_assignments",
        "trainings",
        "prayer_sessions",
        // Temsilci takım arkadaşlarının katılımını da gördüğü için onun
        // aboneliği filtresiz; normal sporcu yalnız kendi satırlarını alır.
        rep
          ? "prayer_attendance"
          : { table: "prayer_attendance", filter: `player_id=eq.${pid}` },
        { table: "equipment_logs", filter: `player_id=eq.${pid}` },
        "jersey_sets",
        "equipment_stock",
      ],
      onEvents: (events) => applySporcuEvents(events, pid),
      onReload: () => {
        void loadPlayerData(pid);
      },
    });
  }, [player?.id, player?.is_representative, applySporcuEvents, loadPlayerData]);

  function handleLogout() {
    try {
      localStorage.removeItem(PLAYER_SESSION_KEY);
      window.dispatchEvent(new Event("ikbal-auth-changed"));
    } catch {
      // yoksay
    }
    setPlayer(null);
    setDues([]);
    setTasks([]);
    setTrainings([]);
    setSessions([]);
    setAttendances([]);
    setTeamPlayers([]);
    setEquipmentLogs([]);
    setJerseySets([]);
    setStockItems([]);
    setFeedback("");
  }

  const dueDisplayItems: DueDisplayItem[] = useMemo(() => {
    return dues.map((d) => {
      const norm = normalizeDueRecord(d);
      return {
        monthLabel: norm.month_label,
        monthKey: norm.due_month,
        amount: norm.amount,
        state: norm.is_paid ? "paid" : "unpaid",
      };
    });
  }, [dues]);

  const currentMonthItem = useMemo(() => {
    const nowKey = new Date().toISOString().slice(0, 7);
    return dueDisplayItems.find((item) => item.monthKey === nowKey);
  }, [dueDisplayItems]);

  const unpaidCount = useMemo(
    () => dueDisplayItems.filter((d) => d.state !== "paid").length,
    [dueDisplayItems]
  );

  const playerAttendedCount = useMemo(() => {
    if (!player) return 0;
    return attendances.filter((a) => a.player_id === player.id).length;
  }, [attendances, player]);

  const playerTrainings = useMemo(() => {
    if (!player) return [];
    return trainings.filter(
      (t) =>
        (t.age_groups || []).includes(player.age_group) ||
        (player.secondary_age_group &&
          (t.age_groups || []).includes(player.secondary_age_group)) ||
        (t.extra_player_ids || []).includes(player.id)
    );
  }, [trainings, player]);

  const playerTasks = useMemo(() => {
    if (!player) return [];
    return tasks.filter((tk) => {
      // Lig genelinin maçları sporcunun programı değil: yalnız İkbal'in
      // maçları (etkinlik/görev kayıtları yine yaş grubuna göre geçer).
      if (macGoreviMi(tk.task_type) && !ikbalMacMi(tk)) return false;
      if (!tk.age_group || tk.age_group === "Tümü" || tk.age_group === "Genel") {
        return true;
      }
      return playerMatchesAgeGroup(player, tk.age_group);
    });
  }, [tasks, player]);

  if (loading) {
    return <SporcuShellSkeleton />;
  }

  if (!player) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
        <main className="flex-1 flex items-center justify-center px-4 py-10">
          <Vitrin className="w-full max-w-md">
            <PlayerLogin
              onLoginSuccess={async (loggedPlayer) => {
                setPlayer(loggedPlayer as SporcuProfile);
                setActiveTab("kartim");
                await loadPlayerData(loggedPlayer.id);
              }}
            />
          </Vitrin>
        </main>
      </div>
    );
  }

  const tabs: Array<{ id: SporcuTab; label: string; badge?: number }> = [
    { id: "kartim", label: "Kartım" },
    { id: "siralama", label: "Ortak Sıralama" },
    { id: "tahmin", label: "Maç Tahmini" },
    { id: "qr", label: "QR Yoklama" },
    {
      id: "program",
      label: "Programım",
      badge: playerTrainings.length || undefined,
    },
    {
      id: "malzeme",
      label: "Malzemelerim",
      badge: equipmentLogs.length || undefined,
    },
    { id: "aidat", label: "Aidatlarım", badge: unpaidCount || undefined },
    { id: "profil", label: "Profil & PIN" },
  ];

  const initials = (player.full_name || "İ").trim().charAt(0).toUpperCase();

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-16 transition-colors tabular-nums">
      <div className="max-w-6xl mx-auto px-4 pt-6 space-y-6">
        <motion.div
          initial={azaltilmis ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE.posta }}
          className="k-sahne rounded-3xl text-white p-6 sm:p-7 shadow-md border border-white/15 flex flex-wrap items-center justify-between gap-5"
        >
          <div className="flex items-center gap-4 min-w-0">
            {player.photo_url ? (
              <SmartImage
                src={player.photo_url}
                alt={player.full_name}
                width={80}
                height={80}
                sizes="(min-width: 640px) 80px, 64px"
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-2 border-white/35 bg-white shrink-0 shadow-lg"
              />
            ) : (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[var(--brand-red)] border-2 border-white/35 flex items-center justify-center text-2xl sm:text-3xl font-black shrink-0 shadow-lg">
                {initials}
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <div className="inline-flex items-center gap-2 px-3 py-0.5 rounded-full k-cam--marka text-[10px] font-extrabold uppercase tracking-[0.18em]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                {player.age_group}
                {player.secondary_age_group
                  ? ` + ${player.secondary_age_group}`
                  : ""}{" "}
                Kadrosu
              </div>
              <h1 className="k-posta k-posta--wonk text-2xl sm:text-3xl text-white truncate">
                {player.full_name}
              </h1>
              <div className="text-xs text-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Kod:{" "}
                  <strong className="text-amber-200">
                    {player.player_code || "-"}
                  </strong>
                </span>
                <span>•</span>
                <span>Mevki: {player.position || "Belirtilmemiş"}</span>
                <span>•</span>
                <span>
                  Forma: {player.jersey_number ? `#${player.jersey_number}` : "-"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-extrabold px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 transition"
            >
              <span>←</span>
              <span className="hidden sm:inline">Kulüp Sitesi</span>
            </Link>
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              onClick={handleLogout}
              className="k-buton k-buton--kirmizi shrink-0"
            >
              Çıkış Yap
            </motion.button>
          </div>
        </motion.div>

        <Sira className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <SiraOgesi>
            <motion.button
              whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
              whileTap={azaltilmis ? undefined : { scale: 0.98 }}
              transition={SPRING.yumusak}
              type="button"
              onClick={() => setActiveTab("kartim")}
              className="w-full text-left k-artik k-kart p-5 flex items-center justify-between cursor-pointer"
            >
              <div>
                <span className="k-koz text-koz block">Beceri Puanı</span>
                <Metrik className="text-2xl sm:text-3xl font-black text-[var(--brand-ink)] mt-1">
                  {Number(player.skill_points ?? 20)}{" "}
                  <span className="text-xs font-extrabold text-[var(--text-secondary)]">
                    Puan
                  </span>
                </Metrik>
              </div>
              <span className="k-etiket k-etiket--lacivert">
                Kartı Geliştir →
              </span>
            </motion.button>
          </SiraOgesi>

          <SiraOgesi>
            <motion.button
              whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
              whileTap={azaltilmis ? undefined : { scale: 0.98 }}
              transition={SPRING.yumusak}
              type="button"
              onClick={() => setActiveTab("qr")}
              className="w-full text-left k-artik k-kart p-5 flex items-center justify-between cursor-pointer"
            >
              <div>
                <span className="k-koz text-koz block">QR Katılım</span>
                <Metrik className="text-2xl sm:text-3xl font-black text-[var(--text-primary)] mt-1">
                  {playerAttendedCount}{" "}
                  <span className="text-xs font-extrabold text-[var(--text-secondary)]">
                    Oturum
                  </span>
                </Metrik>
              </div>
              <span className="k-etiket k-etiket--basari">Yoklama →</span>
            </motion.button>
          </SiraOgesi>

          <SiraOgesi>
            <motion.button
              whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
              whileTap={azaltilmis ? undefined : { scale: 0.98 }}
              transition={SPRING.yumusak}
              type="button"
              onClick={() => setActiveTab("aidat")}
              className="w-full text-left k-artik k-kart p-5 flex items-center justify-between cursor-pointer"
            >
              <div>
                {/* Etiket netliği (kullanıcı geri bildirimi 17.12.2026): sayı,
                    sporcunun ÖDENMEMİŞ aidat dönemlerinin adedidir. */}
                <span className="k-koz text-koz block">
                  Aidatlar — Ödenmemiş Dönem
                </span>
                <Metrik
                  className={`text-2xl sm:text-3xl font-black mt-1 ${
                    unpaidCount > 0
                      ? "text-[var(--brand-red)]"
                      : "text-emerald-600"
                  }`}
                >
                  {unpaidCount > 0 ? (
                    <>
                      Ödenmemiş: {unpaidCount}{" "}
                      <span className="text-xs font-extrabold text-[var(--text-secondary)]">
                        dönem
                      </span>
                    </>
                  ) : (
                    "Güncel"
                  )}
                </Metrik>
              </div>
              <span
                className={`k-etiket ${
                  unpaidCount > 0 ? "k-etiket--tehlike" : "k-etiket--basari"
                }`}
              >
                Detay →
              </span>
            </motion.button>
          </SiraOgesi>
        </Sira>

        {/* 🏆 ÖDÜLLERİM — mobil Ana Sayfa'daki birleşik ödül şeridinin web
            karşılığı: tek kompakt kart, yeni sekme yok (kullanıcı kararı). */}
        <PlayerRewardsSection
          welcomeClaimed={Boolean(
            (player as { welcome_bonus_claimed?: boolean | null })
              .welcome_bonus_claimed
          )}
          onClaimed={() => void loadPlayerData(player.id)}
        />

        {/* PUAN DURUMU — kullanıcı isteği 17.12.2026: "Puan durumu ve fikstürü
            nerede görecez? Sporcu kısmına da ekle." Hesap byte-identical
            lib/puan-durumu.ts'te; fikstürün kendisi /fikstur'da (kopyalanmaz). */}
        <PlayerPuanDurumuSection
          playerAgeGroup={player.age_group}
          playerSecondaryAgeGroup={player.secondary_age_group}
        />

        <div className="k-artik p-2 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5">
          {tabs.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative px-3 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                  isActive
                    ? "text-white"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {isActive && !azaltilmis && (
                  <motion.span
                    layoutId="sporcu-sekme-pil"
                    transition={SPRING.yumusak}
                    className="absolute inset-0 rounded-xl bg-gradient-to-r from-[var(--brand-navy)] to-[var(--brand-red)] shadow-xs"
                  />
                )}
                {isActive && azaltilmis && (
                  <span className="absolute inset-0 rounded-xl bg-gradient-to-r from-[var(--brand-navy)] to-[var(--brand-red)]" />
                )}
                <span className="relative z-10 truncate">{item.label}</span>
                {typeof item.badge === "number" && (
                  <span
                    className={`relative z-10 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none ${
                      isActive
                        ? "bg-white/20 text-white"
                        : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <AnimatePresence>
          {feedback && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: EASE.yumusak }}
              className="p-3.5 rounded-2xl bg-[var(--status-success-bg)] border border-[var(--status-success-text)]/25 text-[var(--status-success-text)] text-xs font-extrabold flex items-center justify-between"
            >
              <span>{feedback}</span>
              <button
                type="button"
                onClick={() => setFeedback("")}
                className="underline ml-3 cursor-pointer"
              >
                Kapat
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab}
            variants={sekmeGecis(yon)}
            initial={azaltilmis ? false : "initial"}
            animate="animate"
            exit={azaltilmis ? undefined : "exit"}
          >
            {activeTab === "kartim" && (
              <PlayerCardSection
                player={player}
                onPlayerUpdated={(updated: Player) =>
                  setPlayer((prev) =>
                    prev ? { ...prev, ...updated } : (updated as SporcuProfile)
                  )
                }
                onFeedback={setFeedback}
              />
            )}

            {activeTab === "siralama" && (
              <PlayerRankingBadge playerId={player.id} showFullLeaderboard />
            )}

            {activeTab === "tahmin" && (
              <MatchPredictionCard
                playerId={player.id}
                playerAgeGroup={player.age_group}
                currentSkillPoints={Number(player.skill_points ?? 0)}
                onRewardClaimed={() => {
                  void loadPlayerData(player.id);
                }}
              />
            )}

            {activeTab === "qr" && (
              <PlayerQrTab
                player={player}
                allSessions={sessions}
                attendances={attendances}
                setAttendances={setAttendances}
                teamPlayers={teamPlayers}
                playerAttendedCount={playerAttendedCount}
              />
            )}

            {activeTab === "program" && (
              <PlayerProgramTab trainings={playerTrainings} tasks={playerTasks} />
            )}

            {activeTab === "malzeme" && (
              <PlayerEquipmentTab
                equipmentLogs={equipmentLogs}
                jerseySets={jerseySets}
                stockItems={stockItems}
              />
            )}

            {activeTab === "aidat" && (
              <PlayerDuesTab
                dueItems={dueDisplayItems}
                overdueCount={unpaidCount}
              />
            )}

            {activeTab === "profil" && (
              <PlayerProfileTab
                player={player}
                setPlayer={
                  setPlayer as React.Dispatch<React.SetStateAction<Player | null>>
                }
                overdueCount={unpaidCount}
                currentMonthItem={currentMonthItem}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}