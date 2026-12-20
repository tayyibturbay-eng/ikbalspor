import { Player } from "@/types/club";

export const MIN_SQUAD_PLAYERS = 16;
export const MAX_SQUAD_PLAYERS = 21;

export type NationalityStatus = "yerli" | "yabanci_izinli" | "yabanci_izinsiz";

/**
 * K2 (20.12): kamu sayfası /kadro-kur artık players temel tablosunu değil
 * PII'siz players_halka view'ını okuyor; view tam doğum tarihi yerine
 * türetilmiş dogum_yili veriyor (docs/K2-OKUMA-GOÇU.md §b-1 — TFF yaşı
 * sezon çıpalı DOĞUM YILI kuralıdır, yıl yeterli). birth_date alanı bu
 * tipten BİLEREK çıktı: panel roster'ları (MatchResultsTab/PlayersTab)
 * birth_date'i §c-3 personel ucundan almaya devam ediyor.
 */
export type SquadPlayer = Pick<
  Player,
  | "id"
  | "player_code"
  | "full_name"
  | "age_group"
  | "position"
  | "jersey_number"
  | "photo_url"
> & {
  /** players_halka.dogum_yili — birth_date'in ilk 4 hanesi; null = bilgisiz. */
  dogum_yili?: number | null;
  /**
   * View'da BİLEREK YOK (docs/K2-OKUMA-GOÇU.md §b-4): 0.5 NOTICE'ta varlığı
   * doğrulanırsa view'a eklenir; o zamana kadar null/undefined gelir ve
   * kural "0 maç" muamelesi görür (eski 42703 yedek dalının davranışı).
   */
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

/**
 * TFF uygunluk kontrolü — K2'den beri DOĞUM YILI (dogum_yili) üzerinden.
 * Eski tarih kıyaslarının çoğu 1 Ocak sınırıydı (d >= "2013-01-01" ⇔
 * dogum_yili >= 2013 → BİREBİR aynı sonuç). Tek istisna Ekim-1 kontenjan
 * pencereleriydi (U15:2011, U13/U14:2012); yıl çeyrek ayırt edemediği için
 * o pencereler doğum yılının tamamına gevşedi — insan onaylı kabül, bkz.
 * docs/K2-OKUMA-GOÇU.md §b-1 (sezon çıpası 2026). Çeyrek-hassas doğrulama
 * gerekirse /api/squad/validate ucu yazılır (ayrı iş).
 */
export function checkPlayerEligibility(
  player: SquadPlayer,
  categoryKey: string
): EligibilityResult {
  const normalized = normalizeCategoryKey(categoryKey);
  const y =
    typeof player.dogum_yili === "number" && Number.isFinite(player.dogum_yili)
      ? player.dogum_yili
      : null;
  // own_category_matches_count view'da yok → pratikte hep 0 (bkz. SquadPlayer
  // üstündeki not); "6+ maç" bloğu kolon view'a eklenirse yeniden anlam kazanır.
  const ownMatches = Number(player.own_category_matches_count ?? 0);

  if (normalized === "Çorum Süper Amatör Ligi-GENEL") {
    return { eligible: true, isQuota: false };
  }
  if (y === null) {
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
      // Tam yaş yerine sezon çıpası (2026): "10 ve altı" = 2016+ doğumlu.
      // BİLİNÇLİ anlam değişimi (K2): yıl sonunda 10 yaşını sürmekte olan
      // geç-2015 doğumluyu eski kod alıyordu; TFF kuralı doğum yılı kuralıdır.
      const isTenOrUnder = y >= 2016 || player.age_group === "Minikler";
      return { eligible: isTenOrUnder, isQuota: false };
    }

    case "Çorum Süper Amatör Ligi-U19":
      if (y >= 2008 && y <= 2011) {
        return { eligible: true, isQuota: false };
      }
      if (y === 2007) {
        return {
          eligible: true,
          isQuota: true,
          reason: "2007 Kontenjan (Kaleci dahil en fazla 3 oyuncu)",
        };
      }
      return {
        eligible: false,
        isQuota: false,
        reason: "U19 için 2008–2011 doğum yılları (veya 2007 kontenjan) gerekir",
      };

    case "Çorum Süper Amatör Ligi-U17":
      return {
        eligible: y >= 2010,
        isQuota: false,
        reason: y >= 2010 ? undefined : "U17 için 2010 doğum yılı ve sonrası gerekir",
      };

    case "Çorum Süper Amatör Ligi-U16":
      return {
        eligible: y >= 2011,
        isQuota: false,
        reason: y >= 2011 ? undefined : "U16 için 2011 doğum yılı ve sonrası gerekir",
      };

    case "Çorum Süper Amatör Ligi-U15":
      if (y >= 2012) {
        return { eligible: true, isQuota: false };
      }
      // Eski pencere 01.10–31.12.2011'di; yıl çeyrek ayırt edemez → tüm
      // 2011 doğumlular kontenjan sayılır (§b-1 onaylı gevşeme).
      if (y === 2011) {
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
          reason: "2011 Doğum Yılı Kontenjanı (En fazla 2 oyuncu)",
        };
      }
      return {
        eligible: false,
        isQuota: false,
        reason: "U15 için 2012 ve sonrası doğum yılı (veya 2011 kontenjanı) gerekir",
      };

    case "Çorum Süper Amatör Ligi-U14":
      if (y >= 2013) {
        return { eligible: true, isQuota: false };
      }
      // Eski pencere 01.10–31.12.2012 → yıl kuralında tüm 2012 (§b-1).
      if (y === 2012) {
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
          reason: "2012 Doğum Yılı Kontenjanı (En fazla 2 oyuncu)",
        };
      }
      return {
        eligible: false,
        isQuota: false,
        reason: "U14 için 2013 ve sonrası doğum yılı (veya 2012 kontenjanı) gerekir",
      };

    case "Çorum Süper Amatör Ligi-U13":
      if (y >= 2013) return { eligible: true, isQuota: false };
      // Eski "2012 son çeyrek" → yıl kuralında tüm 2012 (§b-1).
      if (y === 2012) {
        return { eligible: true, isQuota: true, reason: "2012 Doğum Yılı Kontenjanı" };
      }
      return { eligible: false, isQuota: false };

    case "U12":
      return { eligible: y >= 2014, isQuota: false };

    case "U11":
      return { eligible: y >= 2015, isQuota: false };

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

  return { valid: errors.length === 0, errors, warnings };
}