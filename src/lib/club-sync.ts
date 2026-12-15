import type { SupabaseClient } from "@supabase/supabase-js";
import { Due, EquipmentLog, Player, TR_MONTHS } from "@/types/club";

export type NormalizedEquipmentStatus =
  | "teslim_edildi"
  | "iade_edildi"
  | "kayip_eksik";

export interface NormalizedDueRow {
  id: string;
  player_id: string;
  due_month: string; // YYYY-MM
  month_label: string; // "Aralık 2026"
  amount: number;
  is_paid: boolean;
  status_label: "Ödendi" | "Beklemede";
  payment_date: string | null;
}

export function yearMonthToLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || "").trim());
  if (!m) return ym || "Dönem";
  const year = Number(m[1]);
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${TR_MONTHS[monthIdx]} ${year}`;
}

export function labelToYearMonth(label: string): string | null {
  const clean = (label || "").trim().toLocaleLowerCase("tr-TR");
  const parts = clean.split(/\s+/);
  if (parts.length < 2) return null;
  const year = parts[parts.length - 1];
  if (!/^\d{4}$/.test(year)) return null;
  const monthPart = parts.slice(0, -1).join(" ");

  const monthMap: Record<string, string> = {
    ocak: "01",
    subat: "02",
    şubat: "02",
    mart: "03",
    nisan: "04",
    mayis: "05",
    mayıs: "05",
    haziran: "06",
    temmuz: "07",
    agustos: "08",
    ağustos: "08",
    eylul: "09",
    eylül: "09",
    ekim: "10",
    kasim: "11",
    kasım: "11",
    aralik: "12",
    aralık: "12",
  };

  const mm = monthMap[monthPart];
  return mm ? `${year}-${mm}` : null;
}

export function isPaidDueStatus(status?: string | null): boolean {
  const s = (status || "").trim().toLocaleLowerCase("tr-TR");
  return (
    s === "ödendi" ||
    s === "odendi" ||
    s === "paid" ||
    s === "güncel" ||
    s === "guncel"
  );
}

export function normalizeDueRecord(
  raw: Due & {
    due_month?: string | null;
    payment_date?: string | null;
    created_at?: string | null;
  }
): NormalizedDueRow {
  const rawYm =
    (raw.due_month && /^\d{4}-\d{2}/.test(raw.due_month)
      ? raw.due_month.slice(0, 7)
      : null) ||
    labelToYearMonth(raw.month_label || "") ||
    (raw.payment_date && /^\d{4}-\d{2}/.test(raw.payment_date)
      ? raw.payment_date.slice(0, 7)
      : null) ||
    (raw.created_at && /^\d{4}-\d{2}/.test(raw.created_at)
      ? raw.created_at.slice(0, 7)
      : null) ||
    new Date().toISOString().slice(0, 7);

  const label =
    (raw.month_label && raw.month_label.trim()) || yearMonthToLabel(rawYm);
  const paid = isPaidDueStatus(raw.status);

  return {
    id: raw.id,
    player_id: raw.player_id,
    due_month: rawYm,
    month_label: label,
    amount: Number(raw.amount || 0),
    is_paid: paid,
    status_label: paid ? "Ödendi" : "Beklemede",
    payment_date: raw.payment_date || raw.paid_at || null,
  };
}

export function normalizeEquipmentStatus(
  raw?: string | null
): NormalizedEquipmentStatus {
  const s = (raw || "").trim().toLocaleLowerCase("tr-TR");
  if (
    s === "iade_edildi" ||
    s === "iade_alindi" ||
    s === "iade" ||
    s === "returned"
  ) {
    return "iade_edildi";
  }
  if (
    s === "kayip_eksik" ||
    s === "kayip" ||
    s === "kayıp" ||
    s === "kayıp / hasarlı" ||
    s === "lost"
  ) {
    return "kayip_eksik";
  }
  return "teslim_edildi";
}

export function normalizeEquipmentLog(
  raw: EquipmentLog & {
    size_label?: string | null;
    jersey_number?: number | null;
    item_type?: string | null;
    condition_status?: string | null;
    created_at?: string | null;
  }
): EquipmentLog & {
  normalized_status: NormalizedEquipmentStatus;
  display_size: string;
  display_number: number | null;
  display_category: string;
  display_date: string;
} {
  const normStatus = normalizeEquipmentStatus(raw.status);
  const sizeVal = (raw.item_size || raw.size_label || "-").trim() || "-";
  const numVal =
    raw.jersey_number_given !== null && raw.jersey_number_given !== undefined
      ? Number(raw.jersey_number_given)
      : raw.jersey_number !== null && raw.jersey_number !== undefined
      ? Number(raw.jersey_number)
      : null;
  const catVal =
    (raw.category || raw.item_type || "Ekipman").trim() || "Ekipman";
  const dateVal =
    (raw.given_date || raw.created_at || "").slice(0, 10) || "-";

  return {
    ...raw,
    status: normStatus,
    normalized_status: normStatus,
    display_size: sizeVal,
    display_number: numVal,
    display_category: catVal,
    display_date: dateVal,
  };
}

export function subscribeAllClubTables(
  supabase: SupabaseClient,
  onChange: () => void,
  channelName = "ikbalspor-full-sync"
): () => void {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleRefresh = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onChange();
    }, 120);
  };

  const tables = [
    "players",
    "dues",
    "tasks_assignments",
    "match_results",
    "match_predictions",
    "trainings",
    "prayer_sessions",
    "prayer_attendance",
    "equipment_logs",
    "jersey_sets",
    "equipment_stock",
    "club_messages",
    "membership_requests",
    "coaches",
    "sponsors",
    "activity_logs",
    "club_settings",
  ];

  let channel = supabase.channel(channelName);
  for (const table of tables) {
    channel = channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table },
      scheduleRefresh
    );
  }

  channel.subscribe();

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    void supabase.removeChannel(channel);
  };
}

/** "U-15", "u15", "U15 LİGİ"… → "U15"; SAL varyantları → "SAL"; boş/Tümü → "TÜMÜ" */
export function yasGrubuNormal(g?: string | null): string {
  const u = (g || "").trim().toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
  if (!u) return "";
  if (u === "TÜMÜ" || u === "TUMU" || u === "GENEL" || u === "ALL") return "TÜMÜ";
  if (u === "SAL" || u.includes("SÜPER AMATÖR") || u.includes("SUPER AMATOR")) return "SAL";
  const temiz = u.replace(/\s+(LİGİ|LIG|LIGI|GRUBU|GRUP)$/g, "").trim();
  const m = /^U[-\s]?(\d{1,2})$/.exec(temiz);
  if (m) return `U${String(Number(m[1])).padStart(2, "0")}`;
  return temiz;
}

/**
 * Yaş etiketini token KÜMESİNE çevirir — ortak grupları destekler:
 *  "U14 LİGİ" → ["U14"] · "U14-U15" / "U14/U15" → ["U14","U15"]
 *  "SAL" → ["SAL"] · boş/Genel → [] · normalize edilemeyen → [yasGrubuNormal(x)]
 */
export function yasGrubuKumesi(g?: string | null): string[] {
  const u = (g || "").trim().toLocaleUpperCase("tr-TR").replace(/\s+/g, " ");
  if (!u) return [];
  if (u === "TÜMÜ" || u === "TUMU" || u === "GENEL" || u === "ALL") return ["TÜMÜ"];
  if (u === "SAL" || u.includes("SÜPER AMATÖR") || u.includes("SUPER AMATOR"))
    return ["SAL"];
  const eslesmeler = Array.from(u.matchAll(/U[-\s]?(\d{1,2})\b/g));
  if (eslesmeler.length > 0) {
    return Array.from(
      new Set(
        eslesmeler.map((m) => `U${String(Number(m[1])).padStart(2, "0")}`)
      )
    );
  }
  const tek = yasGrubuNormal(u);
  return tek ? [tek] : [];
}

export function playerMatchesAgeGroup(
  player: Player & { secondary_age_group?: string | null },
  targetGroup?: string | null
): boolean {
  const hedef = yasGrubuKumesi(targetGroup);
  if (hedef.length === 0 || hedef.includes("TÜMÜ")) {
    return true;
  }
  const oyuncuKume = [
    ...yasGrubuKumesi(player.age_group),
    ...yasGrubuKumesi(player.secondary_age_group),
  ];
  if (oyuncuKume.includes("TÜMÜ")) return true;
  return oyuncuKume.some((k) => hedef.includes(k));
}