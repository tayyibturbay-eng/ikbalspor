import { createClient } from "@supabase/supabase-js";

export function createServerSupabaseClient(
  useServiceRoleOrToken?: boolean | string
) {
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "")
    .replace(/['"]/g, "")
    .trim()
    .replace(/\/rest\/v1\/?$/i, "")
    .replace(/\/+$/, "");

  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "")
    .replace(/['"]/g, "")
    .trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "")
    .replace(/['"]/g, "")
    .trim();

  const supabaseKey = serviceKey || anonKey;

  // Değerlerin KENDİSİ asla loglanmaz (service-role anahtarı ele geçer).
  // Canlıda ölçülen vaka: Vercel'de NEXT_PUBLIC_SUPABASE_URL'in değeri şifrelenmiş
  // blob metni olarak ("{"v":"v2",...}") duruyordu → dolu ama kullanılamaz.
  // Eski mesaj "url=true, key=true" yazıp hiçbir şey açıklamıyordu.
  if (!supabaseUrl) {
    throw new Error(
      "Sunucu Supabase URL yapılandırması boş. Vercel > Settings > Environment Variables " +
        "içinde NEXT_PUBLIC_SUPABASE_URL tanımlı ve Production ortamına bağlı olmalı."
    );
  }
  if (!supabaseUrl.startsWith("http")) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL http:// veya https:// ile başlamıyor " +
        `(ilk 8 karakter dışındaki içerik gizli, uzunluk=${supabaseUrl.length}). ` +
        "Değer büyük olasılıkla şifrelenmiş blob / kopyala-yapıştır artığı. " +
        "Vercel'de bu değişkeni SENSITIVE olmayan düz metin olarak yeniden ekleyin " +
        "ve yeniden deploy edin (NEXT_PUBLIC_* derleme sırasında pakete gömülür)."
    );
  }
  // 17.12 BONUS FACİASI: service anahtarı yokken SESSİZCE anon anahtara
  // düşülüyordu; panel girişleri çalışıyor sanılırken TÜM yazma uçları RLS'e
  // çarpıp 42501/boş liste üretiyordu ("bonuslarım boş, +/- ölü"). Artık
  // service anahtarı zorunlu — hata, hatayı söyler. (Token'lı eski çağrı
  // yolu istisna: kullanıcı erişim token'ı verildiyse anon tabanlı çalışabilir.)
  if (!serviceKey && typeof useServiceRoleOrToken !== "string") {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY Production ortamında bulunamadı. Vercel → " +
        "Settings → Environment Variables → değişkeni ADI BOŞLUKSUZ ekleyin " +
        "(sb_secret_… ile başlayan secret API key) → Save → Redeploy. " +
        "Anon anahtara sessiz düşürme 17.12'de kasıtlı olarak kaldırıldı."
    );
  }
  if (!supabaseKey) {
    throw new Error(
      "Supabase anahtarı bulunamadı: SUPABASE_SERVICE_ROLE_KEY (önerilir) veya " +
        "NEXT_PUBLIC_SUPABASE_ANON_KEY Production ortamında tanımlı olmalı."
    );
  }

  const accessToken =
    typeof useServiceRoleOrToken === "string"
      ? useServiceRoleOrToken
      : undefined;

  return createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false },
    global:
      !serviceKey && accessToken
        ? { headers: { Authorization: `Bearer ${accessToken}` } }
        : undefined,
  });
}