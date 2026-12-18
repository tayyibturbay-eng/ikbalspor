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

export default async function FiksturPage() {
  const initial = await getFixtureData();
  return <FiksturView initial={initial} />;
}
