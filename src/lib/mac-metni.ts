/**
 * Maç metni yardımcıları — skorboard, ana sayfa fikstürü ve ana görünüm
 * arasında paylaşılan tek kaynak. Türkçe karşılaştırma bilinçli olarak
 * toLocaleLowerCase("tr-TR") ile yapılır: /i regex bayrağı "İ" (U+0130) ile
 * "i"yi eşleştirmez ve kulüp adları kaçırılıyordu (18.12 denetimi).
 */

const ATILACAK_KELIMELER = new Set([
  "çorum",
  "spor",
  "kulübü",
  "kulup",
  "sk",
  "fk",
  "gençlik",
  "belediye",
  "genç",
  "idman",
  "ocağı",
]);

/** Uzun takım adları için üç-dört harfli saha kodu (İKB, OKA, İGÜ…). */
export function kisaKod(ad: string): string {
  const norm = ad.toLocaleLowerCase("tr-TR");
  if (/çorum\s*ikbal/.test(norm) || /ikbal\s*spor/.test(norm)) return "İKB";
  const kalan = ad
    .split(/\s+/)
    .filter(Boolean)
    .filter(
      (t) =>
        !ATILACAK_KELIMELER.has(t.toLocaleLowerCase("tr-TR")) &&
        !/^u\d+$/.test(t.toLocaleLowerCase("tr-TR"))
    );
  const base = kalan.join(" ") || ad;
  const words = base.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1].slice(0, 2)).toLocaleUpperCase("tr-TR");
  }
  return base.slice(0, 3).toLocaleUpperCase("tr-TR");
}

/** Fikstürde rakibi olmayan hafta ("BAY") maç değildir. */
export function bayHaftaMi(...adlar: (string | null | undefined)[]): boolean {
  return adlar.some(
    (a) =>
      Boolean(a) &&
      /^bay\b/.test(String(a).trim().toLocaleLowerCase("tr-TR"))
  );
}

/** "Belirtilmedi" vb. yer tutucular saha adı sayılmaz. */
export function sahaAdiMi(raw: string): boolean {
  const low = (raw || "").trim().toLocaleLowerCase("tr-TR");
  if (!low || low === "-" || low === "—") return false;
  return !(
    low.startsWith("belirtilmedi") ||
    low.startsWith("belirtilmemiş") ||
    low.startsWith("belirlenmedi")
  );
}
