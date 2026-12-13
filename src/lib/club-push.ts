import type { SupabaseClient } from "@supabase/supabase-js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const DUYURU_KANALI = "ikbal-duyuru-default";
const SAL_GRUP = "Çorum Süper Amatör Ligi";

const PARTI_BOYU = 100;
const SAYFA_BOYU = 1000;
const MAKS_HEDEF = 20_000;
const VARSAYILAN_TTL_SANIYE = 24 * 60 * 60;
const MIN_TTL_SANIYE = 60;
const MAKS_TTL_SANIYE = 7 * 24 * 60 * 60;

export const GECERLI_SESLER = new Set([
  "default",
  "whistle_alert",
  "chime_soft",
  "urgent_horn",
]);

export function normalizeYasGrubu(g: unknown): string | null {
  const s = typeof g === "string" ? g.trim().slice(0, 60) : "";
  if (!s) return null;
  const u = s.toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
  if (
    u === "TÜMÜ" ||
    u === "TUMU" ||
    u === "ALL" ||
    u === "GENEL" ||
    u === "TÜM GRUPLAR"
  ) {
    return "Tümü";
  }
  if (
    u === "SAL" ||
    u.includes("SÜPER AMATÖR") ||
    u.includes("SUPER AMATOR")
  ) {
    return SAL_GRUP;
  }
  if (u.includes("MİNİK") || u.includes("MINIK") || u === "U11" || u === "U-11") {
    return "Minikler";
  }
  const uMatch = /^U[-\s]?(\d{2})$/.exec(u);
  if (uMatch) {
    return `U${uMatch[1]}`;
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

function maskele(yazi: string): string {
  return yazi
    .replace(/Expo(nent)?PushToken\[[^\]]*\]/g, "[cihaz]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function gecersizTokenMi(satir: ExpoYanitSatiri): boolean {
  if (satir.status !== "error") return false;
  const kod = satir.details?.error || satir.message || "";
  return /device.?not.?registered|bad.?device.?(name|token)|unregistered|incompatible.?recipient/i.test(
    kod
  );
}

export interface KulupPushIstek {
  supabase: SupabaseClient;
  ageGroups: string[];
  /**
   * Tek/birkaç sporcuya hedefli gönderim (belge talebi, onay, ret vb.).
   * Doluysa yaş grubu filtresi yok sayılır; yalnız bu oyuncuların
   * cihazları seçilir. UUID'ler çağrı tarafında doğrulanmış olmalı.
   */
  playerIds?: string[];
  title: string;
  body: string;
  imageUrl?: string;
  iconUrl?: string;
  soundKey?: string;
  ttlSaniye?: number;
}

export interface KulupPushSonuc {
  sentCount: number;
  total: number;
  removedInvalid: number;
  failed: number;
  rejected: number;
  error?: string;
  uyari?: string;
}

export async function kulupPushGonder(
  istek: KulupPushIstek
): Promise<KulupPushSonuc> {
  const { supabase } = istek;
  const groups = Array.from(
    new Set(
      istek.ageGroups
        .map(normalizeYasGrubu)
        .filter((g): g is string => Boolean(g))
    )
  );
  const tumHedef = groups.length === 0 || groups.includes("Tümü");
  // Oyuncu hedefi doluysa yaş grubu filtresini ezer (belge talebi vb.).
  const hedefOyuncuSeti = new Set((istek.playerIds || []).filter(Boolean));
  const normalizedGroupSet = new Set(
    groups.map((g) => (normalizeYasGrubu(g) || g).toLocaleLowerCase("tr-TR"))
  );

  const soundKey =
    istek.soundKey && GECERLI_SESLER.has(istek.soundKey)
      ? istek.soundKey
      : "default";
  const imageUrl = gecerliGorsel(istek.imageUrl);
  const iconUrl = gecerliGorsel(istek.iconUrl);
  const ttlSaniye = Math.min(
    Math.max(
      MIN_TTL_SANIYE,
      Math.round(istek.ttlSaniye ?? VARSAYILAN_TTL_SANIYE)
    ),
    MAKS_TTL_SANIYE
  );

  type TokenSatiri = {
    expo_push_token?: string | null;
    age_group?: string | null;
    player_id?: string | null;
  };
  const hamSatirlar: TokenSatiri[] = [];
  let uyari: string | undefined;

  for (let ofset = 0; ; ofset += SAYFA_BOYU) {
    const { data: sayfaVeri, error: sorguHata } = await supabase
      .from("player_push_tokens")
      .select("expo_push_token, age_group, player_id")
      .order("expo_push_token", { ascending: true })
      .range(ofset, ofset + SAYFA_BOYU - 1);

    if (sorguHata) {
      const sqlstate = sorguHata.code || "bilinmeyen";
      console.error({
        kod: sqlstate,
        mesaj: maskele(sorguHata.message || "push hedef sorgusu başarısız"),
      });
      return {
        sentCount: 0,
        total: 0,
        removedInvalid: 0,
        failed: 0,
        rejected: 0,
        error: `Bildirim hedefleri okunamadı (veritabanı hatası ${sqlstate}).`,
      };
    }

    const sayfa = ((sayfaVeri || []) as TokenSatiri[]).filter((satir) => {
      if (hedefOyuncuSeti.size > 0) {
        return Boolean(satir.player_id && hedefOyuncuSeti.has(satir.player_id));
      }
      if (tumHedef) return true;
      const normRowGroup = (
        normalizeYasGrubu(satir.age_group) ||
        String(satir.age_group || "")
      ).toLocaleLowerCase("tr-TR");
      return normalizedGroupSet.has(normRowGroup);
    });

    for (const satir of sayfa) hamSatirlar.push(satir);
    if (((sayfaVeri || []) as TokenSatiri[]).length < SAYFA_BOYU) break;
    if (ofset + SAYFA_BOYU >= MAKS_HEDEF) {
      uyari = `Hedef listesi ${MAKS_HEDEF.toLocaleString("tr-TR")} cihazda sınırlandı; kalan cihazlara bildirim gitmedi.`;
      console.error({
        kod: "hedef_tavan",
        mesaj: `${MAKS_HEDEF}+ hedef: gönderim sınırla kesildi`,
      });
      break;
    }
  }

  const hedefGrubu = new Map<string, string | null>();
  for (const r of hamSatirlar) {
    const t =
      typeof r.expo_push_token === "string" ? r.expo_push_token.trim() : "";
    if (
      (t.startsWith("ExponentPushToken") || t.startsWith("ExpoPushToken")) &&
      !hedefGrubu.has(t)
    ) {
      hedefGrubu.set(t, typeof r.age_group === "string" ? r.age_group : null);
    }
  }
  const tokens = Array.from(hedefGrubu.keys());

  if (tokens.length === 0) {
    return {
      sentCount: 0,
      total: 0,
      removedInvalid: 0,
      failed: 0,
      rejected: 0,
      ...(uyari ? { uyari } : {}),
    };
  }

  const mesaj = {
    title: istek.title.slice(0, 120),
    body: istek.body.slice(0, 500),
    sound: soundKey,
    channelId: DUYURU_KANALI,
    ttl: ttlSaniye,
    badgeCount: 1,
    data: {
      type: "club_message",
      sound: soundKey,
      ...(imageUrl ? { imageUrl } : {}),
      ...(iconUrl ? { iconUrl } : {}),
    },
  };

  let sentCount = 0;
  let failed = 0;
  let rejected = 0;
  const gecersizHedef = new Set<string>();

  for (let i = 0; i < tokens.length; i += PARTI_BOYU) {
    const dilim = tokens.slice(i, i + PARTI_BOYU);
    const govde = dilim.map((to) => ({ to, ...mesaj }));

    let res: Response;
    try {
      res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(govde),
      });
    } catch (e) {
      failed += dilim.length;
      console.error({
        kod: "push_ag_hatasi",
        mesaj: maskele(e instanceof Error ? e.message : String(e)),
      });
      continue;
    }
    if (!res.ok) {
      failed += dilim.length;
      console.error({
        kod: `push_http_${res.status}`,
        mesaj: `Expo push ${dilim.length} cihazlık partiyi reddetti (HTTP ${res.status})`,
      });
      continue;
    }

    let yanit: { data?: Array<ExpoYanitSatiri | null> };
    try {
      yanit = (await res.json()) as { data?: Array<ExpoYanitSatiri | null> };
    } catch (e) {
      failed += dilim.length;
      console.error({
        kod: "push_yanit_ayristirilemedi",
        mesaj: maskele(e instanceof Error ? e.message : String(e)),
      });
      continue;
    }

    const satirlar = Array.isArray(yanit?.data) ? yanit.data : [];
    if (satirlar.length === 0) {
      failed += dilim.length;
      console.error({
        kod: "push_bos_yanit",
        mesaj: `Expo ${dilim.length} cihazlık partiye boş veri listesi döndürdü`,
      });
      continue;
    }

    satirlar.forEach((satir, idx) => {
      const hedef = dilim[idx];
      if (!satir) {
        if (hedef) failed += 1;
        return;
      }
      if (satir.status === "ok") {
        sentCount += 1;
        return;
      }
      if (gecersizTokenMi(satir) && hedef) {
        gecersizHedef.add(hedef);
        return;
      }
      rejected += 1;
      console.error({
        kod: maskele(satir.details?.error || "bilinmeyen"),
        mesaj: maskele(satir.message || "Expo mesajı reddetti"),
      });
    });

    for (let j = satirlar.length; j < dilim.length; j += 1) failed += 1;
  }

  let removedInvalid = 0;
  if (gecersizHedef.size > 0) {
    const invalidList = Array.from(gecersizHedef);
    for (let i = 0; i < invalidList.length; i += PARTI_BOYU) {
      const dilim = invalidList.slice(i, i + PARTI_BOYU);
      const { error: silmeHata } = await supabase
        .from("player_push_tokens")
        .delete()
        .in("expo_push_token", dilim);
      if (silmeHata) {
        console.error({
          kod: silmeHata.code || "bilinmeyen",
          mesaj: maskele(silmeHata.message || "ölü token temizliği başarısız"),
        });
        uyari = "Ölü cihaz kayıtlarının tamamı temizlenemedi.";
      } else {
        removedInvalid += dilim.length;
      }
    }
  }

  return {
    sentCount,
    total: tokens.length,
    removedInvalid,
    failed,
    rejected,
    ...(uyari ? { uyari } : {}),
  };
}