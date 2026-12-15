import { sezonYili, yasGrubuIcin } from "@/lib/yas-gruplari";

export const AGE_GROUPS = [
  "Minikler",
  "U11",
  "U12",
  "U13",
  "U14",
  "U15",
  "U16",
  "U17",
  "U19",
  "Çorum Süper Amatör Ligi",
] as const;

export type AgeGroup = (typeof AGE_GROUPS)[number];

/**
 * Doğum tarihi → yaş grubu. Formül TEK KAYNAK'TAN gelir (yas-gruplari.ts):
 * TFF sezon yılı kullanılır, takvim yılı değil — grup = sezonYili - dogumYili.
 * Örnek: Aralık 2026 → sezon 2027 → 2011 doğumlu → 2027-2011 = U16.
 * (Eski takvim yılı hesabı 2026-2011 = U15 veriyordu; sezon Ağustos'ta
 * açıldığı için sonbahardayken doğum yılına eklenen grup bir yıl düşük kalıyordu.)
 *
 * Bekçi değerler: U11 altı → "Minikler", U19 üstü → SAL. Kulüp grup listesi
 * U18 tutmadığı için U18 → "U19"a katlanır (eski davranış korundu).
 */
export function calcAgeGroupFromBirthDate(
  birthDate?: string | null,
  referans: Date = new Date()
): AgeGroup {
  if (!birthDate) return "Minikler";
  const birthYear = parseInt(birthDate.slice(0, 4), 10);
  if (Number.isNaN(birthYear)) return "Minikler";

  const grup = yasGrubuIcin(birthYear, referans);
  if (grup === "U18") return "U19"; // AGE_GROUPS'ta U18 yok; eski kural
  if (grup && (AGE_GROUPS as readonly string[]).includes(grup)) {
    return grup as AgeGroup;
  }
  return sezonYili(referans) - birthYear >= 20
    ? "Çorum Süper Amatör Ligi"
    : "Minikler";
}

export function resolveAgeGroupByAgeOrText(
  age?: number | null,
  fallbackText = ""
): AgeGroup {
  if (typeof age === "number" && !Number.isNaN(age)) {
    if (age <= 10) return "Minikler";
    if (age >= 20) return "Çorum Süper Amatör Ligi";
    if (age === 18) return "U19";
    const match = `U${age}` as AgeGroup;
    if (AGE_GROUPS.includes(match)) return match;
  }

  const upper = fallbackText.toLocaleUpperCase("tr-TR");
  if (
    upper.includes("MİNİKLER") ||
    upper.includes("MINIKLER") ||
    /\bU10\b/.test(upper)
  ) {
    return "Minikler";
  }

  const uMatch = /\b(U1[1-9])\b/.exec(upper);
  if (uMatch) {
    if (uMatch[1] === "U18") return "U19";
    if (AGE_GROUPS.includes(uMatch[1] as AgeGroup)) {
      return uMatch[1] as AgeGroup;
    }
  }

  if (
    upper.includes("SÜPER AMATÖR") ||
    upper.includes("SUPER AMATOR") ||
    /\bSAL\b/.test(upper)
  ) {
    return "Çorum Süper Amatör Ligi";
  }

  return "Minikler";
}