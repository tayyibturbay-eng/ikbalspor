import { unstable_cache } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  publicAnnouncementMi,
  type AnnouncementItem,
} from "@/lib/announcements";
import BildirimlerView from "./BildirimlerView";

export const revalidate = 45;

const getAnnouncements = unstable_cache(
  async (): Promise<AnnouncementItem[] | null> => {
    try {
      const { data } = await createServerSupabaseClient()
        .from("club_messages")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);
      if (!data) return null;
      return (data as AnnouncementItem[]).filter(publicAnnouncementMi);
    } catch {
      return null;
    }
  },
  ["announcements"],
  { revalidate: 45 }
);

export default async function BildirimlerPage() {
  const initial = await getAnnouncements();
  return <BildirimlerView initial={initial} />;
}
