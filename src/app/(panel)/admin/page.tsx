"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { SPRING, sekmeGecis } from "@/lib/motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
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
import {
  AdminNavIzgara,
  AdminNavSidebar,
  type AdminNavGrup,
} from "@/components/admin/AdminNav";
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

/**
 * K1: Denetim günlüğü yazması (logActivity) anon anahtarla doğrudan
 * PostgREST'e gitmek yerine /api/admin/record personel ucundan geçiyor
 * (AttendanceReport.tsx kanonik desen). E-posta ile giriş yapan yöneticinin
 * Supabase token'ı Bearer eklenir; antrenörün HttpOnly `ikbal_staff` çerezini
 * tarayıcı otomatik gönderir.
 */
async function personelBasliklari(): Promise<Record<string, string>> {
  const basliklar: Record<string, string> = { "Content-Type": "application/json" };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) basliklar.Authorization = `Bearer ${token}`;
  return basliklar;
}

async function adminYaz(params: {
  table: string;
  islem: "insert";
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

/**
 * K2 OKUMA GÖÇÜ (§c-2): anon anahtar prayer_sessions/prayer_attendance
 * SELECT'ini kaybettiğinde panel kabuğu (refreshQr + loadAll ve onların
 * beslediği "Aktif QR Oturumu" sayacı / QR sekmesi prop'ları) YALNIZ bu
 * uçtan beslenir — adminYaz'ın GET kardeşi. GET /api/admin/prayer-sessions
 * oturumları created_at desc döner; "sessions[0] = en yeni oturum"
 * varsayımı korunur. Varsayılan çağrı veriler + katilimlar'ı TEK yanıtta
 * getirir; eskiden iki ayrı supabase okuması olan tazeleme tek ağ turuna
 * iner. Filtreler: ?session_id=, ?gun=YYYY-AA-GG (bugünlük gerekmez).
 */
async function yoklamaOku(filtre?: {
  session_id?: string;
  gun?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  veriler: PrayerSession[];
  katilimlar: PrayerAttendance[];
}> {
  try {
    const q = new URLSearchParams();
    if (filtre?.session_id) q.set("session_id", filtre.session_id);
    if (filtre?.gun) q.set("gun", filtre.gun);
    const soru = q.toString();
    const res = await fetch(`/api/admin/prayer-sessions${soru ? `?${soru}` : ""}`, {
      headers: await personelBasliklari(),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      veriler?: PrayerSession[];
      katilimlar?: PrayerAttendance[];
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `Yoklama verisi okunamadı (HTTP ${res.status}).`,
        veriler: [],
        katilimlar: [],
      };
    }
    return {
      ok: true,
      veriler: data.veriler ?? [],
      katilimlar: data.katilimlar ?? [],
    };
  } catch {
    return {
      ok: false,
      error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.",
      veriler: [],
      katilimlar: [],
    };
  }
}

/**
 * K2 OKUMA GÖÇÜ (§c-1, §c-3, §c-4): FAZ 2 SQL'i (20261220190000_k2_select_
 * kilidi.sql) players, coaches ve membership_requests'tan anon SELECT'i de
 * revoke ettiğinde panel kabuğu (refreshPlayers/refreshCoaches + loadAll ve
 * onların beslediği kadro/talep/antrenör sayıları, RequestsTab prop akışı)
 * YALNIZ bu uçlardan beslenir — yoklamaOku'nun generikleşmiş GET hali
 * (adminYaz'ın kardeşi deseni). Yanıt: { ok, veriler, toplam?, ... }; sıra
 * uçların içinde hazır (players: birth_date artan nulls-son, coaches:
 * full_name artan, requests: created_at desc) — eski order() kalıplarının
 * birebir karşılığı.
 *
 * `unknown` cast gerekçesi (davranış DEĞİŞMEZ): uca taşımayan kolonlar eski
 * select("*")'te de yoktu — Player.player_pin ve Coach.pin FAZ 1.1'de
 * tablolardan DÜŞÜRÜLDÜ (PIN'ler artık *_credentials), nationality_status /
 * own_category_matches_count ise hem uçta hem eski okumada YOK. Tip
 * tanımlarında player_pin/pin hâlâ ZORUNLU durduğundan tip uydurmak yerine
 * satırlar bilinçli olarak unknown üzerinden geçirilir (bugüne kadar da
 * satırlarda bulunmuyorlardı; okuyucular undefined görüyordu, aynı durum
 * sürer). MembershipRequest'ta zorunlu kolon eksikliği yok — ucun
 * koşula bağlı düşürdüğü guardian_* tipte zaten opsiyonel. is_admin
 * migration'ı henüz koşmadıysa uç kolonu düşürür; Coach tipinde undefined =
 * yönetici sayılır (mevcut toleransın aynısı).
 */
async function panelOku<T>(
  yol: string,
  hataBasligi: string
): Promise<{ ok: boolean; error?: string; veriler: T[] }> {
  try {
    const res = await fetch(yol, { headers: await personelBasliklari() });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      veriler?: unknown[];
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `${hataBasligi} (HTTP ${res.status}).`,
        veriler: [],
      };
    }
    return { ok: true, veriler: (data.veriler ?? []) as unknown as T[] };
  } catch {
    return {
      ok: false,
      error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.",
      veriler: [],
    };
  }
}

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

/** Yalnız admin'in açabildiği sekmeler (coach'ın 7 sekmesi dışarıda kalır). */
const YALNIZ_ADMIN_SEKMELER: AdminTab[] = [
  "talepler",
  "aidat",
  "envanter",
  "antrenorler",
  "sponsors",
  "belgeler",
  "islemler",
];

/** Rol görünürlük kuralı — eski `tab === "..." && role === "admin"` ile birebir. */
function sekmeRoldeMi(t: AdminTab, role: UserRole): boolean {
  return role === "admin" || !YALNIZ_ADMIN_SEKMELER.includes(t);
}

/**
 * Tam tazelemeler (loadAll / refresh*) Supabase'den her çağrıda İÇERİK aynı
 * kalsa bile yeni nesnelerle döner; bu diziyi state'e yazmak mounted tüm
 * sekmelerin memo'larını geçersiz kılardı (memo churn). İçerik aynıysa eski
 * dizi kimliği korunur.
 * Güvenlik notu: anahtar sırası farklıysa (örn. realtime payload'ından
 * merge edilmiş satırlar) karşılaştırma "farklı" der ve yazım yine yapılır —
 * en kötü ihtimalle eski davranış sürer, asla bayat veriye düşmez.
 */
function diziAyniMi(
  prev: readonly unknown[],
  next: readonly unknown[]
): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  try {
    return JSON.stringify(prev) === JSON.stringify(next);
  } catch {
    return false;
  }
}

/**
 * "İçerik aynıysa eski kimliği koru" sarıcısı. Fonksiyonel güncelleyicilerle
 * de çalışır; iç fonksiyon her React güncelleyicisi gibi saf olmalıdır.
 */
function kimligiKoru<T>(
  base: Dispatch<SetStateAction<T[]>>
): Dispatch<SetStateAction<T[]>> {
  return (action) =>
    base((prev) => {
      const next =
        typeof action === "function"
          ? (action as (prev: T[]) => T[])(prev)
          : action;
      return diziAyniMi(prev, next) ? prev : next;
    });
}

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
 * Sekme navigasyonu dört anlamlı gruba ayrıldı: geniş ekranda sol dikey
 * sidebar (AdminNavSidebar), dar ekranda ikonlu ızgara (AdminNavIzgara) —
 * "Daha fazla" açılır menüsü yok, tüm sekmeler açıkta. Sekme İD'leri ve rol
 * görünürlüğü AYNEN korunur (yalnız dizilim değişti); bu tabloda listelenmeyen
 * bir sekme otomatik olarak "Diğer" grubuna düşer, böylece hiçbir sekme gizli
 * kalamaz.
 */
type SekmeGrubu = { baslik: string; sekmeler: AdminTab[] };

const SEKME_GRUPLARI: SekmeGrubu[] = [
  {
    baslik: "Kulüp",
    sekmeler: ["talepler", "antrenorler", "sponsors", "belgeler"],
  },
  {
    baslik: "Saha",
    sekmeler: ["oyuncular", "antrenmanlar", "gorevler", "mac_sonucu", "namaz"],
  },
  { baslik: "Mali", sekmeler: ["aidat", "envanter"] },
  { baslik: "İletişim", sekmeler: ["bildirim", "medya", "islemler"] },
];

/** Dar ekrandaki ikonlu ızgara hücreleri için kısaltılmış sekme etiketleri. */
const KISA_ETIKET: Record<AdminTab, string> = {
  oyuncular: "Oyuncular",
  talepler: "Talepler",
  antrenmanlar: "Antrenmanlar",
  aidat: "Aidatlar",
  envanter: "Ekipman",
  gorevler: "Maç & Görev",
  mac_sonucu: "Skor",
  bildirim: "Bildirim",
  medya: "Medya",
  namaz: "Yoklama",
  antrenorler: "Antrenörler",
  sponsors: "Sponsorlar",
  belgeler: "Belgeler",
  islemler: "İşlemler",
};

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
  // 17.12 UX denetimi: panel bildirimi ekranda SONSUZA dek kalıyordu (sekme
  // değişimlerinde bile) — 6 sn sonra kendiliğinden silinir; hata mesajları
  // artık kırmızı çizilir (eskiden her şey yeşil "başarılı" görünüyordu).
  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(""), 6000);
    return () => clearTimeout(t);
  }, [feedback]);
  const azaltilmis = useReducedMotion();
  const [yon, setYon] = useState(1);

  const [players, setPlayersHam] = useState<Player[]>([]);
  const [requests, setRequestsHam] = useState<MembershipRequest[]>([]);
  const [dues, setDuesHam] = useState<Due[]>([]);
  const [tasks, setTasksHam] = useState<TaskAssignment[]>([]);
  const [sessions, setSessionsHam] = useState<PrayerSession[]>([]);
  const [attendance, setAttendanceHam] = useState<PrayerAttendance[]>([]);
  const [coaches, setCoachesHam] = useState<Coach[]>([]);
  const [trainings, setTrainingsHam] = useState<Training[]>([]);
  const [logs, setLogsHam] = useState<ActivityLog[]>([]);
  const [monthlyFee, setMonthlyFee] = useState("500");

  // MEMO CHURN FIX: tüm yazımlar (loadAll/refresh*, realtime merge ve çocuk
  // sekmelere geçen setPlayers/setDues/onLogsChange prop'ları) kimlik
  // koruyucu sarıcıdan geçer — içerik aynıysa eski dizi kimliği korunur ve
  // mounted sekmelerin memo/effect'leri boşuna yeniden hesaplanmaz.
  // Tüketici denetimi: Çocuklardaki [players]/[dues]/[attendance] bağımlı
  // effect'ler ya saf memo ya ref korumalı tek seferlik derleme. Kimliğe
  // bilinçli dayanan tek yer olan MatchResultsTab'in [tasks] effect'i
  // kaldırıldı — skorlar artık kendi match_results realtime aboneliğinden.
  const setPlayers = useMemo(() => kimligiKoru(setPlayersHam), [setPlayersHam]);
  const setRequests = useMemo(
    () => kimligiKoru(setRequestsHam),
    [setRequestsHam]
  );
  const setDues = useMemo(() => kimligiKoru(setDuesHam), [setDuesHam]);
  const setTasks = useMemo(() => kimligiKoru(setTasksHam), [setTasksHam]);
  const setSessions = useMemo(
    () => kimligiKoru(setSessionsHam),
    [setSessionsHam]
  );
  const setAttendance = useMemo(
    () => kimligiKoru(setAttendanceHam),
    [setAttendanceHam]
  );
  const setCoaches = useMemo(() => kimligiKoru(setCoachesHam), [setCoachesHam]);
  const setTrainings = useMemo(
    () => kimligiKoru(setTrainingsHam),
    [setTrainingsHam]
  );
  const setLogs = useMemo(() => kimligiKoru(setLogsHam), [setLogsHam]);

  // KEEP-ALIVE: bir kez açılan sekme unmount edilmez, `hidden` sınıfıyla
  // gizlenir (bkz. sekme render bloğu). Bu liste ziyaret edilen sekmeleri tutar.
  const [ziyaretEdilenler, setZiyaretEdilenler] = useState<Set<AdminTab>>(
    () => new Set<AdminTab>()
  );
  // Panelin AçILIŞINDA görünen ilk sekme sayfa geçişinin parçasıdır ve giriş
  // animasyonu oynatmaz (eski AnimatePresence initial={false} davranışı);
  // SONRADAN ilk kez açılan sekmeler ilk mount'larında animasyon oynatır.
  const [sekmeIlkAcilis, setSekmeIlkAcilis] = useState(true);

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

  // KEEP-ALIVE listesi: aktif olan her sekme ziyaret edilmiş sayılır ve
  // mounted kalır. Auth/login ekranındayken işaretlemeyiz: ?sekme=aidat ile
  // açılan bir antrenör asla görmediği "oyuncular" sekmesini arka planda
  // mount etmez. Sekme değişim render'ında yeni sekme zaten t === tab ile
  // çizilir; bu liste yalnız eski sekmenin hayatta kalmasını sağlar.
  useEffect(() => {
    if (checkingAuth || role === "none") return;
    setZiyaretEdilenler((prev) =>
      prev.has(tab) ? prev : new Set(prev).add(tab)
    );
  }, [tab, checkingAuth, role]);

  // İlk sekme commit EDİLDİKTEN sonra bayrak düşer: mount'ta initial=false
  // ile çizilen ilk sekme animasyon oynatmaz, sonraki sekmeler oynatır.
  useEffect(() => {
    if (checkingAuth || role === "none") return;
    setSekmeIlkAcilis(false);
  }, [checkingAuth, role]);

  // K2 (§c-3): players anon SELECT'i FAZ 2'de kapandı — kadro YALNIZ
  // GET /api/admin/players ucundan gelir. Uç panelin sırasını korur
  // (birth_date artan, boşlar en son — route.ts order'ı) ve tam satır döner:
  // parent_phone/birth_date/license_no/tff_kisi_id/bound_device_id dahil
  // (DuesTab'ın CSV'si parent_phone'yu bu prop'tan yiyor; view YETMEZ).
  const refreshPlayers = useCallback(async () => {
    const sonuc = await panelOku<Player>(
      "/api/admin/players",
      "Kadro okunamadı"
    );
    if (sonuc.ok) setPlayers(sonuc.veriler); // hata → state'e dokunma (eski `if (data)` gibi)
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

  // Eskiden "prayer_attendance select(*)" filtresizdi; payload tüm gün
  // büyüyordu. Sekme yalnız gösterilen oturumun (aktif; yoksa en yeni)
  // katılımlarını kullanıyor.
  // K2: İki sıralı anon okuma (prayer_sessions + .in("session_id", ...)) tek
  // uç çağrısına indi: GET /api/admin/prayer-sessions oturumları created_at
  // desc (list[0]=en yeni) ve katılımları birlikte döner; "yalnız ilgili
  // oturumlar" filtresi (.in kalıbının karşılığı) istemcide uygulanır. Uç
  // katılımları checked_in_at desc + 5000 ile sınırlar — canlı oturumun
  // satırları en yeniler olduğundan sekmenin gösterdiği küme pratikte
  // kesilmez. (Tek tur eski iki turdan hafiftir; ?detay=yok + ?session_id
  // iki tura çıkar, tercih edilmedi.)
  const refreshQr = useCallback(async () => {
    const sonuc = await yoklamaOku();
    if (!sonuc.ok) return; // hata → state'e dokunma (eski davranış gibi)
    const list = sonuc.veriler;
    setSessions(list);
    const activeIds = list.filter((s) => s.is_active).map((s) => s.id);
    const relevantIds = activeIds.length
      ? activeIds
      : list.slice(0, 1).map((s) => s.id);
    if (relevantIds.length === 0) {
      setAttendance([]);
      return;
    }
    const ilgili = new Set(relevantIds);
    setAttendance(sonuc.katilimlar.filter((a) => ilgili.has(a.session_id)));
  }, []);

  // K2 (§c-4): coaches anon SELECT'i FAZ 2'de kapandı — GET
  // /api/admin/coaches, full_name artan sıra uçta hazır (eski .order'ın
  // karşılığı). is_admin migration'ı henüz koşmadıysa uç kolonu düşürür;
  // Coach tipinde undefined = yönetici sayılır — istemcide ek davranış gerekmez.
  const refreshCoaches = useCallback(async () => {
    const sonuc = await panelOku<Coach>(
      "/api/admin/coaches",
      "Antrenörler okunamadı"
    );
    if (sonuc.ok) setCoaches(sonuc.veriler);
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
    // K2 (FAZ 2, 20261220190000_k2_select_kilidi): players, coaches,
    // membership_requests ve prayer_*'nın anon SELECT'i kapanınca bu beş
    // select(*) yerini DÖRT uç çağrısına bıraktı — /api/admin/players
    // (birth_date artan, boşlar en son), /api/admin/requests (created_at
    // desc; RequestsTab'ın prop'u ve "Bekleyen Başvuru" rozeti bu state'ten
    // beslenmeye devam eder — RequestsTab'ın kendi göçü ayrı iş),
    // /api/admin/coaches (full_name artan) ve /api/admin/prayer-sessions
    // (created_at desc list[0]=en yeni + TÜM katılımlar tek yanıtta; "Aktif
    // QR Oturumu" sayacı da bu listeden hesaplanır). Sıralar uçların içinde
    // eski order()'larla birebir. dues, tasks_assignments, trainings,
    // activity_logs, club_settings K2 kapsamında DEĞİL — anon kalırlar
    // (revoke edilmiyorlar).
    const [p, r, d, t, y, c, tr, lg, st] = await Promise.all([
      panelOku<Player>("/api/admin/players", "Kadro okunamadı"),
      panelOku<MembershipRequest>("/api/admin/requests", "Talepler okunamadı"),
      supabase.from("dues").select("*").order("created_at", { ascending: false }),
      supabase
        .from("tasks_assignments")
        .select("*")
        .order("event_date", { ascending: true }),
      yoklamaOku(),
      panelOku<Coach>("/api/admin/coaches", "Antrenörler okunamadı"),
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
    if (p.ok) setPlayers(p.veriler);
    if (r.ok) setRequests(r.veriler);
    if (d.data) setDues(d.data as Due[]);
    if (t.data) setTasks(t.data as TaskAssignment[]);
    if (y.ok) {
      setSessions(y.veriler);
      setAttendance(y.katilimlar);
    }
    if (c.ok) setCoaches(c.veriler);
    if (tr.data) setTrainings(tr.data as Training[]);
    if (lg.data) setLogs(lg.data as ActivityLog[]);
    if (st.data?.value) setMonthlyFee(String(st.data.value));
  }, []);

  /**
   * Realtime gelen TEK satırları ilgili state'e yerleştirir (upsert/remove +
   * sıralı kalır). Eskiden 17 tablonun HERhangi birindeki HER satır 120 ms
   * sonra loadAll'un 10 sorgusunun tamamını yeniden attırıyordu; artık yalnız
   * değişen dilim güncellenir. Toplu değişiklik (bulkThreshold üstü) ve
   * bağlantı kopuşu onReload → loadAll'a düşer (sporcu sayfasındaki desen).
   */
  const applyAdminEvents = useCallback(
    (events: ClubTableEvent[]) => {
      const merge = <T extends { id: string }>(
        setter: Dispatch<SetStateAction<T[]>>,
        ups: Map<string, T>,
        dels: Set<string>,
        sort?: (a: T, b: T) => number,
        cap?: number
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
          return cap ? next.slice(0, cap) : next;
        });
      };
      const byCreatedDesc = (
        a: { created_at?: string | null },
        b: { created_at?: string | null }
      ) => String(b.created_at || "").localeCompare(String(a.created_at || ""));

      const playersUp = new Map<string, Player>();
      const playersDel = new Set<string>();
      const reqUp = new Map<string, MembershipRequest>();
      const reqDel = new Set<string>();
      const dueUp = new Map<string, Due>();
      const dueDel = new Set<string>();
      const taskUp = new Map<string, TaskAssignment>();
      const taskDel = new Set<string>();
      const sessUp = new Map<string, PrayerSession>();
      const sessDel = new Set<string>();
      const attUp = new Map<string, PrayerAttendance>();
      const attDel = new Set<string>();
      const coachUp = new Map<string, Coach>();
      const coachDel = new Set<string>();
      const trainUp = new Map<string, Training>();
      const trainDel = new Set<string>();
      const logUp = new Map<string, ActivityLog>();
      const logDel = new Set<string>();
      let monthlyFeePatch: string | null = null;
      let reloadSettings = false;
      let fullReload = false;

      for (const e of events) {
        const raw = (e.eventType === "DELETE" ? e.old : e.new) as Record<
          string,
          unknown
        > & { id?: string };
        const isDel = e.eventType === "DELETE";
        switch (e.table) {
          case "players":
            if (!raw?.id) fullReload = true;
            else if (isDel) playersDel.add(raw.id);
            else playersUp.set(raw.id, raw as unknown as Player);
            break;
          case "membership_requests":
            if (!raw?.id) fullReload = true;
            else if (isDel) reqDel.add(raw.id);
            else reqUp.set(raw.id, raw as unknown as MembershipRequest);
            break;
          case "dues":
            if (!raw?.id) fullReload = true;
            else if (isDel) dueDel.add(raw.id);
            else dueUp.set(raw.id, raw as unknown as Due);
            break;
          case "tasks_assignments":
            if (!raw?.id) fullReload = true;
            else if (isDel) taskDel.add(raw.id);
            else taskUp.set(raw.id, raw as unknown as TaskAssignment);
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
          case "coaches":
            if (!raw?.id) fullReload = true;
            else if (isDel) coachDel.add(raw.id);
            else coachUp.set(raw.id, raw as unknown as Coach);
            break;
          case "trainings":
            if (!raw?.id) fullReload = true;
            else if (isDel) trainDel.add(raw.id);
            else trainUp.set(raw.id, raw as unknown as Training);
            break;
          case "activity_logs":
            if (!raw?.id) fullReload = true;
            else if (isDel) logDel.add(raw.id);
            else logUp.set(raw.id, raw as unknown as ActivityLog);
            break;
          case "club_settings": {
            // DELETE'te old yalnız anahtar taşır; hangi anahtar olduğunu
            // bilemeyiz → muhafazakar tek ayar tazelemesi.
            if (isDel) {
              reloadSettings = true;
              break;
            }
            const key = String(e.new?.key || "");
            if (key !== "monthly_fee") break; // bu sayfayı beslemeyen anahtar
            if (e.new?.value != null) monthlyFeePatch = String(e.new.value);
            else reloadSettings = true;
            break;
          }
          default:
            break; // aboneliği olmayan tablo olayı — yoksay
        }
      }

      // Sıralamalar loadAll'daki order() çağrılarıyla birebir aynı olmalı.
      merge(setPlayers, playersUp, playersDel, (a, b) => {
        if (!a.birth_date && !b.birth_date) return 0;
        if (!a.birth_date) return 1; // null'lar sonda (nullsFirst:false)
        if (!b.birth_date) return -1;
        return String(a.birth_date).localeCompare(String(b.birth_date));
      });
      merge(setRequests, reqUp, reqDel, byCreatedDesc);
      merge(setDues, dueUp, dueDel, byCreatedDesc);
      merge(setTasks, taskUp, taskDel, (a, b) =>
        String(a.event_date || "").localeCompare(String(b.event_date || ""))
      );
      merge(setSessions, sessUp, sessDel, byCreatedDesc);
      merge(setAttendance, attUp, attDel);
      merge(setCoaches, coachUp, coachDel, (a, b) =>
        String(a.full_name || "").localeCompare(String(b.full_name || ""))
      );
      merge(setTrainings, trainUp, trainDel, byCreatedDesc);
      merge(setLogs, logUp, logDel, byCreatedDesc, 200); // limit(200) ile aynı

      if (monthlyFeePatch !== null) setMonthlyFee(monthlyFeePatch);
      if (reloadSettings) {
        void (async () => {
          const { data } = await supabase
            .from("club_settings")
            .select("*")
            .eq("key", "monthly_fee")
            .maybeSingle();
          if (data?.value) setMonthlyFee(String(data.value));
        })();
      }
      if (fullReload) void loadAll();
    },
    [loadAll]
  );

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
    // DAR abone listesi: yalnız bu sayfanın state'ini besleyen 10 tablo.
    // Eskiden abone olunan match_results/match_predictions/equipment_logs/
    // jersey_sets/equipment_stock/club_messages/sponsors olayları hiçbir
    // state'i beslemeyen 10 sorguyu boşuna yeniden attırıyordu — kaldırıldı.
    // K2 (FAZ 2, 20261220190000_k2_select_kilidi): realtime de satırı görmek
    // için SELECT istediğinden players/membership_requests/prayer_*/coaches
    // OLAYLARI SUSAR (migration dosyası bunu öngörür: "players/
    // membership_requests/prayer_*/coaches kesilir"). Abonelik bilinçli kalır
    // — dues/tasks_assignments/trainings/activity_logs/club_settings olayları
    // çalışmaya devam eder ve kopuşta onReload → loadAll refetch tetikleyicisi
    // iş görür; susan dört tablonun tazeliği yazma sonrası refresh*/loadAll'dan
    // gelir. Olay tabanlı canlılığın geri gelişi SIRA 6 (broadcast) planında.
    return subscribeClubTables({
      supabase,
      channelName: `web-admin-${role}`,
      tables: [
        "players",
        "membership_requests",
        "dues",
        "tasks_assignments",
        "prayer_sessions",
        "prayer_attendance",
        "coaches",
        "trainings",
        "activity_logs",
        "club_settings",
      ],
      onEvents: applyAdminEvents,
      onReload: () => {
        void loadAll();
      },
    });
  }, [role, applyAdminEvents, loadAll]);

  async function logActivity(action: string, details: string) {
    const actor =
      role === "admin"
        ? adminName || "Yönetici"
        : role === "coach" && activeCoach
        ? `Antrenör (${activeCoach.full_name})`
        : "Sistem";
    // Satırı lokal olarak başa ekleriz; realtime yankısı aynı id ile upsert
    // edeceğinden çift satır oluşmaz (eskiden insert → full loadAll döngüsü).
    // K1: Yazma /api/admin/record ucuna taşındı; uç satır döndürmez ({ok:true})
    // — satır iş anahtarıyla (actor+action+details, en yeni created_at) anon
    // okumayla geri okunur. Eşzamanlı birebir kopya satırlarda hangisinin
    // seçildiği önemsizdir: alanlar aynı, realtime yankısı id ile tekilleştirir.
    const yaz = await adminYaz({
      table: "activity_logs",
      islem: "insert",
      veri: { actor, action, details },
    });
    if (!yaz.ok) {
      await refreshLogs();
      return;
    }
    const { data } = await supabase
      .from("activity_logs")
      .select("*")
      .eq("actor", actor)
      .eq("action", action)
      .eq("details", details)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      const row = data as ActivityLog;
      setLogs((prev) => {
        const next = prev.filter((x) => x.id !== row.id);
        next.unshift(row);
        next.sort((a, b) =>
          String(b.created_at || "").localeCompare(String(a.created_at || ""))
        );
        return next.slice(0, 200);
      });
    } else {
      await refreshLogs();
    }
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
    // Keep-alive listesi oturuma aittir: çıkışta sıfırlanır, sonraki giriş
    // (aynı sayfa örneği) sekmeleri baştan lazy yükler.
    setZiyaretEdilenler(new Set<AdminTab>());
    setSekmeIlkAcilis(true);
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

  // Rol görünürlük kuralı AYNEN korunur: admin 14 sekmenin tamamını, coach
  // yalnız kendi 7 sekmesini görür. (islemler artık navigasyonda da yer alıyor;
  // üst başlıktaki "Son İşlemler" kısayolu da duruyor.)
  const availableTabs: SekmeOgesi[] =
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
          { id: "islemler", label: "Son İşlemler" },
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

  // Gruplama yalnız görünüm: her grup, role göre süzülmüş availableTabs
  // içinden kendi sekmelerini çeker. Boş grup gösterilmez (coach'ta yalnız
  // Saha ve İletişim çıkar); tabloda listelenmeyen sekme "Diğer"e düşer.
  const atananIds = new Set(SEKME_GRUPLARI.flatMap((g) => g.sekmeler));
  const kisaEkle = (t: SekmeOgesi) => ({ ...t, kisaLabel: KISA_ETIKET[t.id] });
  const gruplar: AdminNavGrup[] = SEKME_GRUPLARI.map((g) => ({
    baslik: g.baslik,
    items: g.sekmeler
      .map((id) => availableTabs.find((t) => t.id === id))
      .filter((t): t is SekmeOgesi => Boolean(t))
      .map(kisaEkle),
  })).filter((g) => g.items.length > 0);
  const digerSekmeler = availableTabs.filter((t) => !atananIds.has(t.id));
  if (digerSekmeler.length > 0) {
    gruplar.push({
      baslik: "Diğer",
      items: digerSekmeler.map(kisaEkle),
    });
  }

  /**
   * Sekme içeriği. Prop'lar eski `tab === "..." && ...` deseniyle birebir
   * aynı; rol filtresi render tarafında sekmeRoldeMi ile uygulanır (rolde
   * olmayan sekme hiç mount edilmez).
   */
  const sekmeIcerigi = (t: AdminTab) => {
    switch (t) {
      case "oyuncular":
        return (
          <PlayersTab
            role={role}
            players={players}
            setPlayers={setPlayers}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
            onRefreshPlayers={refreshPlayers}
            initialPlayerId={sporcuParam || undefined}
            aktifMi={t === tab}
          />
        );

      case "talepler":
        return (
          <RequestsTab
            requests={requests}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
            onRefresh={loadAll}
          />
        );

      case "antrenmanlar":
        return (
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
        );

      case "aidat":
        return (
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
        );

      case "envanter":
        return (
          <InventoryManager
            players={players}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
          />
        );

      case "gorevler":
        return (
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
        );

      case "mac_sonucu":
        return (
          <MatchResultsTab
            players={players}
            tasks={tasks}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
          />
        );

      case "bildirim":
        return (
          <NotificationsTab
            role={role}
            adminName={adminName}
            activeCoach={activeCoach}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
          />
        );

      case "medya":
        return (
          <MediaTab
            role={role}
            adminName={adminName}
            activeCoach={activeCoach}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
          />
        );

      case "namaz":
        return (
          <QrAttendanceTab
            role={role}
            players={players}
            sessions={sessions}
            attendance={attendance}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
            onRefreshQr={refreshQr}
          />
        );

      case "antrenorler":
        return (
          <CoachesTab
            coaches={coaches}
            onFeedback={setFeedback}
            onLogActivity={logActivity}
            onRefreshCoaches={refreshCoaches}
          />
        );

      case "sponsors":
        return (
          <SponsorsTab onFeedback={setFeedback} onLogActivity={logActivity} />
        );

      case "belgeler":
        return (
          <DocumentsTab onFeedback={setFeedback} onLogActivity={logActivity} />
        );

      case "islemler":
        return (
          <ActivityLogsTab
            logs={logs}
            onLogsChange={setLogs}
            role={role}
            aktifMi={t === tab}
          />
        );

      default:
        return null;
    }
  };

  return (
    <OnaySaglayici>
      <div className="min-h-screen bg-[var(--bg-canvas)] pb-16 text-[var(--text-primary)] transition-colors">
        <div className="max-w-7xl mx-auto px-4 pt-5 space-y-5 page-transition">
          {/* Üst başlık çubuğu sade: başlık + sağda oturum / Son İşlemler /
              site / çıkış — navigasyon başlıkta değil, solda (lg+) veya
              içerik üstü ızgarada (mobil). */}
          <div className="k-sahne rounded-3xl text-white px-5 py-4 shadow-md border border-white/15 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="k-koz text-[10px] text-white/70">
                Çorum İkbal Spor Kulübü
              </div>
              <h1 className="text-base sm:text-xl font-black truncate mt-1">
                {role === "admin"
                  ? "Yönetici Paneli"
                  : "Antrenör Paneli"}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="hidden md:inline-flex items-center gap-1.5 max-w-[15rem] truncate text-xs font-extrabold px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-white">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                />
                {role === "admin"
                  ? adminName || "Yönetici"
                  : activeCoach?.full_name || "Antrenör"}
              </span>
              {role === "admin" && (
                <motion.button
                  whileTap={azaltilmis ? undefined : { scale: 0.96 }}
                  type="button"
                  onClick={() => setTab("islemler")}
                  className={`text-xs font-extrabold px-3.5 py-2 rounded-xl border cursor-pointer transition ${
                    tab === "islemler"
                      ? "bg-[var(--brand-amber)] text-[var(--brand-navy)] border-[var(--brand-amber)]/70"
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
                whileTap={azaltilmis ? undefined : { scale: 0.96 }}
                type="button"
                onClick={handleLogout}
                className="bg-[var(--brand-red)] hover:bg-[var(--brand-red-hover)] text-white text-xs font-extrabold px-4 py-2 rounded-xl cursor-pointer transition border border-white/15"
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
                <div className="text-koz font-extrabold uppercase text-[var(--text-muted)]">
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
                  <div className="text-koz font-extrabold uppercase text-[var(--text-muted)]">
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
                  <div className="text-koz font-extrabold uppercase text-[var(--text-muted)]">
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
                <div className="text-koz font-extrabold uppercase text-[var(--text-muted)]">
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
                <div className="text-koz font-extrabold uppercase text-[var(--text-muted)]">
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

          {/* Düzen: geniş ekranda (lg+) SOL DIKEY SIDEBAR + sağda içerik;
              dar ekranda ikonlu IZGARA navigasyon üstte, içerik altında.
              Navigasyon başlık çubuğunda değil. */}
          <div className="lg:flex lg:items-start lg:gap-6">
            <aside className="hidden lg:block lg:shrink-0 lg:w-64 lg:sticky lg:top-5 lg:self-start lg:max-h-[calc(100vh-2.5rem)] lg:overflow-y-auto pb-1">
              <AdminNavSidebar
                gruplar={gruplar}
                aktif={tab}
                onSec={(id) => setTab(id as AdminTab)}
                adminMi={role === "admin"}
              />
            </aside>

            <div className="lg:hidden">
              <AdminNavIzgara
                gruplar={gruplar}
                aktif={tab}
                onSec={(id) => setTab(id as AdminTab)}
                adminMi={role === "admin"}
              />
            </div>

            <div className="mt-5 lg:mt-0 lg:min-w-0 lg:flex-1 space-y-5">
          <AnimatePresence>
            {feedback && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                role="status"
                aria-live="polite"
                className={`p-4 rounded-2xl border text-sm font-bold flex justify-between items-center ${
                  /(edilemedi|alınamadı|başarısız|gönderilemedi|yüklenemedi|geri alındı|düşmüş|yeniden giriş|hata)/i.test(
                    feedback
                  )
                    ? "bg-[var(--status-danger-bg)] border-[var(--status-danger-text)]/25 text-[var(--status-danger-text)]"
                    : "bg-[var(--status-success-bg)] border-[var(--status-success-text)]/25 text-[var(--status-success-text)]"
                }`}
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

          {/*
           * KEEP-ALIVE sekme düzeni (eski: AnimatePresence mode="wait" +
           * key={tab}): bir kez ziyaret edilen sekme artık unmount edilmez,
           * `hidden` sınıfıyla gizlenir. Böylece her girişte ilk çekimini
           * yeniden atan sekmeler (islemler, belgeler, mac_sonucu) ve tek
           * mount ile tasarlanan bileşenler (InventoryManager'ın realtime
           * kanalı, QrAttendanceTab) her sekme değişiminde yıkılıp yeniden
           * kurulmaz. Giriş animasyonu ilk mount'a indirgendi; çıkış
           * animasyonu bilinçli olarak kaldırıldı. Henüz ziyaret edilmemiş
           * sekme hiç çizilmez → next/dynamic lazy yükleme korunur.
           */}
          <div>
            {VALID_ADMIN_TABS.map((t) => {
              const mounted =
                sekmeRoldeMi(t, role) &&
                (t === tab || ziyaretEdilenler.has(t));
              if (!mounted) return null;
              return (
                <motion.div
                  key={t}
                  variants={sekmeGecis(yon)}
                  initial={
                    azaltilmis || sekmeIlkAcilis ? false : "initial"
                  }
                  animate="animate"
                  className={t === tab ? undefined : "hidden"}
                >
                  {sekmeIcerigi(t)}
                </motion.div>
              );
            })}
          </div>
            </div>
          </div>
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