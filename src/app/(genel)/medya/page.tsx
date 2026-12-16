import { unstable_cache } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  parseMediaRows,
  type MediaMessageRow,
  type ParsedMediaCard,
} from "@/lib/media-utils";
import MediaView from "./MediaView";

export const revalidate = 45;

const getMediaItems = unstable_cache(
  async (): Promise<ParsedMediaCard[] | null> => {
    try {
      const supabase = createServerSupabaseClient();
      const res = await supabase
        .from("club_messages")
        .select("id, body, message_text, age_group, image_url, created_at")
        .order("created_at", { ascending: false })
        .limit(60);

      let rows = res.data as MediaMessageRow[] | null;
      if (res.error) {
        // image_url kolonu olmayan eski kayıtlar için daraltılmış seçim.
        const fallback = await supabase
          .from("club_messages")
          .select("id, body, message_text, age_group, created_at")
          .order("created_at", { ascending: false })
          .limit(60);
        rows = fallback.data as MediaMessageRow[] | null;
        if (fallback.error) return null;
      }
      return parseMediaRows(rows || []);
    } catch {
      return null;
    }
  },
  ["media-items"],
  { revalidate: 45 }
);

export default async function MedyaPage() {
  const initial = await getMediaItems();
  return <MediaView initial={initial} />;
}
