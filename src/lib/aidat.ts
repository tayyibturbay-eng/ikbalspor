/**
 * Aidat dönem etiketleri — tek doğru sözlük.
 *
 * Veritabanında dönem "YYYY-AA" (ör. "2026-12") olarak SAKLANIR ve veri
 * formatı olarak da öyle kalır (input value, sorgular, API gövdeleri);
 * kullanıcıya ise her zaman Türkçe ay adıyla ("Aralık 2026") GÖSTERİLİR.
 *
 * BU DOSYA web ve mobil depolarda BİREBİR AYNI (byte-identical) tutulur —
 * bir depodaki kopyaya dokunduysan diğerine de aynı içeriği kopyala.
 */

const TR_AYLAR = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
] as const;

/** "2026-12" → "Aralık 2026". Geçersiz veya boş girdi olduğu gibi döner. */
export function aidatDonemEtiketi(donem: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(donem ?? "").trim());
  if (!m) return donem;
  const ay = Number(m[2]);
  if (ay < 1 || ay > 12) return donem;
  return `${TR_AYLAR[ay - 1]} ${m[1]}`;
}

/** İçinde bulunulan dönem, veri formatında ("YYYY-AA"), ör. "2026-12". */
export function simdininDonemi(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
