import { unstable_cache } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchFixtureData, type FixtureData } from "@/lib/fixture-data";
import FiksturView from "./MacMerkeziView";

// Corumfit skoru yavaş akar; canlılık realtime ile zaten geliyor.
export const revalidate = 45;

const getFixtureData = unstable_cache(
  async (): Promise<FixtureData | null> => {
    try {
      return await fetchFixtureData(createServerSupabaseClient());
    } catch {
      // Sunucu çekimi patlarsa istemci eski tam-çekim yoluna düşer.
      return null;
    }
  },
  ["fixture-data"],
  { revalidate: 45 }
);

// 28.12 streaming: await burada HTML'İ ENGELLEMİYOR — promise RSC'den client
// bileşene geçirilir; hero (SayfaBasligi) anında akar, veri çözülünce
// Suspense sınırının içi dolar (HomeView/page.tsx ile aynı desen).
export default function FiksturPage() {
  return <FiksturView initialPromise={getFixtureData()} />;
}
