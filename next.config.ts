import type { NextConfig } from "next";

// next/image optimization için izinli uzak hostlar:
//  - Supabase storage (aimaeqouwsyftwtjdtoo.supabase.co ve diğer projeler) —
//    sporcu fotoğrafları, ekipman/stok fotoğrafları, medya görselleri.
//  - ikbalspor.com / www.ikbalspor.com — kulüp logoları ve panelde girilen
//    mutlak URL'ler (bkz. NotificationsTab DEFAULT_CLUB_LOGO_URL, layout SITE_URL).
// Medya akışındaki görsel URL'leri serbest metinden kazındığı için HER host
// olabilir; bu yüzden veri görselleri SmartImage üzerinden render edilir ve
// izin listesinde olmayan hostlar ham <img> olarak bırakılır (400 hatası yerine).
const nextConfig: NextConfig = {
  // 18.12: /fikstur → /mac-merkezi (yönlendirme). Eski bağlantılar, yer
  // imleri ve Google'daki eski indeksleme ölü 404'e düşmesin.
  async redirects() {
    return [
      {
        source: "/fikstur",
        destination: "/mac-merkezi",
        permanent: true,
      },
    ];
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "*.supabase.co" },
      { protocol: "https", hostname: "ikbalspor.com" },
      { protocol: "https", hostname: "www.ikbalspor.com" },
    ],
  },
  // 19.12 güvenlik denetimi D4: tıklama-kaçırma (clickjacking) ve MIME
  // öngörüsü için muhafazakâr başlıklar. Tam CSP BİLEREK yok — Next/React
  // inline runtime + framer-motion + next/image ile kırmamak için yalnız
  // frame-ancestors (CSP'nin clickjacking ile ilgili tek sıkı maddesi).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
