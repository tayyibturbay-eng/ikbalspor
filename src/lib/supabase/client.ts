import {
  createClient as createSupabaseClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

const FALLBACK_SUPABASE_URL = "https://aimaeqouwsyftwtjdtoo.supabase.co";
const FALLBACK_SUPABASE_ANON_KEY =
  "sb_publishable_rV2Gq89vqhvDLCEpyUXwEg_3JaZteJU";

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || FALLBACK_SUPABASE_URL;
const SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || FALLBACK_SUPABASE_ANON_KEY;

let browserClient: SupabaseClient | null = null;

export function createClient(): SupabaseClient {
  if (browserClient) return browserClient;

  const resolvedUrl = SUPABASE_URL.startsWith("http")
    ? SUPABASE_URL
    : FALLBACK_SUPABASE_URL;
  const resolvedKey = SUPABASE_ANON_KEY || FALLBACK_SUPABASE_ANON_KEY;

  browserClient = createSupabaseClient(resolvedUrl, resolvedKey);
  return browserClient;
}