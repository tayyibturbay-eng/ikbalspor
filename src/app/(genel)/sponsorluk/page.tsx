import { unstable_cache } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import SponsorlukView, { type SponsorRow } from "./SponsorlukView";

export const revalidate = 60;

const getSponsors = unstable_cache(
  async (): Promise<SponsorRow[] | null> => {
    try {
      const { data } = await createServerSupabaseClient()
        .from("sponsors")
        .select(
          "id, title, company_name, logo_url, description, link_url, display_order"
        )
        .eq("is_active", true)
        .order("display_order", { ascending: true })
        .order("created_at", { ascending: true });
      return (data as SponsorRow[] | null) ?? null;
    } catch {
      return null;
    }
  },
  ["sponsors"],
  { revalidate: 60 }
);

export default async function SponsorlukPage() {
  const initial = await getSponsors();
  return <SponsorlukView initial={initial} />;
}
