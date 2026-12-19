// Otomatik maç bildirimleri — Vercel Cron her gün 17:00 UTC (= 20:00 TR).
//  Pazartesi çalıştıysa : bu hafta maçı olan gruplara "İkbal'in maçı var!"
//                         (bay hafta → hiç bildirim yok)
//  Her gün             : YARIN maçı varsa sadece maç ekibine hatırlatma.
// Maç ekibi = ana grubu o grup OLANLAR + ikinci grubu o grup olanlar
// (U14↔U15 çift gruplu çocuklar dahil).
// Cron yeniden çalışırsa aynı bildirimin tekrar gitmemesi için her
// gönderim activity_logs'a iz bırakır; aynı anahtar ikinci kez send'lenmez.
// Vercel cron, CRON_SECRET tanımlıysa isteklere `Authorization: Bearer <secret>` ekler.

import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { puanLigEtiketi } from "@/lib/puan-durumu";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type MatchRow = {
  id: string;
  title: string;
  age_group: string;
  event_date: string;
  match_time: string | null;
  location: string | null;
};

type TokenRow = { expo_push_token: string; player_id: string | null; age_group: string | null };
type PlayerRow = {
  id: string;
  age_group: string | null;
  secondary_age_group: string | null;
};

// Türkiye daima UTC+3; saat dilimi kütüphanesi olmadan güvenli hesap.
function nowIstanbul(): { dateStr: string; weekday: number; hour: number } {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  return {
    dateStr: d.toISOString().slice(0, 10),
    weekday: d.getUTCDay(), // 0 Pazar ... 1 Pazartesi
    hour: d.getUTCHours(),
  };
}

// "Bay maç" filtresi: rakibi BAY olan / bay geçen satırlar bildirime konu
// edilmez (bağ, tire, parantez gibi ayraçlarla gelen BAY/BAY MAÇI biçimleri).
function bayMacMi(m: MatchRow): boolean {
  const txt = `${m.title || ""} ${m.location || ""}`.toLocaleUpperCase("tr-TR");
  return /(^|[\s\-/().])BAY([\s\-/().!]|$)/.test(txt);
}

function macSatiri(m: MatchRow): string {
  const tarih = m.event_date.split("-").reverse().join(".");
  return `${m.title} — ${tarih}${m.match_time ? ` ${m.match_time}` : ""}${
    m.location ? ` • ${m.location}` : ""
  }`;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function sendExpoPush(
  tokens: string[],
  title: string,
  body: string
): Promise<number> {
  let sent = 0;
  const unique = Array.from(new Set(tokens.filter((t) => t.startsWith("ExponentPushToken"))));
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(
        chunk.map((to) => ({ to, title, body, sound: "default", priority: "high" }))
      ),
    });
    if (res.ok) sent += chunk.length;
  }
  return sent;
}

async function alreadySent(
  supabase: ReturnType<typeof createServerSupabaseClient>,
  key: string
): Promise<boolean> {
  const { data } = await supabase
    .from("activity_logs")
    .select("id")
    .eq("action", "Otomatik Bildirim")
    .eq("details", key)
    .limit(1);
  return Boolean(data && data.length > 0);
}

async function markSent(
  supabase: ReturnType<typeof createServerSupabaseClient>,
  key: string
): Promise<void> {
  await supabase
    .from("activity_logs")
    .insert({ action: "Otomatik Bildirim", details: key, actor: "Sistem (Cron)" });
}

// Verilen yaş grubu listesi için hedef token'ları çözer:
// grubun kendi tokenları + çift gruplu oyuncuların tokenları.
// ETİKET NORMALİZASYONU: maç satırları "U14 LİGİ" yazar, token/sporcu
// kayıtları "U14" tutabilir — puan-durumu'nun tek kaynak kovasıyla
// (puanLigEtiketi) iki taraf da aynı etikete çekilir; eskiden küme
// eşleşmesi sessizce boş dönüyordu ve bildirim hiç kimseye gitmiyordu.
function resolveTokens(tokens: TokenRow[], players: PlayerRow[], groups: string[]): string[] {
  const norm = (s?: string | null) => {
    const t = (s || "").trim();
    return t ? puanLigEtiketi(t) : "";
  };
  const groupSet = new Set(groups.map((g) => norm(g)).filter(Boolean));
  const playerIdByGroupHit = new Set<string>();
  for (const p of players) {
    if (
      (p.age_group && groupSet.has(norm(p.age_group))) ||
      (p.secondary_age_group && groupSet.has(norm(p.secondary_age_group)))
    ) {
      playerIdByGroupHit.add(p.id);
    }
  }
  return tokens
    .filter(
      (t) =>
        (t.age_group && groupSet.has(norm(t.age_group))) ||
        (t.player_id && playerIdByGroupHit.has(t.player_id))
    )
    .map((t) => t.expo_push_token);
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET tanımlı değil; Vercel env'e ekle." },
      { status: 500 }
    );
  }
  const auth = req.headers.get("authorization") || "";
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  }

  const { dateStr, weekday, hour } = nowIstanbul();
  // Güvenlik penceresi: cron 20:00 TR civarı çalışmalı (19-21 aralığı tolerans).
  if (hour < 19 || hour > 21) {
    return NextResponse.json({ ok: true, skipped: "Saat penceresi dışı", nowTR: dateStr });
  }

  const supabase = createServerSupabaseClient(true);
  const results: string[] = [];

  const { data: matchRows } = await supabase
    .from("tasks_assignments")
    .select("id,title,age_group,event_date,match_time,location")
    // Web paneli "mac" yazar, eski mobil derlemeler "Mac" yazmış olabilirdi.
    // Corumfit senkronu "maç" yazar; panel "mac"/"Mac" yazabiliyordu.
    .in("task_type", ["maç", "mac", "Mac", "match"])
    .gte("event_date", dateStr)
    .lte("event_date", addDays(dateStr, 8))
    .order("event_date", { ascending: true });
  const matches = ((matchRows || []) as MatchRow[]).filter((m) => !bayMacMi(m));

  const [{ data: tokenRows }, { data: playerRows }] = await Promise.all([
    supabase.from("player_push_tokens").select("expo_push_token,player_id,age_group"),
    supabase.from("players").select("id,age_group,secondary_age_group"),
  ]);
  const tokens = (tokenRows || []) as TokenRow[];
  const players = (playerRows || []) as PlayerRow[];
  if (tokens.length === 0) {
    return NextResponse.json({ ok: true, skipped: "Kayıtlı cihaz yok" });
  }

  // ——— 1) Pazartesi 20:00: hafta başı duyurusu ———
  // Haftada birden fazla maç varsa HER MAÇ AYRI bildirim gider (kullanıcı
  // kuralı); bay maçlar ve bay haftalar tamamen sessizdir.
  if (weekday === 1) {
    const weekMatches = matches.filter(
      (m) => m.event_date >= dateStr && m.event_date <= addDays(dateStr, 7)
    );
    if (weekMatches.length === 0) {
      results.push("Bay hafta: Pazartesi bildirimi gönderilmedi.");
    }
    for (const m of weekMatches) {
      const key = `weekly:${m.id}`;
      if (await alreadySent(supabase, key)) {
        results.push(`Haftalık (${m.title}) zaten gönderilmişti.`);
        continue;
      }
      const hedef = resolveTokens(tokens, players, [m.age_group]).length;
      const sent = await sendExpoPush(
        resolveTokens(tokens, players, [m.age_group]),
        "🗓️ Bu Hafta İkbal'in Maçı Var!",
        macSatiri(m)
      );
      // 19.12 denetim D2: hedef varken 0 gönderildiyse (Expo hatası) İZ
      // YAZILMAZ — yoksa bu maçın bildirimi bir daha hiç gitmez. Hedef yoksa
      // iz yazılır (gönderilecek cihaz yok, sonsuz deneme döngüsü olmasın).
      if (sent > 0 || hedef === 0) await markSent(supabase, key);
      results.push(
        sent > 0 || hedef === 0
          ? `Haftalık bildirim ${sent} cihaza gönderildi (${m.title}).`
          : `Haftalık bildirim GÖNDERİLEMEDİ (${m.title}) — iz yazılmadı, sonraki koşuda yeniden denenecek.`
      );
    }
  }

  // ——— 2) Her gün: yarın maç varsa maç ekibine akşam hatırlatması ———
  const tomorrow = addDays(dateStr, 1);
  const nextDayMatches = matches.filter((m) => m.event_date === tomorrow);
  for (const m of nextDayMatches) {
    const key = `prematch:${m.id}:${tomorrow}`;
    if (await alreadySent(supabase, key)) {
      results.push(`Maç öncesi (${m.title}) zaten gönderilmişti.`);
      continue;
    }
    const hedef = resolveTokens(tokens, players, [m.age_group]).length;
    const sent = await sendExpoPush(
      resolveTokens(tokens, players, [m.age_group]),
      `⚽ MAÇ YARIN: ${m.title}`,
      `${tomorrow.split("-").reverse().join(".")}${m.match_time ? ` • ${m.match_time}` : ""}${m.location ? ` • ${m.location}` : ""} — hazırlıklı ol!`
    );
    // 19.12 denetim D2: hedef varken 0 gönderildiyse iz yazılmaz (yarınki
    // maçın hatırlatması Expo'nun tek geçici hatasıyla sonsuza dek sönmez).
    if (sent > 0 || hedef === 0) await markSent(supabase, key);
    results.push(
      sent > 0 || hedef === 0
        ? `Maç öncesi bildirim ${sent} cihaza gönderildi (${m.title}).`
        : `Maç öncesi bildirim GÖNDERİLEMEDİ (${m.title}) — iz yazılmadı, yeniden denenecek.`
    );
  }

  if (results.length === 0) results.push("Gönderilecek bildirim yok (yarın maç yok).");
  return NextResponse.json({ ok: true, dateTR: dateStr, weekday, results });
}
