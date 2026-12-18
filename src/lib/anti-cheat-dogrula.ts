// src/lib/anti-cheat-dogrula.ts
//
// REFLEKS KALECİ — sunucu tarafı gönderim doğrulaması (anti-cheat).
// /api/player/game "kaydet" isteğinin gövdesini, tabloya dokunmadan önce
// akıl sınırlarından geçirir. Saf fonksiyon: Supabase/ağ yok, bağımlılık yok
// — Node ile doğrudan test edilebilir.
//
// EŞİKLER MOBİL OYUN MANTIĞINDAN TÜRETİLDİ (mobil depo yalnız OKUNDU):
//   ikbalspor-mobil-2/src/lib/refleks-game.ts
//     • TUR_SURESI_MS = 30_000 — tur süresi SABİT; oyun erken bitirme yolu yok.
//     • Kurtarış puanı = round((100 + hız bonusu[0..100]) × seri çarpanı[1|1.2|1.5|2])
//       → TEK kurtarış en fazla 400, en az 100 puan.
//     • SKOR_TAVANI = 25_000 (18.12'de 10.000'den yükseltildi; eski tavan
//       meşru oyuncuyu yakaladığı için) — gerçek istemci skoru bu tavana
//       klempler; üstündeki her değer oyunun kendisinden GELEMEZ.
//   ikbalspor-mobil-2/src/features/player/PlayerRefleksGameScreen.tsx
//     • Kurtarıştan sonra sonraki top SONRAKI_TOP_MS − 60 = 260 ms sonra doğar;
//       reaksiyon 0 ms sayılsa bile 30 sn'de ≲115 kurtarış → ≲46k ham puan.
//       Gerçekçi insan tavanı bunun çok altında; meşru oyuncuyu asla
//       yakmayalım diye insan payı bırakmıyoruz, sözleşme tavanını kullanıyoruz.
//
// ORAN TAVANI: kurtarış başına en fazla 400 puan ve en kısa döngü 260 ms →
// 30 sn'lik turun MAKİNE tavanı ≈46.000. SKOR_TAVANI (25.000) bunun altında
// tutulan sözleşme sınırıdır: istemci skoru bu tavana klempler; üstü isteğin
// gerçek oyundan gelmediğinin kanıtıdır → sunucu mutlak tavan olarak reddeder.
// vurus alanı geldiğinde oran kesin doğrulanır (vurus × [100..400] + maxVurus).
//
// KOD ADI: "kullanıcıdan gelen hiçbir şeye güvenme". Alanlar YOKSA eski
// istemci davranışı aynen devam eder (mobil şu an yalnız {hafta, skor}
// gönderir); süreMs/vurus/turId alanları geldiği anda katı doğrulanır.

/**
 * Sunucunun kabul ettiği en büyük tur skoru (istemci tavanıyla aynı sözleşme).
 * 18.12: 10.000 → 25.000 — eski tavan meşru oyuncuyu yakalıyordu. Kesin
 * makine tavanı ~46.000 (30 sn ÷ 260 ms × 400 puan); 25.000 meşru insan
 * skorunun üstünde, otomasyonun altında kalacak sözleşme sınırıdır.
 * Mobil refleks-game.ts SKOR_TAVANI ile birebir aynı tutulur.
 */
export const SKOR_TAVANI = 25_000;
/** Tur süresi — refleks-game.ts TUR_SURESI_MS. */
export const TUR_SURESI_MS = 30_000;
/** Tek kurtarışın puan aralığı — kurtarisPuani() matematiği. */
export const PUAN_KURTARIS_MIN = 100;
export const PUAN_KURTARIS_MAX = 400;
/** Kurtarışlar arası en kısa döngü (makine sınırı) — SONRAKI_TOP_MS − 60. */
export const KURTARIS_DONGUSU_MIN_MS = 260;
/** Tur süresi kabulü için tanınan pay: sabit 30 sn'lik turun zamanlayıcı adımları. */
export const SURE_TAVAN_PAYI_MS = 5_000;

/** Kullancıya gösterilecek mesajlar — Türkçe, eşik/hile tekniği sızdırmaz. */
export const MESAJ_SKOR =
  "Gönderdiğin skor kabul edilebilir sınırların dışında görünüyor. Oyunu normal şekilde tamamlayıp tekrar dene.";
export const MESAJ_SURE =
  "Bu süre bir Refleks turuyla uyuşmuyor. Oyunu tamamlayıp tekrar göndermeyi dene.";
export const MESAJ_ISTATISTIK =
  "Bu turun skor ve vuruş sayıları birbirini tutmuyor. Oyunu tamamlayıp tekrar göndermeyi dene.";
export const MESAJ_TUR_KIMLIGI =
  "Tur kimliği geçerli görünmüyor. Lütfen oyunu tekrar tamamlayıp gönder.";
export const MESAJ_MUKERRER = "Bu turun skoru daha önce kaydedilmiş.";

export type RedSonucu = {
  ok: false;
  /** HTTP durumu */
  durum: number;
  /** Makine-okunur kod (istemci logları için; kullanıcı mesajı değildir) */
  kod: string;
  /** Kullanıcıya gösterilecek Türkçe mesaj */
  mesaj: string;
};

export type KayitDogrulamaSonucu =
  | {
      ok: true;
      /** Doğrulanmış skor (0..SKOR_TAVANI tam sayı) */
      skor: number;
      /** Gönderildiyse sadeleştirilmiş tur kimliği (idempotency anahtarı) */
      turId: string | null;
      /** Gönderildiyse tur süresi (ms) */
      sureMs: number | null;
      /** Gönderildiyse kurtarış (vuruş) sayısı */
      vurus: number | null;
    }
  | RedSonucu;

function reddet(durum: number, kod: string, mesaj: string): RedSonucu {
  return { ok: false, durum, kod, mesaj };
}

/** Yalnızca sonlu tam sayı kabul eder: NaN, Infinity, "123", true, null → hayır. */
function tamSayiMi(deger: unknown): deger is number {
  return typeof deger === "number" && Number.isInteger(deger);
}

/**
 * "kaydet" gövdesini doğrular. skor ZORUNLU ve katı tiplidir; süreMs / vurus /
 * turId opsiyoneldir ama GELDİKLERİNDE katı kurallara tabidir (yanlışlarıyla
 * birlikte gelmek, uydurma gönderimin en kolay yakalanan izidir).
 */
export function refleksKayitDogrula(
  govde: Record<string, unknown> | null
): KayitDogrulamaSonucu {
  // 1) SKOR — katı tip: sonlu tam sayı. Number() coercive'u BİLİNÇLİ yok:
  //    "123", true, [] gibi uydurik gövdeler sessizce sayıya dönüşmesin.
  const hamSkor = govde?.skor;
  if (!tamSayiMi(hamSkor)) return reddet(400, "bad_score", MESAJ_SKOR);
  const skor = hamSkor;
  // Negatif ve tavan üstü: gerçek oyun 0..25.000 dışına çıkamaz (bkz. üstteki oran tavanı).
  if (skor < 0 || skor > SKOR_TAVANI) return reddet(400, "bad_score", MESAJ_SKOR);

  // 2) TUR SÜRESİ (opsiyonel alan) — tur süresi oyunda SABİTTİR (30 sn) ve
  //    erken bitirme yoktur; ~25 sn'nin altındaki her iddia fiziksel olarak
  //    imkânsızdır. Üst sınır günde 1 tur + gönderim gecikmesi payıdır.
  let sureMs: number | null = null;
  if (govde?.sureMs != null) {
    if (!tamSayiMi(govde.sureMs) || govde.sureMs <= 0 || govde.sureMs > 24 * 60 * 60 * 1000) {
      return reddet(400, "bad_duration", MESAJ_SURE);
    }
    sureMs = govde.sureMs;
    if (sureMs < TUR_SURESI_MS - SURE_TAVAN_PAYI_MS) {
      return reddet(400, "bad_duration", MESAJ_SURE);
    }
  }

  // 3) VURUŞ SAYISI (opsiyonel alan) — skorla özdeşlikleri:
  //    her kurtarış [100, 400] puan; vurus × 100 alt sınırı İSTEMCİ TAVANI
  //    ile yumuşatılır (ham skor 10k'ya klemplenmiş olabilir).
  let vurus: number | null = null;
  if (govde?.vurus != null) {
    if (!tamSayiMi(govde.vurus) || govde.vurus < 0) {
      return reddet(400, "bad_round_stats", MESAJ_ISTATISTIK);
    }
    vurus = govde.vurus;
    if (skor > vurus * PUAN_KURTARIS_MAX) {
      return reddet(400, "bad_round_stats", MESAJ_ISTATISTIK);
    }
    if (skor < Math.min(vurus * PUAN_KURTARIS_MIN, SKOR_TAVANI)) {
      return reddet(400, "bad_round_stats", MESAJ_ISTATISTIK);
    }
    // Makine sınırının üstünde kurtarış: 260 ms'lik en kısa tur döngüsü bile
    // 30 sn'de ≲115 kurtarışa izin verir; +10 zamanlayıcı payı.
    const maxVurus =
      Math.floor(Math.max(TUR_SURESI_MS, sureMs ?? TUR_SURESI_MS) / KURTARIS_DONGUSU_MIN_MS) + 10;
    if (vurus > maxVurus) {
      return reddet(400, "bad_round_stats", MESAJ_ISTATISTIK);
    }
  }

  // 4) TUR KİMLİĞİ (opsiyonel alan) — mükerrer gönderim reddi için anahtar.
  //    Kimlik kümesi daraltıldı (uuid/taban-sayı taşır); boş/çok kısa/çok uzun
  //    ya da tipli olmayan değerler reddedilir.
  let turId: string | null = null;
  const hamTur = govde?.turId;
  if (hamTur != null) {
    if (typeof hamTur !== "string") return reddet(400, "bad_tur", MESAJ_TUR_KIMLIGI);
    const sade = hamTur.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 96);
    if (sade.length < 4) return reddet(400, "bad_tur", MESAJ_TUR_KIMLIGI);
    turId = sade;
  }

  return { ok: true, skor, turId, sureMs, vurus };
}
