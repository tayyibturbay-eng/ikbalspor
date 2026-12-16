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
function resolveTokens(tokens: TokenRow[], players: PlayerRow[], groups: string[]): string[] {
  const groupSet = new Set(groups);
  const playerIdByGroupHit = new Set<string>();
  for (const p of players) {
    if (
      (p.age_group && groupSet.has(p.age_group)) ||
      (p.secondary_age_group && groupSet.has(p.secondary_age_group))
    ) {
      playerIdByGroupHit.add(p.id);
    }
  }
  return tokens
    .filter(
      (t) =>
        (t.age_group && groupSet.has(t.age_group)) ||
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
    .in("task_type", ["mac", "Mac"])
    .gte("event_date", dateStr)
    .lte("event_date", addDays(dateStr, 8))
    .order("event_date", { ascending: true });
  const matches = (matchRows || []) as MatchRow[];

  const [{ data: tokenRows }, { data: playerRows }] = await Promise.all([
    supabase.from("player_push_tokens").select("expo_push_token,player_id,age_group"),
    supabase.from("players").select("id,age_group,secondary_age_group"),
  ]);
  const tokens = (tokenRows || []) as TokenRow[];
  const players = (playerRows || []) as PlayerRow[];
  if (tokens.length === 0) {
    return NextResponse.json({ ok: true, skipped: "Kayıtlı cihaz yok" });
  }

  // ——— 1) Pazartesi 20:00: hafta başı duyurusu (bay → sessiz) ———
  if (weekday === 1) {
    const key = `weekly:${dateStr}`;
    const weekMatches = matches.filter(
      (m) => m.event_date >= dateStr && m.event_date <= addDays(dateStr, 7)
    );
    if (weekMatches.length === 0) {
      results.push("Bay hafta: Pazartesi bildirimi gönderilmedi.");
    } else if (!(await alreadySent(supabase, key))) {
      const groups = Array.from(new Set(weekMatches.map((m) => m.age_group)));
      const list = weekMatches
        .slice(0, 3)
        .map(
          (m) =>
            `${m.event_date.split("-").reverse().join(".")}${m.match_time ? ` ${m.match_time}` : ""} ${m.title}`
        )
        .join(" • ");
      const sent = await sendExpoPush(
        resolveTokens(tokens, players, groups),
        "🗓️ Bu Hafta İkbal'in Maçı Var!",
        list
      );
      await markSent(supabase, key);
      results.push(`Haftalık bildirim ${sent} cihaza gönderildi (${groups.join(", ")}).`);
    } else {
      results.push("Haftalık bildirim bugün zaten gönderilmişti.");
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
    const sent = await sendExpoPush(
      resolveTokens(tokens, players, [m.age_group]),
      `⚽ MAÇ YARIN: ${m.title}`,
      `${tomorrow.split("-").reverse().join(".")}${m.match_time ? ` • ${m.match_time}` : ""}${m.location ? ` • ${m.location}` : ""} — hazırlıklı ol!`
    );
    await markSent(supabase, key);
    results.push(`Maç öncesi bildirim ${sent} cihaza gönderildi (${m.title}).`);
  }

  if (results.length === 0) results.push("Gönderilecek bildirim yok (yarın maç yok).");
  return NextResponse.json({ ok: true, dateTR: dateStr, weekday, results });
}
