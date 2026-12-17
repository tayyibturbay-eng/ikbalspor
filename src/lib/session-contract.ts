// src/lib/session-contract.ts
// ============================================================================
// OTURUM İMZALAMA SÖZLEŞMESİ — TEK KAYNAK.
//
// Üç tüketici:
//   1. staff-session.ts  — Node: createHmac ile personel oturumu üretir/doğrular.
//   2. player-session.ts — Node: sporcu oturumu üretir/doğrular.
//   3. middleware.ts     — Edge: rate-limit kova anahtarını türetmek için imzayı
//      DOĞRULAMAK zorundadır; Node "crypto" edge'e taşınamadığından doğrulama
//      orada Web Crypto ile yürür. Sabitlerin tamamı (çerez/başlık adları,
//      gizli anahtar kuralları) BU dosyadan gelir.
//
// SÖZLEŞME (biçim):
//   token  = base64url(JSON payload) + "." + base64url(HMAC-SHA-256(gizli, govde))
//   - govde, base64url DİZİSİnin kendisidir (JSON baytlarının değil);
//   - imza karşılaştırması her iki yaklaşımda da sabit zamanlıdır;
//   - payload en az `exp` (epoch ms) ve türüne özgü rol/alan alanlarıyla doğrulanır.
//
// Biçimi değiştirmek: bu dosyayı değiştirmek YETMEZ — Node imzalaması ve edge
// Web Crypto doğrulaması BİRLİKTE güncellenmelidir. Sabitleri değiştirmek ise
// tek dosya değişikliğidir; üç tüketici de otomatik hizalanır.
//
// Bu dosya EDGE-GÜVENLİ kalmalıdır: hiçbir import içermemeli, özellikle Node
// "crypto" / next / supabase bağımlılığı almamalıdır (middleware bundle'ına girer).
// ============================================================================

/** Personel oturumu çerezi (panel) — staff-session.ts bu adı re-export eder. */
export const STAFF_CEREZ_ADI = "ikbal_staff";

/** Sporcu oturumu çerezi (sporcu paneli) — player-session.ts re-export eder. */
export const OYUNCU_CEREZ_ADI = "ikbal_player";

/** Mobil (React Native) cookie jar olmadığı için çerezin taşıdığı başlıklar. */
export const STAFF_OTURUM_BASLIGI = "x-staff-session";
export const OYUNCU_OTURUM_BASLIGI = "x-player-session";

/** SESSION_SECRET için kabul edilen en az uzunluk. Daha kısayı üretimde
 *  oturum ÜRETMEMİ durdurur (Node tarafı throw), edge tarafında kimlik
 *  çıkarmayı kapatır (rate-limit IP kovasına düşer). */
export const GIZLI_SIR_MINIMUM_UZUNLUK = 16;

/** Yerel geliştirmede SESSION_SECRET tanımsızsa kullanılan anahtar.
 *  Üretimde asla kullanılmaz (NODE_ENV kontrolü imzalayan tarafta yapılır). */
export const DEV_ANAHTAR = "ikbal-gelistirme-anahtari-dev-only";

/** SESSION_SECRET ham değerinin aynı normalizasyonu: Vercel'e tırnaklı
 *  yapıştırılan değerler ve kuyruk boşlukları imzayı sessizce bozmasın. */
export function gizliSirNormalizeEt(ham: string | undefined | null): string {
  return (ham || "").replace(/['"]/g, "").trim();
}

/**
 * İmzalama/doğrulamanın kullanacağı gizli anahtar; ASLA throw etmez.
 *   - yeterli uzunlukta SESSION_SECRET → kendisi,
 *   - üretimde eksik/kısa → null (Node tarafı kendi hatasını vererek üretimi
 *     keser; edge yalnız kimlik çıkarmayı kapatır),
 *   - üretim dışı eksik/kısa → DEV_ANAHTAR (üreticiyle doğrulayıcının
 *     yerelde AYNI anahtarı görmesi için; üretim davranışını etkilemez).
 */
export function imzalamaGizliSiri(): string | null {
  const s = gizliSirNormalizeEt(process.env.SESSION_SECRET);
  if (s.length >= GIZLI_SIR_MINIMUM_UZUNLUK) return s;
  if (process.env.NODE_ENV === "production") return null;
  return DEV_ANAHTAR;
}
