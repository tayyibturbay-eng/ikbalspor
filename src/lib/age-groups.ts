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

/* ------------------------------------------------------------------ */
/* TFF UYGUNLUK MOTORU (sezon çıpalı)                                  */
/* ------------------------------------------------------------------ */

/**
 * Motor kategorileri = AGE_GROUPS'un U kısımları (U18 yok → U19 katlar)
 * + TEK YETİŞKİN lig: SAL. KULÜP 1. AMATÖR'DE DEĞİL (kullanıcı kararı
 * 16.12.2026) — 1. Amatör motora KASITLI OLARAK alınmadı; saklanacak
 * yetişkin değeri her zaman "Çorum Süper Amatör Ligi"dir.
 */
const U_KATEGORILERI = [
  "U11",
  "U12",
  "U13",
  "U14",
  "U15",
  "U16",
  "U17",
  "U19",
] as const;
export type UKategori = (typeof U_KATEGORILERI)[number];
export type TffKategori = UKategori | "SAL";

/**
 * DOĞUM YILI → UYGUN KATEGORİLER (aşağıdan yukarı uygunluk, TFF maddeleri).
 * SEZON ÇIPASI: sezonYili() kullanılır — hardcoded yıl yok. 2026/27 sezonu
 * (S=2027) için ürettiği tablo:
 *
 *   U19: 2008–2011 (n∈[16,19]) · U17: {2010,2011} · U16: {2011,2012}
 *   U15: {2012,2013} · U14: {2013,2014} · U13: {2014,2015} · ... (n = S − doğum)
 *
 * Kural: her kategori kendi doğal yılını (n=k) + BİR YAŞ KÜÇÜĞÜNÜ (n=k−1)
 * ağırlar. U19 ayrıca kulüp listesinde U18 olmadığı için 17 ve 16 yaşlarındaki
 * oyuncuları da ağırlar (n∈[16,19] → U19 = 2008–2011). Net örnek:
 * 2013'lü U17'ye GİREMEZ — en fazla U15 (uygun = {U15, U14}).
 *
 * YETİŞKİN LİGLER (TFF/koordine maddesi, Aralık 2026):
 *  - SÜPER AMATÖR LİG (SAL): 2011 ve ÖNCESİ doğumlular oynar (formülde n ≥ 16;
 *    S=2027 → doğum ≤ 2011). NOT: 2006 ve sonrası doğumlu en fazla 5 futbolcu
 *    isim listesine yazılabilir — kota detayı UI'ya taşınmaz, motor yalnız
 *    uygunluk üretir.
 *  - 1. AMATÖR: kulüp bu ligde DEĞİL → motora alınmadı (16.12.2026 kararı).
 *  - 2012 ve sonrası (n ≤ 15) HİÇBİR yetişkin lige uygun DEĞİL (motor reddeder).
 */
export function uygunKategoriler(
  birthDate?: string | null,
  seasonYear?: number
): TffKategori[] {
  if (!birthDate) return [];
  const dogumYili = parseInt(birthDate.slice(0, 4), 10);
  if (Number.isNaN(dogumYili)) return [];
  const S = Number.isFinite(seasonYear as number)
    ? (seasonYear as number)
    : sezonYili();
  const n = S - dogumYili; // sezon devresi içindeki yaş

  const liste: TffKategori[] = [];
  // En üst U kategorisi başta (priorite sırası motor çıktısına gömülüdür).
  if (n >= 16 && n <= 19) liste.push("U19");
  for (let k = 17; k >= 11; k--) {
    if (n === k || n === k - 1) {
      const kat = ("U" + k) as UKategori;
      if (!liste.includes(kat)) liste.push(kat);
    }
  }
  // Doğum ≤ S−16 (2026/27 → 2011 ve öncesi) → yetişkin: yalnız SAL.
  if (n >= 16) {
    liste.push("SAL");
  }
  return liste;
}

/**
 * Lig etiketi → motor kategorisi. "U17 LİGİ"→U17, "U16 LİGİ"→U16,
 * "U18 LİGİ"→U19 (kulüp listesinde U18 yok; katlama calcAgeGroup'takiyle aynı),
 * "SÜPER AMATÖR LİGİ"/"SAL"→SAL; "1. AMATÖR LİGİ"→null (kulübün ligi değil).
 * "TÜMÜ"/"GENEL"/eşleşmeyen → null (aktif lig sayılmaz).
 */
export function ligEtikettenKategori(
  ham?: string | null
): TffKategori | null {
  if (!ham) return null;
  const u = ham
    .toLocaleUpperCase("tr-TR")
    .replace(/[^A-Z0-9ÇĞİÖŞÜ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!u) return null;
  if (u === "TÜMÜ" || u === "TUMU" || u === "GENEL" || u === "ALL") return null;
  if (u === "SAL" || /SÜPER\s*AMATÖR|SUPER\s*AMATOR/.test(u)) return "SAL";
  // "1. Amatör" kulübün ligi değil → aktif sayılmaz (null'a düşer).
  const m = /U\s*(\d{1,2})/.exec(u); // tire/nokta boşluğa döndü: "U 17", "U 14 2014"
  if (m) {
    const sayi = Number(m[1]);
    if (sayi === 18 || sayi === 19) return "U19";
    if (sayi >= 11 && sayi <= 17) return ("U" + sayi) as UKategori;
  }
  return null;
}

/** Motor kategorisi → players.age_group'ta saklanabilir değer (AgeGroup). */
function kategoriAgeGroup(k: TffKategori): AgeGroup {
  // AGE_GROUPS'ta tek yetişkin değeri var.
  if (k === "SAL") return "Çorum Süper Amatör Ligi";
  return k as AgeGroup; // U11–U19 hepsi AGE_GROUPS'ta var (U18 motor üretmez)
}

/**
 * Sporcunun GÖSTERİLECEK kategorisi = uygun olduğu kategorilerden AKTİF olan
 * en üstü (aktiflik = o ligin tasks_assignments'ta satırı olması; etiketler
 * ligEtikettenKategori ile çözülür). Öncelik: en üst U kategorisi, hiç aktif
 * U yoksa SAL. Başka aktif aday yoksa — veya sporcu
 * 2012+ olup yetişkin lige uygun değilse — mevcut doğal hesaba (
 * calcAgeGroupFromBirthDate) düşülür; eski davranış korunur.
 */
export function seciliKategori(
  birthDate: string | null | undefined,
  aktifLigEtiketleri: (string | null | undefined)[],
  seasonYear?: number
): AgeGroup {
  const uygun = uygunKategoriler(birthDate, seasonYear);
  const aktif = new Set<TffKategori>();
  for (const etiket of aktifLigEtiketleri) {
    const k = ligEtikettenKategori(etiket);
    if (k) aktif.add(k);
  }
  for (const k of uygun) {
    if (aktif.has(k)) return kategoriAgeGroup(k);
  }
  return calcAgeGroupFromBirthDate(birthDate);
}
