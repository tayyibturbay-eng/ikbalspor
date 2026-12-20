// src/lib/rate-limit-upstash.ts
// ============================================================================
// KALICI (Upstash tabanlı) HIZ SAYAÇLARI — FAZ 2 §2.5.1 / §2.5.2.
//
// NEDEN: src/lib/rate-limit.ts bellek içi Map kullanır; serverless'ta her
// Lambda kendi sayacını tuttuğu için PIN brute-force sınırı semboliktir.
// Bu yardımcı, UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN tanımlıysa
// sayacı Upstash Redis'te tutar → tüm Lambda örnekleri TEK sayacı görür.
//
// FELSEFE (middleware ile birebir aynı):
//   • Env yoksa            → bellek içi sinirla'ya düş (bugünkü davranış).
//   • Env BOZUKSA          → kurulumu try/catch ile yut, bellek içine düş.
//   • Upstash erişilemezse → ağ hatasını yut, bellek içine düş (FAIL-OPEN:
//     limit altyapısının kendisi iş akışını kırmaz; kullanıcı asla kilitlenmez).
// Fonksiyon HİÇBİR KOŞULDA throw etmez.
//
// API: sureliSinir(anahtar, limit, pencereSaniye) → SinirSonuc. Dönüş tipi
// rate-limit.ts'tekiyle AYNI olduğu için mevcut `sinirYaniti(sonuc)` çağrıları
// olduğu gibi çalışmaya devam eder (kayan pencerede reset zamanı Upstash'ın
// "reset" alanından saniyeye çevrilir).
//
// Kullanım notu: Upstash dalı ASENKRON olduğu için çağıran taraf `await`
// etmelidir; bellek içi dalda await etkisizdir. Orta yol: her zaman await.
// ============================================================================

import { Ratelimit, type Duration } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { sinirla, type SinirSonuc } from "@/lib/rate-limit";

// Bozuk/tırnaklı yapıştırılmış env, import anında patlayıp route'u öldürmesin
// (17.12 MIDDLEWARE_INVOCATION_FAILED dersi burada da geçerli). Tek Redis
// örneği burada kurulur; (limit, pencere) başına Ratelimit örneği aşağıda.
let REDIS_SINGLETON: Redis | null = null;
try {
  const hamUrl = process.env.UPSTASH_REDIS_REST_URL;
  const hamToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (hamUrl && hamToken) {
    const temizle = (v: string) => v.trim().replace(/^["']+|["']+$/g, "").trim();
    const url = temizle(hamUrl);
    const token = temizle(hamToken);
    new URL(url); // geçersizse throw → catch → null → bellek içi fallback
    REDIS_SINGLETON = new Redis({ url, token });
  }
} catch (hata) {
  REDIS_SINGLETON = null;
  console.error(
    "[rate-limit-upstash] Upstash devre dışı (env hatalı), bellek içi sayaca düşüldü:",
    String((hata as Error)?.message || hata).slice(0, 160)
  );
}

// slidingWindow limit + pencere'yi constructor'a gömer → her (limit, pencere)
// kombinasyonu için ayrı Ratelimit örneği gerekir. Kullanılan kombinasyon
// sayısı çok az; anahtar → örnek önbelleği.
const ORNEKLER = new Map<string, Ratelimit>();

function ornekAl(limit: number, pencereSn: number): Ratelimit | null {
  if (!REDIS_SINGLETON) return null;
  const anahtar = `${limit}/${pencereSn}s`;
  let ornek = ORNEKLER.get(anahtar);
  if (!ornek) {
    try {
      const pencere: Duration = `${pencereSn} s`;
      ornek = new Ratelimit({
        redis: REDIS_SINGLETON,
        limiter: Ratelimit.slidingWindow(limit, pencere),
        // middleware'ın rl:genel / rl:sik kovalarından ayrı önek.
        prefix: `rl:app:${limit}:${pencereSn}s`,
      });
    } catch {
      return null;
    }
    ORNEKLER.set(anahtar, ornek);
  }
  return ornek;
}

/**
 * Kalıcı hız sayacı. Env tanımlıysa Upstash'ta, değilse/ağ hatasında bellek
 * içinde sayar. Asla throw etmez (fail-open).
 * @param anahtar   kova anahtarı (ör. "pin:player:1.2.3.4:SPR123")
 * @param limit     pencere başına izin verilen istek sayısı
 * @param pencereSn pencere uzunluğu, SANİYE (15 dk = 900, 1 saat = 3600)
 */
export async function sureliSinir(
  anahtar: string,
  limit: number,
  pencereSn: number
): Promise<SinirSonuc> {
  const bellekIci = (): SinirSonuc => sinirla(anahtar, limit, pencereSn * 1000);

  const ornek = ornekAl(limit, pencereSn); // REDIS_SINGLETON yoksa null
  if (!ornek) return bellekIci(); // env yok/bozuk → bugünkü bellek içi davranış

  try {
    const { success, remaining, reset } = await ornek.limit(anahtar);
    // runtime=nodejs olduğu için `pending` beklemeye gerek yok (Edge/CF işi).
    return {
      izinli: success,
      kalan: Math.max(0, remaining),
      // Upstash "reset" = unix ms; kalan saniyeye çevrilir (sinirYaniti kullanır).
      sifirlanmaSn: Math.max(0, Math.ceil((reset - Date.now()) / 1000)),
    };
  } catch (hata) {
    // Upstash erişilemez → FAIL-OPEN: bellek içi sayaçla devam (iş akışı kırılmaz).
    console.error(
      "[rate-limit-upstash] Upstash erişilemedi, bellek içi sayaca düşüldü:",
      String((hata as Error)?.message || hata).slice(0, 160)
    );
    return bellekIci();
  }
}
