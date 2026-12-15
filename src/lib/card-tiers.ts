/**
 * Kart evreni — TEK KAYNAK. Web ve mobil bu dosyanın BİREBİR AYNI kopyasını
 * taşır; unvan/motto/bant listeleri burada tanımlıdır.
 *
 * Kurallar (kullanıcı tanımı, 2026-12-15):
 *  • Bantlar (OVR): 0-29 Iron · 30-49 Bronze · 50-69 Silver · 70-89 Gold · 90+ Diamond
 *  • Unvan OTOMATİK: en yüksek istatistik + değer bandından türetilir, elle yazılamaz.
 *  • Yalnızca motto değiştirilebilir ve yalnız KART_MOTTOLARI listesinden seçilir
 *    (sunucu doğrular). 6 istatistik × 3 bant = 18 unvan, 18 hazır motto → çakışma az.
 */

export type StatKey =
  | "pace"
  | "shooting"
  | "passing"
  | "dribbling"
  | "defending"
  | "physical";

export const KART_STAT_SIRASI: StatKey[] = [
  "pace",
  "shooting",
  "passing",
  "dribbling",
  "defending",
  "physical",
];

export const STAT_KISA: Record<StatKey, string> = {
  pace: "HIZ",
  shooting: "ŞUT",
  passing: "PAS",
  dribbling: "DRİ",
  defending: "DEF",
  physical: "FİZ",
};

/**
 * İstatistik başına 3 unvan bandı:
 *   düşük (<50) · orta (50-79) · yüksek (≥80)  →  6 × 3 = 18 unvan
 */
export const STAT_UNVANLARI: Record<StatKey, readonly [string, string, string]> = {
  pace: ["Sahanın Rüzgarı", "Hız Şimşeği", "Hız Fırtınası"],
  shooting: ["Gol Adayı", "Bitirici İçgüdü", "Gol Makinesi"],
  passing: ["Pas Çırağı", "Oyun Kurucu", "Saha Maestrosu"],
  dribbling: ["Top Aşığı", "Çalım Ustası", "Dedenin Dansı"],
  defending: ["Siper Bekçisi", "Savunma Duvarı", "Defans Generali"],
  physical: ["Güç Çırağı", "İrade Kalesi", "Demir Bilek"],
};

export type StatValues = Partial<Record<StatKey, number | null | undefined>>;

/** En yüksek istatistik (eşitlikte KART_STAT_SIRASI sırası önceliklidir). */
export function enYuksekStat(degerler: StatValues): { key: StatKey; deger: number } {
  let en: StatKey = "shooting";
  let enD = -1;
  for (const k of KART_STAT_SIRASI) {
    const d = Number(degerler?.[k] ?? 0);
    const g = Number.isFinite(d) ? d : 0;
    if (g > enD) {
      enD = g;
      en = k;
    }
  }
  return { key: en, deger: Math.max(0, enD < 0 ? 0 : enD) };
}

/** Otomatik kart unvanı — sunucu ve iki istemci BUNU kullanır. */
export function otomatikUnvan(degerler: StatValues): string {
  const { key, deger } = enYuksekStat(degerler);
  const bant = deger >= 80 ? 2 : deger >= 50 ? 1 : 0;
  return STAT_UNVANLARI[key][bant];
}

/** Hazır mottolar — motto yalnız bu listeden seçilebilir. */
export const KART_MOTTOLARI: readonly string[] = [
  "Sahada her şey takım için!",
  "Önce mücadele, sonra skor.",
  "Her maç bir final.",
  "Terle gel, iz bırak.",
  "Disiplin yetenekten üstündür.",
  "Bugünün antrenmanı, yarının golü.",
  "Formayı terletmeden çıkarmam.",
  "Hedef belli: zirve.",
  "Küçük adımlar, büyük zaferler.",
  "Pes etmek sözlüğümde yok.",
  "Saha cevap verir, sen oyna.",
  "Birlikte daha güçlüyüz.",
  "Sadakat bir karakter işidir.",
  "Her idman bir adım ileri.",
  "Taraftarın gururu için.",
  "Kalite bir alışkanlıktır.",
  "İkbal için, Çorum için!",
  "Hayal kur, peşinden koş.",
];

export const VARSAYILAN_MOTTO = KART_MOTTOLARI[0];

export type KartKume = "iron" | "bronze" | "silver" | "gold" | "diamond";

/** OVR → kart kümesi (bantlar sabit: 0-29/30-49/50-69/70-89/90+). */
export function kartKumesi(ovr: number): KartKume {
  if (ovr >= 90) return "diamond";
  if (ovr >= 70) return "gold";
  if (ovr >= 50) return "silver";
  if (ovr >= 30) return "bronze";
  return "iron";
}

export const KUME_ETIKET: Record<
  KartKume,
  { label: string; badgeText: string }
> = {
  iron: { label: "Iron Kart", badgeText: "0-29 Iron" },
  bronze: { label: "Bronze Kart", badgeText: "30-49 Bronze" },
  silver: { label: "Silver Kart", badgeText: "50-69 Silver" },
  gold: { label: "Gold Kart", badgeText: "70-89 Gold" },
  diamond: { label: "Diamond Kart", badgeText: "90+ Diamond" },
};
