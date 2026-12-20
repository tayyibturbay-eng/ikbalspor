import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * supabase-js (~250 KB) İLK YÜK JS'ine girmesin diye modül-düzeyinde
 * `createClient()` çağırmak yerine kullanılan tembel erişimci (HomeView
 * deseni, 29be13d — 19.12'de tek kaynağa indirildi).
 *
 * İşlev içindeki dinamik import Turbopack'te gerçek lazy chunk üretir;
 * sayfa ilk boyayı sunucu-verisiyle (initial props) alır, supabase chunk'ı
 * ilk gerçek ihtiyaçta (abonelik / yedek çekim) iner. client.ts kendi
 * singleton'ını tuttuğu için tekrar tekrar çağrı yeni istemci ÜRETMEZ.
 *
 * Abonelikler için önerilen zamanlama (HomeView): sunucu initial'ı varsa
 * requestIdleCallback({timeout:3000}) ile ilk boyadan/LCP yolundan sonra;
 * initial yoksa hemen (chunk indirmesi zaten gerekli).
 */
let vaat: Promise<SupabaseClient> | null = null;
export function sbAsync(): Promise<SupabaseClient> {
  if (!vaat) {
    vaat = import("./client").then((m) => m.createClient());
  }
  return vaat;
}
