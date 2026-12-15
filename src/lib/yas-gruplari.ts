/**
 * YAŞ GRUBU HESABI — TFF yaş kategorileri, TEK KAYNAK.
 * Bu dosya web ve mobil repolarda BYTE-IDENTICAL kopyadır; bir tarafta
 * değiştirirsen diğerine de aynen kopyala.
 *
 * FORMÜL:
 *   grup = SEZON_YILI - DOĞUM_YILI          (+1 DEĞİL!)
 *   SEZON_YILI = ay Ağustos veya sonrası ise yıl+1, değilse yıl
 *
 * SONBAHAR-DEVRİ SINIRI: TFF sezonu Ağustos'ta açılır.
 *   Temmuz 2026 → SEZON_YILI 2026 (2025/26 devam eder)
 *   Ağustos 2026 → SEZON_YILI 2027 (2026/27 açılır)
 *
 * ÖRNEK TABLO (bugün Aralık 2026 → SEZON_YILI 2027, yani 2026/27 sezonu):
 *   2013 → 2027-2013 = 14 → U14
 *   2012 → 2027-2012 = 15 → U15
 *   2011 → 2027-2011 = 16 → U16
 *        (eski TAKVİM yılı hatası: 2026-2011 = 15 → U15 YANLIŞ sonucunu
 *         veriyordu; sporcunun yaşı takvim yılında değil sezon devresinde artar)
 *   2010 → 2027-2010 = 17 → U17
 *   2009 → 2027-2009 = 18 → U18 (kulüp grup listesi U18 tutmaz; çağıran U19'a katlar)
 *   2008 → 2027-2008 = 19 → U19
 *
 * 11-19 dışındaki yaşlar için null döner; bekçi değerini çağıran seçer
 * (web: "Minikler" / "Çorum Süper Amatör Ligi"; başka bir yer uydurmasın).
 */

/** Yaş kategorileri sabit listesi (küçükten büyüğe). */
export const YAS_GRUPLARI = [
  "U11",
  "U12",
  "U13",
  "U14",
  "U15",
  "U16",
  "U17",
  "U18",
  "U19",
] as const;

export type YasGrubu = (typeof YAS_GRUPLARI)[number];

/**
 * İçinde bulunulan sezonun bitiş yılını verir (2026/27 sezonu → 2027).
 * getMonth() 0-bazlıdır: 7 = Ağustos. Sezon Ağustos'ta değiştiği için
 * ay >= 7 ise yıl+1, değilse yıl.
 */
export function sezonYili(t: Date = new Date()): number {
  return t.getMonth() >= 7 ? t.getFullYear() + 1 : t.getFullYear();
}

/**
 * Doğum yılından yaş grubu üretir: "U" + (SEZON_YILI - dogumYili).
 * Örn. Aralık 2026'da dogumYili=2011 → "U16"; 2013 → "U14".
 * Aralık 11-19 dışındaysa null.
 */
export function yasGrubuIcin(
  dogumYili: number,
  t: Date = new Date()
): string | null {
  const yil = Number(dogumYili);
  if (!Number.isFinite(yil)) return null;
  const n = sezonYili(t) - yil;
  if (n < 11 || n > 19) return null;
  return `U${n}`;
}
