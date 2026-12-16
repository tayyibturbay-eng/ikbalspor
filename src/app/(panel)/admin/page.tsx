"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { SPRING, sekmeGecis } from "@/lib/motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeAllClubTables } from "@/lib/club-sync";
import { isPendingStatus } from "@/lib/membership-status";
import { Sira, SiraOgesi } from "@/components/ikbal/Motion";
import {
  ActivityLog,
  Coach,
  Due,
  MembershipRequest,
  Player,
  PrayerAttendance,
  PrayerSession,
  TaskAssignment,
  Training,
  UserRole,
} from "@/types/club";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { OnaySaglayici } from "@/components/ui/OnayDialog";

/**
 * 14 yönetim sekmesi artık LAZY yükleniyor (next/dynamic, ssr:false): açılışta
 * yalnız oturum + aktif sekme bundle'ı iner; antrenör paneli InventoryManager
 * veya qrcode.react indirmez. Yükleme sırasında AdminShellSkeleton deseniyle
 * uyumlu bir iskelet gösterilir. (Login ekranı ilk izlenim olduğu için statik kaldı.)
 */
const tabYukleyici = () => <TabYukleniyorIskeleti />;

const PlayersTab = dynamic(
  () => import("@/components/admin/PlayersTab").then((m) => ({ default: m.PlayersTab })),
  { ssr: false, loading: tabYukleyici }
);
const RequestsTab = dynamic(
  () => import("@/components/admin/RequestsTab").then((m) => ({ default: m.RequestsTab })),
  { ssr: false, loading: tabYukleyici }
);
const TrainingsTab = dynamic(
  () => import("@/components/admin/TrainingsTab").then((m) => ({ default: m.TrainingsTab })),
  { ssr: false, loading: tabYukleyici }
);
const DuesTab = dynamic(
  () => import("@/components/admin/DuesTab").then((m) => ({ default: m.DuesTab })),
  { ssr: false, loading: tabYukleyici }
);
const InventoryManager = dynamic(
  () =>
    import("@/components/admin/inventory/InventoryManager").then((m) => ({
      default: m.InventoryManager,
    })),
  { ssr: false, loading: tabYukleyici }
);
const TasksTab = dynamic(
  () => import("@/components/admin/TasksTab").then((m) => ({ default: m.TasksTab })),
  { ssr: false, loading: tabYukleyici }
);
const MatchResultsTab = dynamic(
  () =>
    import("@/components/admin/MatchResultsTab").then((m) => ({
      default: m.MatchResultsTab,
    })),
  { ssr: false, loading: tabYukleyici }
);
const NotificationsTab = dynamic(
  () =>
    import("@/components/admin/NotificationsTab").then((m) => ({
      default: m.NotificationsTab,
    })),
  { ssr: false, loading: tabYukleyici }
);
const MediaTab = dynamic(
  () => import("@/components/admin/MediaTab").then((m) => ({ default: m.MediaTab })),
  { ssr: false, loading: tabYukleyici }
);
const QrAttendanceTab = dynamic(
  () =>
    import("@/components/admin/QrAttendanceTab").then((m) => ({
      default: m.QrAttendanceTab,
    })),
  { ssr: false, loading: tabYukleyici }
);
const CoachesTab = dynamic(
  () => import("@/components/admin/CoachesTab").then((m) => ({ default: m.CoachesTab })),
  { ssr: false, loading: tabYukleyici }
);
const SponsorsTab = dynamic(
  () => import("@/components/admin/SponsorsTab").then((m) => ({ default: m.SponsorsTab })),
  { ssr: false, loading: tabYukleyici }
);
const DocumentsTab = dynamic(
  () =>
    import("@/components/admin/DocumentsTab").then((m) => ({
      default: m.DocumentsTab,
    })),
  { ssr: false, loading: tabYukleyici }
);
const ActivityLogsTab = dynamic(
  () =>
    import("@/components/admin/ActivityLogsTab").then((m) => ({
      default: m.ActivityLogsTab,
    })),
  { ssr: false, loading: tabYukleyici }
);

const supabase = createClient();
const ADMIN_TAB_KEY = "ikbal_admin_tab";

type AdminTab =
  | "oyuncular"
  | "talepler"
  | "antrenmanlar"
  | "aidat"
  | "envanter"
  | "gorevler"
  | "mac_sonucu"
  | "bildirim"
  | "medya"
  | "namaz"
  | "antrenorler"
  | "sponsors"
  | "belgeler"
  | "islemler";

const VALID_ADMIN_TABS: AdminTab[] = [
  "oyuncular",
  "talepler",
  "antrenmanlar",
  "aidat",
  "envanter",
  "gorevler",
  "mac_sonucu",
  "bildirim",
  "medya",
  "namaz",
  "antrenorler",
  "sponsors",
  "belgeler",
  "islemler",
];

function getSavedAdminTab(): AdminTab | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = localStorage.getItem(ADMIN_TAB_KEY) as AdminTab | null;
    if (saved && VALID_ADMIN_TABS.includes(saved)) {
      return saved;
    }
  } catch {
    // yoksay
  }
  return null;
}

/** Derin bağlantı: /admin?sekme=aidat (sekme artık URL'de yaşıyor). */
function getTabFromUrl(): AdminTab | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = new URLSearchParams(window.location.search).get(
      "sekme"
    ) as AdminTab | null;
    if (raw && VALID_ADMIN_TABS.includes(raw)) return raw;
  } catch {
    // yoksay
  }
  return null;
}

/** Öncelik: URL parametresi → localStorage yedeği → null (varsayılan). */
function getInitialAdminTab(): AdminTab | null {
  return getTabFromUrl() ?? getSavedAdminTab();
}

function AdminShellSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-5 animate-pulse">
        <div className="h-24 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-20 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
            />
          ))}
        </div>
        <div className="h-24 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
        <div className="h-80 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
      </div>
    </div>
  );
}

/** next/dynamic sekmeleri yüklenirken AdminShellSkeleton deseniyle uyumlu iskelet. */
function TabYukleniyorIskeleti() {
  return (
    <div
      className="space-y-4 animate-pulse"
      role="status"
      aria-label="Sekme yükleniyor"
    >
      <div className="h-20 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            className="h-24 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
          />
        ))}
      </div>
      <div className="h-80 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
    </div>
  );
}

type SekmeOgesi = {
  id: AdminTab;
  label: string;
  count?: number;
  highlight?: boolean;
};

/**
 * Üst menü tek satıra sığsın diye ikinci grubun (Bildirim, Medya, QR Yoklama,
 * Antrenörler, Sponsorlar, Belge Merkezi, Son İşlemler) toplandığı açılır menü.
 * Dışarı tıklama / Escape ile kapanır; ok tuşlarıyla gezinilir (button + aria-expanded).
 */
function DahaFazlaMenu({
  items,
  aktifId,
  onSelect,
}: {
  items: SekmeOgesi[];
  aktifId: AdminTab;
  onSelect: (id: AdminTab) => void;
}) {
  const [acik, setAcik] = useState(false);
  const azaltilmis = useReducedMotion();
  const kutuRef = useRef<HTMLDivElement | null>(null);
  const dugmeRef = useRef<HTMLButtonElement | null>(null);
  const satirlarRef = useRef<Array<HTMLButtonElement | null>>([]);

  const aktifIkincil = items.some((t) => t.id === aktifId);
  const uyariRozeti = items.find(
    (t) => t.highlight && typeof t.count === "number" && t.count > 0
  );

  useEffect(() => {
    if (!acik) return;
    const focusTimer = window.setTimeout(
      () => satirlarRef.current[0]?.focus(),
      0
    );
    function disariTik(e: MouseEvent) {
      if (kutuRef.current && !kutuRef.current.contains(e.target as Node)) {
        setAcik(false);
      }
    }
    function klavye(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setAcik(false);
        dugmeRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", disariTik);
    window.addEventListener("keydown", klavye);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("mousedown", disariTik);
      window.removeEventListener("keydown", klavye);
    };
  }, [acik]);

  function okYonlendir(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const satirlar = satirlarRef.current.filter(
      (el): el is HTMLButtonElement => Boolean(el)
    );
    if (satirlar.length === 0) return;
    const mevcut = satirlar.indexOf(e.currentTarget);
    const sonraki =
      e.key === "ArrowDown"
        ? (mevcut + 1) % satirlar.length
        : (mevcut - 1 + satirlar.length) % satirlar.length;
    satirlar[sonraki]?.focus();
  }

  return (
    <div ref={kutuRef} className="relative shrink-0">
      <motion.button
        whileTap={{ scale: 0.97 }}
        ref={dugmeRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={acik}
        onClick={() => setAcik((v) => !v)}
        className={`relative inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition-colors cursor-pointer ${
          aktifIkincil
            ? "bg-gradient-to-r from-[var(--brand-navy)] to-[var(--brand-red)] text-white shadow-sm"
            : acik
            ? "bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-strong)]"
            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
        }`}
      >
        <span>Daha fazla</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`transition-transform duration-200 ${
            acik ? "rotate-180" : ""
          }`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
        {uyariRozeti && !aktifIkincil && (
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none tabular-nums bg-[var(--brand-red)] text-white">
            {uyariRozeti.count}
          </span>
        )}
        {aktifIkincil && uyariRozeti && (
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none tabular-nums bg-white/20 text-white">
            {uyariRozeti.count}
          </span>
        )}
      </motion.button>

      <AnimatePresence>
        {acik && (
          <motion.div
            role="menu"
            aria-label="Diğer yönetim sekmeleri"
            initial={azaltilmis ? false : { opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={azaltilmis ? undefined : { opacity: 0, y: 6, scale: 0.98 }}
            transition={SPRING.yumusak}
            className="absolute right-0 top-full mt-2 w-60 z-50 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl p-1.5 space-y-0.5"
          >
            {items.map((item, i) => {
              const active = item.id === aktifId;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    satirlarRef.current[i] = el;
                  }}
                  role="menuitem"
                  type="button"
                  onKeyDown={okYonlendir}
                  onClick={() => {
                    onSelect(item.id);
                    setAcik(false);
                    dugmeRef.current?.focus();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left text-xs font-extrabold cursor-pointer transition-colors ${
                    active
                      ? "bg-gradient-to-r from-[var(--brand-navy)] to-[var(--brand-red)] text-white"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                  {typeof item.count === "number" && (
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none tabular-nums ${
                        active
                          ? "bg-white/20 text-white"
                          : item.highlight
                          ? "bg-[var(--brand-red)] text-white"
                          : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AdminPanel() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Derin bağlantı: ?sekme=aidat&sporcu=<id> — sporcu ID'si ilgili sekmelere iletilir.
  const sporcuParam = searchParams.get("sporcu");

  const [role, setRole] = useState<UserRole>("none");
  const [adminName, setAdminName] = useState("");
  const [activeCoach, setActiveCoach] = useState<Coach | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [tab, setTabState] = useState<AdminTab>("oyuncular");
  const [feedback, setFeedback] = useState("");
  const azaltilmis = useReducedMotion();
  const [yon, setYon] = useState(1);

  const [players, setPlayers] = useState<Player[]>([]);
  const [requests, setRequests] = useState<MembershipRequest[]>([]);
  const [dues, setDues] = useState<Due[]>([]);
  const [tasks, setTasks] = useState<TaskAssignment[]>([]);
  const [sessions, setSessions] = useState<PrayerSession[]>([]);
  const [attendance, setAttendance] = useState<PrayerAttendance[]>([]);
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [trainings, setTrainings] = useState<Training[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [monthlyFee, setMonthlyFee] = useState("500");

  function setTab(nextTab: AdminTab) {
    if (nextTab !== tab) {
      setYon(
        VALID_ADMIN_TABS.indexOf(nextTab) >= VALID_ADMIN_TABS.indexOf(tab)
          ? 1
          : -1
      );
    }
    setTabState(nextTab);
    try {
      // localStorage YEDEK olarak dolmaya devam eder (URL'suz eski akışlar).
      localStorage.setItem(ADMIN_TAB_KEY, nextTab);
    } catch {
      // yoksay
    }
    // Sekme durumu artık URL'de: paylaşılabilir/yenilenebilir derin bağlantı.
    try {
      const params = new URLSearchParams(searchParams.toString());
      params.set("sekme", nextTab);
      router.replace(`${pathname || "/admin"}?${params.toString()}`, {
        scroll: false,
      });
    } catch {
      // yoksay — URL senkronu konfor amaçlı, akışı bozmamalı
    }
  }

  // Dışarıdan gelen URL değişiklikleri (geri/ileri tuşu, elle değiştirilen
  // ?sekme=) sekmeye yansıtılır.
  useEffect(() => {
    const urlTab = searchParams.get("sekme") as AdminTab | null;
    if (urlTab && VALID_ADMIN_TABS.includes(urlTab) && urlTab !== tab) {
      setYon(
        VALID_ADMIN_TABS.indexOf(urlTab) >= VALID_ADMIN_TABS.indexOf(tab)
          ? 1
          : -1
      );
      setTabState(urlTab);
      try {
        localStorage.setItem(ADMIN_TAB_KEY, urlTab);
      } catch {
        // yoksay
      }
    }
  }, [searchParams, tab]);

  const refreshPlayers = useCallback(async () => {
    const { data } = await supabase
      .from("players")
      .select("*")
      .order("birth_date", { ascending: true, nullsFirst: false });
    if (data) setPlayers(data as Player[]);
  }, []);

  const refreshTrainings = useCallback(async () => {
    const { data } = await supabase
      .from("trainings")
      .select("*")
      .order("created_at", { ascending: false });
    if (data) setTrainings(data as Training[]);
  }, []);

  const refreshTasks = useCallback(async () => {
    const { data } = await supabase
      .from("tasks_assignments")
      .select("*")
      .order("event_date", { ascending: true });
    if (data) setTasks(data as TaskAssignment[]);
  }, []);

  const refreshDues = useCallback(async () => {
    const { data } = await supabase
      .from("dues")
      .select("*")
      .order("created_at", { ascending: false });
    if (data) setDues(data as Due[]);
  }, []);

  const refreshQr = useCallback(async () => {
    const [s, a] = await Promise.all([
      supabase
        .from("prayer_sessions")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase.from("prayer_attendance").select("*"),
    ]);
    if (s.data) setSessions(s.data as PrayerSession[]);
    if (a.data) setAttendance(a.data as PrayerAttendance[]);
  }, []);

  const refreshCoaches = useCallback(async () => {
    const { data } = await supabase
      .from("coaches")
      .select("*")
      .order("full_name");
    if (data) setCoaches(data as Coach[]);
  }, []);

  const refreshLogs = useCallback(async () => {
    const { data } = await supabase
      .from("activity_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (data) setLogs(data as ActivityLog[]);
  }, []);

  const loadAll = useCallback(async () => {
    const [p, r, d, t, s, a, c, tr, lg, st] = await Promise.all([
      supabase
        .from("players")
        .select("*")
        .order("birth_date", { ascending: true, nullsFirst: false }),
      supabase
        .from("membership_requests")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase.from("dues").select("*").order("created_at", { ascending: false }),
      supabase
        .from("tasks_assignments")
        .select("*")
        .order("event_date", { ascending: true }),
      supabase
        .from("prayer_sessions")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase.from("prayer_attendance").select("*"),
      supabase.from("coaches").select("*").order("full_name"),
      supabase
        .from("trainings")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("activity_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("club_settings")
        .select("*")
        .eq("key", "monthly_fee")
        .maybeSingle(),
    ]);
    if (p.data) setPlayers(p.data as Player[]);
    if (r.data) setRequests(r.data as MembershipRequest[]);
    if (d.data) setDues(d.data as Due[]);
    if (t.data) setTasks(t.data as TaskAssignment[]);
    if (s.data) setSessions(s.data as PrayerSession[]);
    if (a.data) setAttendance(a.data as PrayerAttendance[]);
    if (c.data) setCoaches(c.data as Coach[]);
    if (tr.data) setTrainings(tr.data as Training[]);
    if (lg.data) setLogs(lg.data as ActivityLog[]);
    if (st.data?.value) setMonthlyFee(String(st.data.value));
  }, []);

  useEffect(() => {
    let active = true;

    const initAuthAndData = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!active) return;

        const savedTab = getInitialAdminTab();

        if (data.session) {
          setRole("admin");
          setAdminName(
            (data.session.user.user_metadata?.full_name as string) ||
              data.session.user.email ||
              ""
          );
          if (savedTab) {
            setTabState(savedTab);
          }
          await loadAll();
        } else {
          const savedCoach =
            typeof window !== "undefined"
              ? localStorage.getItem("ikbal_coach")
              : null;
          if (savedCoach) {
            try {
              const parsedCoach = JSON.parse(savedCoach) as Coach;
              setActiveCoach(parsedCoach);
              setRole("coach");
              setTabState(savedTab || "antrenmanlar");
              await loadAll();
            } catch {
              localStorage.removeItem("ikbal_coach");
            }
          }
        }
      } finally {
        if (active) setCheckingAuth(false);
      }
    };

    void initAuthAndData();

    return () => {
      active = false;
    };
  }, [loadAll]);

  useEffect(() => {
    if (role === "none") return;
    return subscribeAllClubTables(
      supabase,
      () => {
        void loadAll();
      },
      `web-admin-${role}`
    );
  }, [role, loadAll]);

  async function logActivity(action: string, details: string) {
    const actor =
      role === "admin"
        ? adminName || "Yönetici"
        : role === "coach" && activeCoach
        ? `Antrenör (${activeCoach.full_name})`
        : "Sistem";
    await supabase.from("activity_logs").insert({ actor, action, details });
    await refreshLogs();
  }

  async function handleLogout() {
    try {
      await supabase.auth.signOut();
    } catch {
      // yoksay
    }
    try {
      localStorage.removeItem("ikbal_coach");
      localStorage.removeItem(ADMIN_TAB_KEY);
    } catch {
      // yoksay
    }
    fetch("/api/auth/pin-login", { method: "DELETE" }).catch(() => {});
    setRole("none");
    setAdminName("");
    setActiveCoach(null);
    window.dispatchEvent(new Event("ikbal-auth-changed"));
  }

  if (checkingAuth) {
    return <AdminShellSkeleton />;
  }

  if (role === "none") {
    return (
      <AdminLogin
        onAdminSuccess={async (name) => {
          setRole("admin");
          setAdminName(name);
          setTab(getInitialAdminTab() || "oyuncular");
          await loadAll();
        }}
        onCoachSuccess={async (coach) => {
          setActiveCoach(coach);
          setRole("coach");
          setTab(getInitialAdminTab() || "antrenmanlar");
          await loadAll();
        }}
      />
    );
  }

  const pendingRequestsCount = requests.filter((r) =>
    isPendingStatus(r.status)
  ).length;

  const activeQrSessionsCount = sessions.filter((s) => s.is_active).length;

  const availableTabs: Array<{
    id: AdminTab;
    label: string;
    count?: number;
    highlight?: boolean;
  }> =
    role === "admin"
      ? [
          { id: "oyuncular", label: "Oyuncular", count: players.length },
          {
            id: "talepler",
            label: "Üyelik Talepleri",
            count: pendingRequestsCount,
            highlight: pendingRequestsCount > 0,
          },
          {
            id: "antrenmanlar",
            label: "Antrenmanlar",
            count: trainings.length,
          },
          { id: "gorevler", label: "Maç & Görevler", count: tasks.length },
          { id: "mac_sonucu", label: "Skor & Golcüler" },
          { id: "aidat", label: "Aidatlar" },
          { id: "envanter", label: "Forma & Ekipman" },
          {
            id: "namaz",
            label: "QR Yoklama",
            count: activeQrSessionsCount || undefined,
            highlight: activeQrSessionsCount > 0,
          },
          { id: "bildirim", label: "Bildirim Gönder" },
          { id: "medya", label: "Medya" },
          { id: "antrenorler", label: "Antrenörler", count: coaches.length },
          { id: "sponsors", label: "Sponsorlar" },
          { id: "belgeler", label: "Belge Merkezi" },
        ]
      : [
          {
            id: "antrenmanlar",
            label: "Antrenmanlar",
            count: trainings.length,
          },
          { id: "oyuncular", label: "Oyuncular", count: players.length },
          { id: "gorevler", label: "Maç & Görevler", count: tasks.length },
          { id: "mac_sonucu", label: "Skor & Golcüler" },
          { id: "bildirim", label: "Bildirim Gönder" },
          { id: "medya", label: "Medya" },
          {
            id: "namaz",
            label: "QR Yoklama",
            count: activeQrSessionsCount || undefined,
            highlight: activeQrSessionsCount > 0,
          },
        ];

  // Menü iki parçalı: en sık kullanılanlar açıkta, kalanlar "Daha fazla"da.
  // Sekme İD'leri ve VALID_ADMIN_TABS AYNEN korunur (localStorage uyumu).
  const birincilKume: AdminTab[] =
    role === "admin"
      ? [
          "oyuncular",
          "talepler",
          "antrenmanlar",
          "gorevler",
          "mac_sonucu",
          "aidat",
          "envanter",
        ]
      : ["antrenmanlar", "oyuncular", "gorevler", "mac_sonucu"];
  const birincilSekmeler = availableTabs.filter((t) =>
    birincilKume.includes(t.id)
  );
  const ikincilSekmeler: SekmeOgesi[] = availableTabs.filter(
    (t) => !birincilKume.includes(t.id)
  );

  return (
    <OnaySaglayici>
      <div className="min-h-screen bg-[var(--bg-canvas)] pb-16 text-[var(--text-primary)] transition-colors">
        <div className="max-w-7xl mx-auto px-4 pt-5 space-y-5 page-transition">
          <div className="k-sahne rounded-3xl text-white px-5 py-4 shadow-md border border-white/15 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-black uppercase tracking-wider">
                  {role === "admin" ? "Yönetim" : "Teknik Ekip"}
                </span>
                <h1 className="text-base sm:text-xl font-black truncate">
                  {role === "admin"
                    ? `Çorum İkbal Spor Kulübü — Yönetici Paneli${
                        adminName ? ` (${adminName})` : ""
                      }`
                    : `Antrenör Paneli (${activeCoach?.full_name})`}
                </h1>
              </div>
              <p className="text-xs text-slate-300 truncate mt-1">
                {role === "coach"
                  ? "Oyuncuları yaş grubuna göre görüntüleyebilir, mevkilerini düzenleyebilir, antrenman ve maç ekleyebilirsiniz."
                  : "Tam Yetkili Kulüp Yönetimi (19+ yaş sadece Çorum Süper Amatör Ligi)"}
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {role === "admin" && (
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => setTab("islemler")}
                  className={`text-xs font-extrabold px-3.5 py-2 rounded-xl border cursor-pointer transition ${
                    tab === "islemler"
                      ? "bg-amber-400 text-[#0b2545] border-amber-300"
                      : "bg-white/10 hover:bg-white/20 text-white border-white/20"
                  }`}
                >
                  Son İşlemler
                </motion.button>
              )}
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 text-xs font-extrabold px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 transition"
              >
                <span>←</span>
                <span>Kulüp Sitesi</span>
              </Link>
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={handleLogout}
                className="bg-[var(--brand-red)] hover:bg-[var(--brand-red-hover)] text-white text-xs font-extrabold px-4 py-2 rounded-xl cursor-pointer transition"
              >
                Çıkış Yap
              </motion.button>
            </div>
          </div>

          <Sira className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
            <SiraOgesi>
              <motion.button
                whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                whileTap={azaltilmis ? undefined : { scale: 0.98 }}
                transition={SPRING.yumusak}
                type="button"
                onClick={() => setTab("oyuncular")}
                className="w-full text-left p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--brand-navy)] transition cursor-pointer shadow-xs"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  Kayıtlı Sporcu
                </div>
                <div className="text-2xl font-black text-[var(--text-primary)] mt-1">
                  {players.length}
                </div>
              </motion.button>
            </SiraOgesi>

            <SiraOgesi>
              {role === "admin" ? (
                <motion.button
                  whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                  whileTap={azaltilmis ? undefined : { scale: 0.98 }}
                  transition={SPRING.yumusak}
                  type="button"
                  onClick={() => setTab("talepler")}
                  className={`w-full text-left p-4 rounded-2xl border transition cursor-pointer shadow-xs ${
                    pendingRequestsCount > 0
                      ? "bg-[var(--status-warning-bg)]/50 border-[var(--status-warning-text)]/35"
                      : "bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                  }`}
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Bekleyen Başvuru
                  </div>
                  <div
                    className={`text-2xl font-black mt-1 ${
                      pendingRequestsCount > 0
                        ? "text-[var(--status-warning-text)]"
                        : "text-[var(--text-primary)]"
                    }`}
                  >
                    {pendingRequestsCount}
                  </div>
                </motion.button>
              ) : (
                <motion.button
                  whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                  whileTap={azaltilmis ? undefined : { scale: 0.98 }}
                  transition={SPRING.yumusak}
                  type="button"
                  onClick={() => setTab("antrenmanlar")}
                  className="w-full text-left p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--brand-navy)] transition cursor-pointer shadow-xs"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Antrenman Programı
                  </div>
                  <div className="text-2xl font-black text-[var(--text-primary)] mt-1">
                    {trainings.length}
                  </div>
                </motion.button>
              )}
            </SiraOgesi>

            <SiraOgesi>
              <motion.button
                whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                whileTap={azaltilmis ? undefined : { scale: 0.98 }}
                transition={SPRING.yumusak}
                type="button"
                onClick={() => setTab("gorevler")}
                className="w-full text-left p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--brand-navy)] transition cursor-pointer shadow-xs"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  Maç &amp; Görev Kaydı
                </div>
                <div className="text-2xl font-black text-[var(--text-primary)] mt-1">
                  {tasks.length}
                </div>
              </motion.button>
            </SiraOgesi>

            <SiraOgesi>
              <motion.button
                whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                whileTap={azaltilmis ? undefined : { scale: 0.98 }}
                transition={SPRING.yumusak}
                type="button"
                onClick={() => setTab("namaz")}
                className={`w-full text-left p-4 rounded-2xl border transition cursor-pointer shadow-xs ${
                  activeQrSessionsCount > 0
                    ? "bg-[var(--status-success-bg)]/55 border-[var(--status-success-text)]/35"
                    : "bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                }`}
              >
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  Aktif QR Oturumu
                </div>
                <div
                  className={`text-2xl font-black mt-1 ${
                    activeQrSessionsCount > 0
                      ? "text-[var(--status-success-text)]"
                      : "text-[var(--text-primary)]"
                  }`}
                >
                  {activeQrSessionsCount}
                </div>
              </motion.button>
            </SiraOgesi>
          </Sira>

          <AnimatePresence>
            {feedback && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="p-3.5 rounded-2xl bg-[var(--status-success-bg)] border border-[var(--status-success-text)]/25 text-[var(--status-success-text)] text-sm font-bold flex justify-between items-center"
              >
                <span>{feedback}</span>
                <button
                  type="button"
                  onClick={() => setFeedback("")}
                  className="text-xs font-extrabold underline ml-3 cursor-pointer"
                >
                  Kapat
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="bg-[var(--bg-surface)] p-2.5 rounded-2xl border border-[var(--border-subtle)] shadow-xs flex items-stretch gap-2">
            <div className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {birincilSekmeler.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative shrink-0 whitespace-nowrap px-3 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? "text-white"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]"
                  }`}
                >
                  {active && !azaltilmis && (
                    <motion.span
                      layoutId="admin-sekme-pil"
                      transition={SPRING.yumusak}
                      className="absolute inset-0 rounded-xl bg-gradient-to-r from-[var(--brand-navy)] to-[var(--brand-red)] shadow-sm"
                    />
                  )}
                  {active && azaltilmis && (
                    <span className="absolute inset-0 rounded-xl bg-gradient-to-r from-[var(--brand-navy)] to-[var(--brand-red)]" />
                  )}
                  <span className="relative z-10 truncate">{item.label}</span>
                  {typeof item.count === "number" && (
                    <span
                      className={`relative z-10 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none tabular-nums ${
                        active
                          ? "bg-white/20 text-white"
                          : item.highlight
                          ? "bg-[var(--brand-red)] text-white"
                          : "bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
              })}
            </div>
            {ikincilSekmeler.length > 0 && (
              <DahaFazlaMenu
                items={ikincilSekmeler}
                aktifId={tab}
                onSelect={(id) => setTab(id)}
              />
            )}
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              variants={sekmeGecis(yon)}
              initial={azaltilmis ? false : "initial"}
              animate="animate"
              exit={azaltilmis ? undefined : "exit"}
            >
              {tab === "oyuncular" && (
                <PlayersTab
                  role={role}
                  players={players}
                  setPlayers={setPlayers}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                  onRefreshPlayers={refreshPlayers}
                  initialPlayerId={sporcuParam || undefined}
                />
              )}

              {tab === "talepler" && role === "admin" && (
                <RequestsTab
                  requests={requests}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                  onRefresh={loadAll}
                />
              )}

              {tab === "antrenmanlar" && (
                <TrainingsTab
                  role={role}
                  adminName={adminName}
                  activeCoach={activeCoach}
                  players={players}
                  coaches={coaches}
                  trainings={trainings}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                  onRefreshTrainings={refreshTrainings}
                />
              )}

              {tab === "aidat" && role === "admin" && (
                <DuesTab
                  adminName={adminName}
                  players={players}
                  dues={dues}
                  setDues={setDues}
                  monthlyFee={monthlyFee}
                  setMonthlyFee={setMonthlyFee}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                  onRefreshDues={refreshDues}
                  initialPlayerId={sporcuParam || undefined}
                />
              )}

              {tab === "envanter" && role === "admin" && (
                <InventoryManager
                  players={players}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                />
              )}

              {tab === "gorevler" && (
                <TasksTab
                  role={role}
                  adminName={adminName}
                  activeCoach={activeCoach}
                  players={players}
                  tasks={tasks}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                  onRefreshTasks={refreshTasks}
                />
              )}

              {tab === "mac_sonucu" && (
                <MatchResultsTab
                  players={players}
                  tasks={tasks}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                />
              )}

              {tab === "bildirim" && (
                <NotificationsTab
                  role={role}
                  adminName={adminName}
                  activeCoach={activeCoach}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                />
              )}

              {tab === "medya" && (
                <MediaTab
                  role={role}
                  adminName={adminName}
                  activeCoach={activeCoach}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                />
              )}

              {tab === "namaz" && (
                <QrAttendanceTab
                  role={role}
                  players={players}
                  sessions={sessions}
                  attendance={attendance}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                  onRefreshQr={refreshQr}
                />
              )}

              {tab === "antrenorler" && role === "admin" && (
                <CoachesTab
                  coaches={coaches}
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                  onRefreshCoaches={refreshCoaches}
                />
              )}

              {tab === "sponsors" && role === "admin" && (
                <SponsorsTab
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                />
              )}

              {tab === "belgeler" && role === "admin" && (
                <DocumentsTab
                  onFeedback={setFeedback}
                  onLogActivity={logActivity}
                />
              )}

              {tab === "islemler" && role === "admin" && (
                <ActivityLogsTab logs={logs} onLogsChange={setLogs} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </OnaySaglayici>
  );
}

/**
 * useSearchParams kullanan içerik, Next'in statik prerender'ı için gerekli
 * Suspense sınırıyla sarılır; fallback admin iskeletidir.
 */
export default function AdminPage() {
  return (
    <Suspense fallback={<AdminShellSkeleton />}>
      <AdminPanel />
    </Suspense>
  );
}