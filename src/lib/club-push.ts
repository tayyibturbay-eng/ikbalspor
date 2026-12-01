import type { SupabaseClient } from "@supabase/supabase-js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const DUYURU_KANAL_ONEK = "ikbal-duyuru";
const SAL_GRUP = "Çorum Süper Amatör Ligi";

export const GECERLI_SESLER = new Set([
  "default",
  "whistle_alert",
  "chime_soft",
  "urgent_horn",
]);

export function normalizeYasGrubu(g: unknown): string | null {
  const s = typeof g === "string" ? g.trim().slice(0, 40) : "";
  if (!s) return null;
  if (s === "Tümü") return "Tümü";
  const u = s.toLocaleUpperCase("tr-TR");
  if (u === "SAL" || u.includes("SÜPER AMATÖR") || u.includes("SUPER AMATOR")) {
    return SAL_GRUP;
  }
  return s;
}

export function gecerliGorsel(url: unknown): string | undefined {
  const s = typeof url === "string" ? url.trim() : "";
  if (!s || s.length > 600) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

type ExpoYanitSatiri = {
  status?: string;
  message?: string;
  details?: { error?: string };
};

function gecersizTokenMi(satir: ExpoYanitSatiri): boolean {
  if (satir.status !== "error") return false;
  const kod = satir.details?.error || satir.message || "";
  return /DeviceNotRegistered|BadDeviceName|BadDeviceToken|Unregistered|IncompatibleRecipientIdentifier/i.test(
    kod
  );
}

export interface KulupPushIstek {
  supabase: SupabaseClient;
  ageGroups: string[];
  title: string;
  body: string;
  imageUrl?: string;
  iconUrl?: string;
  soundKey?: string;
}

export interface KulupPushSonuc {
  sentCount: number;
  total: number;
  removedInvalid: number;
}

export async function kulupPushGonder(
  istek: KulupPushIstek
): Promise<KulupPushSonuc> {
  const { supabase } = istek;
  const groups = Array.from(
    new Set(
      istek.ageGroups.map(normalizeYasGrubu).filter((g): g is string => Boolean(g))
    )
  );
  const tumHedef = groups.length === 0 || groups.includes("Tümü");
  const soundKey =
    istek.soundKey && GECERLI_SESLER.has(istek.soundKey) ? istek.soundKey : "default";
  const imageUrl = gecerliGorsel(istek.imageUrl);
  const iconUrl = gecerliGorsel(istek.iconUrl);

  let tokenQuery = supabase.from("player_push_tokens").select("expo_push_token");
  if (!tumHedef) tokenQuery = tokenQuery.in("age_group", groups);
  const { data: tokenRows } = await tokenQuery;

  const tokens = Array.from(
    new Set(
      (tokenRows || [])
        .map((r: { expo_push_token?: string | null }) =>
          typeof r.expo_push_token === "string" ? r.expo_push_token.trim() : ""
        )
        .filter((t) => t.startsWith("ExponentPushToken") || t.startsWith("ExpoPushToken"))
    )
  );

  if (tokens.length === 0) {
    return { sentCount: 0, total: 0, removedInvalid: 0 };
  }

  const mesaj = {
    title: istek.title.slice(0, 120),
    body: istek.body.slice(0, 500),
    sound: "default" as const,
    channelId: `${DUYURU_KANAL_ONEK}-${soundKey}`,
    badgeCount: 1,
    data: {
      type: "club_message",
      sound: soundKey,
      ...(imageUrl ? { imageUrl } : {}),
      ...(iconUrl ? { iconUrl } : {}),
    },
  };

  let sentCount = 0;
  const gecersizTokenler: string[] = [];

  for (let i = 0; i < tokens.length; i += 100) {
    const dilim = tokens.slice(i, i + 100);
    const govde = dilim.map((to) => ({ to, ...mesaj }));

    let res: Response;
    try {
      res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(govde),
      });
    } catch {
      continue;
    }
    if (!res.ok) continue;

    try {
      const json = (await res.json()) as { data?: Array<ExpoYanitSatiri | null> };
      const satirlar = Array.isArray(json?.data) ? json.data : [];
      satirlar.forEach((satir, idx) => {
        if (!satir) return;
        if (satir.status === "ok") sentCount += 1;
        else if (gecersizTokenMi(satir) && dilim[idx]) {
          gecersizTokenler.push(dilim[idx]);
        }
      });
    } catch {
      // yanıt çözümlenemedi
    }
  }

  if (gecersizTokenler.length > 0) {
    await supabase
      .from("player_push_tokens")
      .delete()
      .in("expo_push_token", gecersizTokenler);
  }

  return { sentCount, total: tokens.length, removedInvalid: gecersizTokenler.length };
}