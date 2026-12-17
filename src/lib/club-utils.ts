import { createClient } from "@/lib/supabase/client";
import { Player } from "@/types/club";
import { calcAgeGroupFromBirthDate } from "@/lib/age-groups";

export { calcAgeGroupFromBirthDate };

export function formatDateTimeTR(isoStr?: string | null): string {
  const dt = isoStr ? new Date(isoStr) : new Date();
  if (isNaN(dt.getTime())) return isoStr || "-";
  return dt.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function calcAgeFromBirthDate(birthDate: string): number | null {
  if (!birthDate) return null;
  const parts = birthDate.slice(0, 10).split("-");
  if (parts.length !== 3) return null;

  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return null;

  const today = new Date();
  let age = today.getFullYear() - year;
  const mDiff = today.getMonth() + 1 - month;
  if (mDiff < 0 || (mDiff === 0 && today.getDate() < day)) {
    age--;
  }
  return age;
}

export function subtractHours(timeStr: string, hours: number): string {
  const [hStr, mStr] = (timeStr || "14:00").split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10) || 0;
  if (isNaN(h)) return timeStr || "14:00";
  const newH = (h - hours + 24) % 24;
  return `${String(newH).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function normalizeTr(s: string): string {
  return (s || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/\s+/g, " ")
    .trim();
}

export function defaultPinFromPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : "1234";
}

export function getDuplicatePlayerKeys(players: Player[]): Map<string, number> {
  const counts = new Map<string, number>();
  players.forEach((p) => {
    if (!p.birth_date) return;
    const key = `${normalizeTr(p.full_name)}__${p.birth_date}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return counts;
}

export function getPlayerWarnings(
  p: Player,
  duplicateKeys: Map<string, number>
): string[] {
  const warnings: string[] = [];
  if (!p.birth_date) {
    warnings.push("Doğum tarihi eksik");
  } else {
    const yr = parseInt(p.birth_date.split("-")[0], 10);
    if (isNaN(yr) || yr < 1990 || yr > 2020) {
      warnings.push("Doğum tarihi şüpheli");
    }
  }
  const cleanName = (p.full_name || "").trim();
  if (cleanName.length < 4 || !cleanName.includes(" ") || /\d/.test(cleanName)) {
    warnings.push("İsim/Soyisim kontrol et");
  }
  if (p.birth_date) {
    const key = `${normalizeTr(p.full_name)}__${p.birth_date}`;
    if ((duplicateKeys.get(key) || 0) > 1) {
      warnings.push("Çift kayıt");
    }
  }
  return warnings;
}

export function buildSympatheticMatchMessage(t: {
  title: string;
  event_date: string;
  match_time: string;
  location: string;
  has_shuttle: boolean;
  age_group: string;
}): string {
  if (t.has_shuttle) {
    const meetTime = subtractHours(t.match_time, 2);
    return `⚽ Selam şampiyonlar! ${t.event_date} tarihindeki ${t.title} (${t.age_group}) maçımız saat ${t.match_time}'da ${t.location} sahasında. Servisimiz kalkacağı için maçtan 2 saat önce (saat ${meetTime}'da) Nazmi Avluca Spor Tesisi'nde buluşuyoruz! Kramponları ve enerjini unutma 💪🔴🔵`;
  }
  const meetTime = subtractHours(t.match_time, 1);
  return `⚽ Selam şampiyonlar! ${t.event_date} tarihindeki ${t.title} (${t.age_group}) maçımız saat ${t.match_time}'da ${t.location} sahasında. Bu maçta servis olmayacağı için maçtan 1 saat önce (saat ${meetTime}'da) doğrudan ${t.location} sahasında buluşuyoruz! Kramponları ve enerjini unutma 💪🔴🔵`;
}

export function getCurrentWeekBounds(nowMs: number = Date.now()): {
  startMs: number;
  endMs: number;
} {
  const d = new Date(nowMs);
  const day = d.getDay(); // 0 = Pazar, 1 = Pazartesi ... 6 = Cumartesi
  const diffToMonday = day === 0 ? -6 : 1 - day;

  const start = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + diffToMonday,
    0,
    0,
    0,
    0
  );
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + 6,
    23,
    59,
    59,
    999
  );

  return { startMs: start.getTime(), endMs: end.getTime() };
}

export function isDateInCurrentWeek(
  rawDate?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (!rawDate) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(
    String(rawDate).trim().slice(0, 10)
  );
  if (!m) return false;

  const dt = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    12,
    0,
    0,
    0
  );
  if (Number.isNaN(dt.getTime())) return false;

  const { startMs, endMs } = getCurrentWeekBounds(nowMs);
  return dt.getTime() >= startMs && dt.getTime() <= endMs;
}

export function resolveDefaultShuttleForLocation(
  location?: string | null
): boolean {
  if (!location) return true;
  return !normalizeTr(location).includes("nazmi avluca");
}

export async function sendPushViaApi(
  ageGroups: string[],
  title: string,
  body: string,
  options?: {
    imageUrl?: string;
    iconUrl?: string;
    sound?: string;
    accessToken?: string;
    staffSession?: string;
    announce?: boolean;
    senderName?: string;
    /** Saniye; çevrimdışı cihazın mesajı kaçırmaması için (uç üst sınırı uygular). */
    ttlSeconds?: number;
    /** Tek/birkaç sporcuya hedefli gönderim; doluysa yaş grubu filtresi yok sayılır. */
    playerIds?: string[];
    /**
     * Hedef taraf: "sporcu" | "veli" | "herkes". Verilmezse "herkes"
     * (eski davranış). "veli" seçimi yalnız veli olarak kayıtlı cihazlara
     * gider; personel cihazları bu gönderime girmez.
     */
    kitle?: "sporcu" | "veli" | "herkes";
  }
): Promise<import("./club-push").KulupPushSonuc & { error?: string }> {
  try {
    let token = options?.accessToken;
    if (!token) {
      const supabase = createClient();
      const { data: sessionData } = await supabase.auth.getSession();
      token = sessionData.session?.access_token;
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options?.staffSession) {
      headers["x-staff-session"] = options.staffSession;
    }

    const res = await fetch("/api/send-push", {
      method: "POST",
      headers,
      body: JSON.stringify({
        ageGroups,
        title,
        body,
        imageUrl: options?.imageUrl,
        iconUrl: options?.iconUrl,
        sound: options?.sound,
        announce: options?.announce,
        senderName: options?.senderName,
        ttlSeconds: options?.ttlSeconds,
        ...(options?.kitle && options.kitle !== "herkes"
          ? { kitle: options.kitle }
          : {}),
        ...(options?.playerIds && options.playerIds.length > 0
          ? { playerIds: options.playerIds }
          : {}),
      }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const sayi = (alan: string) => Number(data?.[alan]) || 0;
    const hata =
      typeof data?.error === "string" && data.error
        ? data.error
        : !res.ok
        ? `Bildirim sunucusu yanıtı çözümlenemedi veya hata döndü (HTTP ${res.status}).`
        : undefined;
    return {
      sentCount: sayi("sentCount"),
      total: sayi("total"),
      removedInvalid: sayi("removedInvalid"),
      failed: sayi("failed"),
      rejected: sayi("rejected"),
      // Teslimat makbuzları: ticket "gönderildi" demektir; cihazın gerçekten
      // alıp almadığı yalnız burada görünür (FCM/APNs redleri buradan yakalanır).
      delivered: sayi("delivered"),
      undelivered: sayi("undelivered"),
      pendingReceipt: sayi("pendingReceipt"),
      uyari: typeof data?.uyari === "string" ? data.uyari : undefined,
      error: hata,
    };
  } catch (err) {
    return {
      sentCount: 0,
      total: 0,
      removedInvalid: 0,
      failed: 0,
      rejected: 0,
      error: err instanceof Error ? err.message : "Ağ hatası",
    };
  }
}

/**
 * Envanter (Forma & Ekipman / Stok) panelinden otomatik açılmış eski
 * "Medya • Envanter" kayıtları medya galerisine ait değildir; arşivden
 * hariç tutulur. Yalnızca kesin işaretçilere bakılır — başlığında
 * "envanter" geçen gerçek medya kayıtları yanlışlıkla elenmez.
 */
export function isEnvanterMediaRow(
  combinedText?: string | null,
  ageGroup?: string | null
): boolean {
  const raw = (combinedText || "").trim();
  const age = (ageGroup || "").trim();
  return (
    /\[MEDYA:\s*Envanter\]/i.test(raw) ||
    /^Medya\s*•\s*Envanter\b/i.test(raw) ||
    /^Medya\s*•\s*Envanter\b/i.test(age)
  );
}
