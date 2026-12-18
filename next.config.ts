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
};

export default nextConfig;
