import { unstable_cache } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { loadHomeSummary, type HomeSummary } from "@/lib/home-data";
import HomeView from "./HomeView";

// Corumfit verisi yavaş değişir; canlılık zaten realtime ile geliyor.
// 45 saniyelik pencere taze veri + güçlü CDN önbelleği dengesini kurar.
export const revalidate = 45;

const getHomeSummary = unstable_cache(
  async (): Promise<HomeSummary | null> => {
    try {
      return await loadHomeSummary(createServerSupabaseClient());
    } catch (e) {
      // Sunucu çekimi başarısızsa istemci eski yoluna düşer (initial=null).
      console.error("[home-summary] sunucu çekimi patladı:", e);
      return null;
    }
  },
  ["home-summary"],
  { revalidate: 45 }
);

export default async function HomePage() {
  const initial = await getHomeSummary();
  return <HomeView initial={initial} />;
}
