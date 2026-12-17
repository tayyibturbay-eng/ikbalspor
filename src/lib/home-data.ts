import type { SupabaseClient } from "@supabase/supabase-js";
import type { AnnouncementItem } from "@/lib/announcements";
import { publicAnnouncementMi } from "@/lib/announcements";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { isEnvanterMediaRow } from "@/lib/club-utils";

/**
 * Ana sayfa veri katmanı — tek kaynak.
 * Sunucu (RSC ilk yükleme, unstable_cache içinde) ve istemci (realtime
 * bağlantı kopunca tam tazeleme) AYNI fonksiyonu çağırır; ayrıştırma
 * mantığı burada yaşadığı için iki taraf birebir aynı listeyi üretir.
 */

export interface HomeTaskRow {
  id: string;
  title: string;
  description?: string | null;
  notes?: string | null;
  age_group?: string | null;
  event_date?: string | null;
  match_time?: string | null;
  location?: string | null;
  opponent?: string | null;
  opponent_name?: string | null;
  home_team?: string | null;
  away_team?: string | null;
  has_shuttle?: boolean | null;
  task_type?: string | null;
  created_at?: string | null;
}

export interface MatchResultRecord {
  match_id: string;
  home_goals?: number | null;
  away_goals?: number | null;
  is_finalized?: boolean | null;
}

export interface HomeMediaPreview {
  id: string;
  title: string;
  category: string;
  imageUrl: string;
  dateLabel: string;
}

export interface HomeSummary {
  tasks: HomeTaskRow[];
  resultsMap: Record<string, MatchResultRecord>;
  announcements: AnnouncementItem[];
  media: HomeMediaPreview[];
  playerCount: number;
}

/** Satır MAÇ satırı mı? Boş task_type eski kayıt → maç (AnaSayfaFikstur ile birebir). */
export function homeMacSatiriMi(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

export function formatDateOnlyTR(raw?: string | null): string {
  if (!raw) return "";
  const dt = new Date(raw);
  if (!Number.isNaN(dt.getTime())) {
    // Günü Türkiye saatine göre bas: sunucu UTC'de yarıngece bölgesindeki
    // created_at dünü bugüne kaydırabiliyordu (hydration mismatch, 17.12 #3).
    const parts = new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).formatToParts(dt);
    const get = (t: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === t)?.value ?? "";
    return `${get("day")}.${get("month")}.${get("year")}`;
  }
  const dateOnly = raw.slice(0, 10);
  const parts = dateOnly.split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : dateOnly;
}

export function parseHomeMediaItem(
  row: AnnouncementItem & { created_at?: string | null }
): HomeMediaPreview | null {
  const combined = `${row.body || ""} ${row.message_text || ""}`.trim();
  const ageGroup = String(row.age_group || "");
  const isMedia =
    combined.includes("[MEDYA:") || ageGroup.startsWith("Medya •");
  if (!isMedia) return null;

  // Envanter (Forma & Ekipman / Stok) kayıtları medya galerisine ait değildir;
  // envanter yalnızca kendi panelinde görünür.
  if (isEnvanterMediaRow(combined, ageGroup)) {
    return null;
  }

  const directImg = (row.image_url || "").trim();
  const labeledImg = combined.match(
    /(?:Görsel|Resim|Fotoğraf)\s*:\s*(https?:\/\/\S+)/i
  )?.[1];
  const anyUrl = combined.match(/https?:\/\/\S+/i)?.[0];
  const imageUrl = (directImg || labeledImg || anyUrl || "")
    .replace(/[),.;]+$/, "")
    .trim();

  if (!imageUrl) return null;

  const catMatch = combined.match(/\[MEDYA:(Antrenman|Maç Günü)\]/i);
  const category =
    catMatch?.[1] ||
    String(row.age_group || "")
      .replace(/^Medya\s*•\s*/i, "")
      .trim() ||
    "Medya";

  const dateTag = combined.match(/\[TARIH:(\d{4}-\d{2}-\d{2})\]/i)?.[1];
  const dateLabel = formatDateOnlyTR(dateTag || row.created_at || "");

  const cleanTitle =
    combined
      .replace(/\[MEDYA:(?:Antrenman|Maç Günü)\]/gi, "")
      .replace(/\[TARIH:\d{4}-\d{2}-\d{2}\]/gi, "")
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\b(?:Görsel|Resim|Fotoğraf|Kategori|Tarih)\s*:.*$/gim, "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)[0] || `${category} Paylaşımı`;

  return {
    id: row.id,
    title: cleanTitle,
    category,
    imageUrl,
    dateLabel,
  };
}

/** Ana sayfanın 4 sorgusu; hem RSC hem istemci tam tazeleme bunu kullanır. */
export async function loadHomeSummary(
  supabase: SupabaseClient
): Promise<HomeSummary> {
  const [tasksRes, resultsRes, msgsRes, playersCountRes] = await Promise.all([
    // Eski limit(30) EN ESKİ 30 satırı getiriyordu; Corumfit lig genelinin
    // tamamını yazdığı için vitrin diğer takımların maçlarıyla doluyordu.
    // Artık tüm satırlar çekilir ve yalnız İKBAL MAÇLARI state'e girer
    // (ikbalMacMi). Puan durumu hesabı bu sayfayı kullanmaz.
    supabase
      .from("tasks_assignments")
      .select("*")
      .order("event_date", { ascending: true }),
    supabase
      .from("match_results")
      .select("match_id, home_goals, away_goals, is_finalized"),
    supabase
      .from("club_messages")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("players").select("id", { count: "exact", head: true }),
  ]);

  let tasks: HomeTaskRow[] = [];
  if (tasksRes.data) {
    // Vitrin yalnız KULÜBÜMÜZÜN maçlarını gösterir: Corumfit lig genelinin
    // tamamını yazar; etkinlik satırları + diğer takımların maçları elenir.
    tasks = (tasksRes.data as HomeTaskRow[]).filter(
      (t) => homeMacSatiriMi(t.task_type) && ikbalMacMi(t)
    );
  }

  const resultsMap: Record<string, MatchResultRecord> = {};
  if (resultsRes.data) {
    for (const r of resultsRes.data as MatchResultRecord[]) {
      if (r && r.match_id) {
        resultsMap[r.match_id] = r;
      }
    }
  }

  let media: HomeMediaPreview[] = [];
  let announcements: AnnouncementItem[] = [];
  if (msgsRes.data) {
    const allRows = msgsRes.data as AnnouncementItem[];

    const mediaList: HomeMediaPreview[] = [];
    for (const row of allRows) {
      const parsed = parseHomeMediaItem(row);
      if (parsed) mediaList.push(parsed);
    }
    media = mediaList.slice(0, 6);
    announcements = allRows.filter(publicAnnouncementMi).slice(0, 4);
  }

  const playerCount =
    typeof playersCountRes.count === "number" ? playersCountRes.count : 0;

  return { tasks, resultsMap, announcements, media, playerCount };
}
