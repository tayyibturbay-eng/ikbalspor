/**
 * İKBAL MAÇI AYIRT ETMECİ — tek kaynak.
 * Mobil depodaki src/lib/ikbal-mac.ts ile BYTE-IDENTICAL kopyadır.
 *
 * Corumfit senkronu lig genelinin TÜM maçlarını yazar (puan durumu tablosu
 * buna muhtaçtır); paneller ve sporcu ekranları ise YALNIZ kulübümüzün
 * maçlarını göstermelidir. Bu yardımcı o ayrımı yapar.
 */

export type MacAdayi = {
  home_team?: string | null;
  away_team?: string | null;
  title?: string | null;
  opponent?: string | null;
};

function ikbalGecer(s: string | null | undefined): boolean {
  if (!s) return false;
  return s.toLocaleLowerCase("tr-TR").includes("ikbal");
}

/** Maç kulübümüze mi ait? (ev/deplasman/başlıkta "ikbal" veya elle girdiğimiz rakip) */
export function ikbalMacMi(m: MacAdayi): boolean {
  if (ikbalGecer(m.home_team) || ikbalGecer(m.away_team) || ikbalGecer(m.title)) return true;
  // Elle eklenen eski kayıtlar: rakip dolu ama takım alanları boşsa bizim maçtır.
  const rakip = (m.opponent || "").trim();
  const ev = (m.home_team || "").trim();
  const dep = (m.away_team || "").trim();
  if (rakip && !ev && !dep && rakip.toLocaleLowerCase("tr-TR") !== "rakip takım") return true;
  return false;
}
