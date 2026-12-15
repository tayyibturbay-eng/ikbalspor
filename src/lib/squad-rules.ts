import { Player } from "@/types/club";
import { calcAgeFromBirthDate } from "@/lib/club-utils";

export const MIN_SQUAD_PLAYERS = 16;
export const MAX_SQUAD_PLAYERS = 21;
export const MIN_JERSEY_NUMBER = 1;
export const MAX_JERSEY_NUMBER = 99;

export type NationalityStatus = "yerli" | "yabanci_izinli" | "yabanci_izinsiz";

export type SquadPlayer = Pick<
  Player,
  | "id"
  | "player_code"
  | "full_name"
  | "age_group"
  | "birth_date"
  | "position"
  | "jersey_number"
  | "photo_url"
> & {
  own_category_matches_count?: number | null;
  nationality_status?: NationalityStatus | null;
  played_same_day_category?: string | null;
};

export const SQUAD_CATEGORIES = [
  { key: "Minikler", label: "Minikler" },
  { key: "U11", label: "U11" },
  { key: "U12", label: "U12" },
  { key: "Çorum Süper Amatör Ligi-U13", label: "U13" },
  { key: "Çorum Süper Amatör Ligi-U14", label: "U14" },
  { key: "Çorum Süper Amatör Ligi-U15", label: "U15" },
  { key: "Çorum Süper Amatör Ligi-U16", label: "U16" },
  { key: "Çorum Süper Amatör Ligi-U17", label: "U17" },
  { key: "Çorum Süper Amatör Ligi-U19", label: "U19" },
  { key: "Çorum Süper Amatör Ligi-GENEL", label: "SAL" },
] as const;

export const FORMATIONS: Record<
  string,
  { label: string; group: "11" | "altyapi"; rows: { role: string; count: number }[] }
> = {
  "4-3-3": {
    label: "4-3-3 (Hücum)",
    group: "11",
    rows: [
      { role: "Forvet", count: 3 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 4 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "4-2-3-1": {
    label: "4-2-3-1 (Modern)",
    group: "11",
    rows: [
      { role: "Santrafor", count: 1 },
      { role: "Ofansif Orta", count: 3 },
      { role: "Ön Libero", count: 2 },
      { role: "Defans", count: 4 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "4-4-2": {
    label: "4-4-2 (Dengeli)",
    group: "11",
    rows: [
      { role: "Forvet", count: 2 },
      { role: "Orta Saha", count: 4 },
      { role: "Defans", count: 4 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "4-4-2-elmas": {
    label: "4-4-2 (Elmas)",
    group: "11",
    rows: [
      { role: "Forvet", count: 2 },
      { role: "On Numara", count: 1 },
      { role: "Merkez Orta", count: 2 },
      { role: "Ön Libero", count: 1 },
      { role: "Defans", count: 4 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "4-1-4-1": {
    label: "4-1-4-1 (Kontrollü)",
    group: "11",
    rows: [
      { role: "Santrafor", count: 1 },
      { role: "Orta Saha", count: 4 },
      { role: "Ön Libero", count: 1 },
      { role: "Defans", count: 4 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "3-5-2": {
    label: "3-5-2 (Kanat)",
    group: "11",
    rows: [
      { role: "Forvet", count: 2 },
      { role: "Orta Saha", count: 5 },
      { role: "Defans", count: 3 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "3-4-3": {
    label: "3-4-3 (Baskılı)",
    group: "11",
    rows: [
      { role: "Forvet", count: 3 },
      { role: "Orta Saha", count: 4 },
      { role: "Defans", count: 3 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "5-3-2": {
    label: "5-3-2 (Savunma)",
    group: "11",
    rows: [
      { role: "Forvet", count: 2 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 5 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "5-4-1": {
    label: "5-4-1 (Kontra)",
    group: "11",
    rows: [
      { role: "Santrafor", count: 1 },
      { role: "Orta Saha", count: 4 },
      { role: "Defans", count: 5 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "2-3-1": {
    label: "2-3-1 (7'li)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 1 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 2 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "3-2-1": {
    label: "3-2-1 (7'li)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 1 },
      { role: "Orta Saha", count: 2 },
      { role: "Defans", count: 3 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "3-3-1": {
    label: "3-3-1 (8'li Minikler/U11/U12)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 1 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 3 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "2-3-2": {
    label: "2-3-2 (8'li Minikler/U11/U12)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 2 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 2 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "3-2-3": {
    label: "3-2-3 (9'lu U12)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 3 },
      { role: "Orta Saha", count: 2 },
      { role: "Defans", count: 3 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "3-3-2": {
    label: "3-3-2 (9'lu)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 2 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 3 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "3-3-3": {
    label: "3-3-3 (10'lu)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 3 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 3 },
      { role: "Kaleci", count: 1 },
    ],
  },
  "4-3-2": {
    label: "4-3-2 (10'lu)",
    group: "altyapi",
    rows: [
      { role: "Forvet", count: 2 },
      { role: "Orta Saha", count: 3 },
      { role: "Defans", count: 4 },
      { role: "Kaleci", count: 1 },
    ],
  },
};

export const TACTIC_PLANS = [
  "Dengeli Oyun",
  "Ön Alan Baskısı (Yüksek Pres)",
  "Topa Sahip Olma & Pas Oyunu",
  "Hızlı Kontra Atak",
  "Kanat Organizasyonu",
  "Merkezden Kilit Açma",
] as const;

export type EligibilityResult = {
  eligible: boolean;
  isQuota: boolean;
  reason?: string;
};

const SAME_DAY_RESTRICTED_CATEGORIES = new Set([
  "Çorum Süper Amatör Ligi-U14",
  "Çorum Süper Amatör Ligi-U15",
  "Çorum Süper Amatör Ligi-U16",
  "Çorum Süper Amatör Ligi-U17",
  "Çorum Süper Amatör Ligi-U19",
]);

function normalizeCategoryKey(category: string): string {
  switch (category) {
    case "SAL":
    case "Çorum Süper Amatör Ligi":
    case "Çorum Süper Amatör Ligi-GENEL":
      return "Çorum Süper Amatör Ligi-GENEL";
    case "U19":
    case "Çorum Süper Amatör Ligi-U19":
      return "Çorum Süper Amatör Ligi-U19";
    case "U17":
    case "Çorum Süper Amatör Ligi-U17":
      return "Çorum Süper Amatör Ligi-U17";
    case "U16":
    case "Çorum Süper Amatör Ligi-U16":
      return "Çorum Süper Amatör Ligi-U16";
    case "U15":
    case "Çorum Süper Amatör Ligi-U15":
      return "Çorum Süper Amatör Ligi-U15";
    case "U14":
    case "Çorum Süper Amatör Ligi-U14":
      return "Çorum Süper Amatör Ligi-U14";
    case "U13":
    case "Çorum Süper Amatör Ligi-U13":
      return "Çorum Süper Amatör Ligi-U13";
    default:
      return category;
  }
}

export function getRecommendedFormationGroup(
  categoryKey: string
): "11" | "altyapi" {
  switch (normalizeCategoryKey(categoryKey)) {
    case "Minikler":
    case "U11":
    case "U12":
      return "altyapi";
    default:
      return "11";
  }
}

export function getCategoryQuotaLimit(categoryKey: string): number | null {
  switch (normalizeCategoryKey(categoryKey)) {
    case "Çorum Süper Amatör Ligi-U19":
      return 3;
    case "Çorum Süper Amatör Ligi-U15":
    case "Çorum Süper Amatör Ligi-U14":
      return 2;
    default:
      return null;
  }
}

export function getForeignPlayerLimit(
  categoryKey: string,
  options?: { isGelisimLigi?: boolean }
): number | null {
  const norm = normalizeCategoryKey(categoryKey);
  if (norm === "Çorum Süper Amatör Ligi-U19") return 3;
  if (
    options?.isGelisimLigi &&
    (norm === "Çorum Süper Amatör Ligi-U17" ||
      norm === "Çorum Süper Amatör Ligi-U16" ||
      norm === "Çorum Süper Amatör Ligi-U15" ||
      norm === "Çorum Süper Amatör Ligi-U14")
  ) {
    return 2;
  }
  return null;
}

export function checkPlayerEligibility(
  player: SquadPlayer,
  categoryKey: string
): EligibilityResult {
  const normalized = normalizeCategoryKey(categoryKey);
  const d = (player.birth_date || "").slice(0, 10);
  const ownMatches = Number(player.own_category_matches_count ?? 0);

  if (normalized === "Çorum Süper Amatör Ligi-GENEL") {
    return { eligible: true, isQuota: false };
  }
  if (!d) {
    return { eligible: false, isQuota: false, reason: "Doğum tarihi girilmemiş" };
  }

  if (
    SAME_DAY_RESTRICTED_CATEGORIES.has(normalized) &&
    player.played_same_day_category
  ) {
    const prevCat = normalizeCategoryKey(player.played_same_day_category);
    if (
      SAME_DAY_RESTRICTED_CATEGORIES.has(prevCat) &&
      prevCat !== normalized
    ) {
      return {
        eligible: false,
        isQuota: false,
        reason: "Aynı gün içinde farklı bir yaş kategorisinde oynadı",
      };
    }
  }

  switch (normalized) {
    case "Minikler": {
      const age = calcAgeFromBirthDate(d);
      const isTenOrUnder =
        (age !== null && !isNaN(age) && age <= 10) ||
        player.age_group === "Minikler";
      return { eligible: isTenOrUnder, isQuota: false };
    }

    case "Çorum Süper Amatör Ligi-U19":
      if (d >= "2008-01-01" && d <= "2011-12-31") {
        return { eligible: true, isQuota: false };
      }
      if (d >= "2007-01-01" && d <= "2007-12-31") {
        return {
          eligible: true,
          isQuota: true,
          reason: "2007 Kontenjan (Kaleci dahil en fazla 3 oyuncu)",
        };
      }
      return {
        eligible: false,
        isQuota: false,
        reason: "U19 için 01.01.2008–31.12.2011 doğum aralığı (veya 2007 kontenjan) gerekir",
      };

    case "Çorum Süper Amatör Ligi-U17":
      return {
        eligible: d >= "2010-01-01",
        isQuota: false,
        reason: d >= "2010-01-01" ? undefined : "U17 için 01.01.2010 ve sonrası gerekir",
      };

    case "Çorum Süper Amatör Ligi-U16":
      return {
        eligible: d >= "2011-01-01",
        isQuota: false,
        reason: d >= "2011-01-01" ? undefined : "U16 için 01.01.2011 ve sonrası gerekir",
      };

    case "Çorum Süper Amatör Ligi-U15":
      if (d >= "2012-01-01") {
        return { eligible: true, isQuota: false };
      }
      if (d >= "2011-10-01" && d <= "2011-12-31") {
        if (ownMatches >= 6) {
          return {
            eligible: false,
            isQuota: false,
            reason: "Kendi kategorisinde 6+ maçta oynadığı için alt yaşta oynayamaz",
          };
        }
        return {
          eligible: true,
          isQuota: true,
          reason: "01.10.2011–31.12.2011 Kontenjan (En fazla 2 oyuncu)",
        };
      }
      return {
        eligible: false,
        isQuota: false,
        reason: "U15 için 01.01.2012 ve sonrası (veya 01.10.2011–31.12.2011 kontenjan) gerekir",
      };

    case "Çorum Süper Amatör Ligi-U14":
      if (d >= "2013-01-01") {
        return { eligible: true, isQuota: false };
      }
      if (d >= "2012-10-01" && d <= "2012-12-31") {
        if (ownMatches >= 6) {
          return {
            eligible: false,
            isQuota: false,
            reason: "Kendi kategorisinde 6+ maçta oynadığı için alt yaşta oynayamaz",
          };
        }
        return {
          eligible: true,
          isQuota: true,
          reason: "01.10.2012–31.12.2012 Kontenjan (En fazla 2 oyuncu)",
        };
      }
      return {
        eligible: false,
        isQuota: false,
        reason: "U14 için 01.01.2013 ve sonrası (veya 01.10.2012–31.12.2012 kontenjan) gerekir",
      };

    case "Çorum Süper Amatör Ligi-U13":
      if (d >= "2013-01-01") return { eligible: true, isQuota: false };
      if (d >= "2012-10-01" && d <= "2012-12-31") {
        return { eligible: true, isQuota: true, reason: "2012 Son Çeyrek Kontenjan" };
      }
      return { eligible: false, isQuota: false };

    case "U12":
      return { eligible: d >= "2014-01-01", isQuota: false };

    case "U11":
      return { eligible: d >= "2015-01-01", isQuota: false };

    default:
      return { eligible: true, isQuota: false };
  }
}

export function validateSquadRoster(
  players: SquadPlayer[],
  categoryKey: string,
  options?: { isGelisimLigi?: boolean }
): { valid: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (players.length > MAX_SQUAD_PLAYERS) {
    errors.push(`Kadro en fazla ${MAX_SQUAD_PLAYERS} futbolcudan oluşabilir.`);
  }

  let quotaCount = 0;
  let foreignCount = 0;

  for (const p of players) {
    const res = checkPlayerEligibility(p, categoryKey);
    if (!res.eligible) {
      errors.push(`${p.full_name}: ${res.reason || "Kategori uygun değil"}`);
    } else if (res.isQuota) {
      quotaCount += 1;
    }

    if (p.nationality_status === "yabanci_izinsiz") {
      errors.push(`${p.full_name}: Yabancı uyruklu oyuncu için oturma izni/tescil koşulu sağlanmıyor.`);
    } else if (p.nationality_status === "yabanci_izinli") {
      foreignCount += 1;
    }
  }

  const quotaLimit = getCategoryQuotaLimit(categoryKey);
  if (quotaLimit !== null && quotaCount > quotaLimit) {
    errors.push(`Kontenjan sınırı aşıldı (${quotaCount}/${quotaLimit}).`);
  }

  const foreignLimit = getForeignPlayerLimit(categoryKey, options);
  if (foreignLimit !== null && foreignCount > foreignLimit) {
    errors.push(`Yabancı uyruklu oyuncu sınırı aşıldı (${foreignCount}/${foreignLimit}).`);
  }

  if (normalizeCategoryKey(categoryKey) === "Çorum Süper Amatör Ligi-U19") {
    warnings.push("Kemik yaşı itiraz/re'sen tespit halinde tıp fakültesi veya devlet hastanesi raporu gerekir.");
  }

  return { valid: errors.length === 0, errors, warnings };
}

export interface LineupPlayerRef {
  id: string;
  full_name: string;
  jersey_number?: number | null;
  position?: string | null;
}

export function isPlayerAlreadyInLineup<T extends LineupPlayerRef>(
  lineup: Record<number, T | null | undefined>,
  playerId: string,
  targetSlotIndex: number
): boolean {
  return Object.entries(lineup).some(([slotKey, assigned]) => {
    if (!assigned) return false;
    return assigned.id === playerId && Number(slotKey) !== targetSlotIndex;
  });
}

export function deduplicateLineupMap<T extends LineupPlayerRef>(
  lineup: Record<number, T | null | undefined>
): Record<number, T | null> {
  const seenIds = new Set<string>();
  const cleaned: Record<number, T | null> = {};

  const sortedKeys = Object.keys(lineup)
    .map((k) => Number(k))
    .sort((a, b) => a - b);

  for (const idx of sortedKeys) {
    const item = lineup[idx];
    if (!item) {
      cleaned[idx] = null;
      continue;
    }
    if (seenIds.has(item.id)) {
      cleaned[idx] = null;
      continue;
    }
    seenIds.add(item.id);
    cleaned[idx] = item;
  }

  return cleaned;
}