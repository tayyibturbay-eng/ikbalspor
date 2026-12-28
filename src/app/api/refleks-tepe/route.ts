import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * GET /api/refleks-tepe — ANA EKRAN WIDGET'I için haftanın en iyi Refleks
 * skoru (yalnız sayı + hafta anahtarı).
 *
 * NEDEN BU UÇ VAR: game_scores'ta anon SELECT politikası BİLGİNÇLİ yok
 * (K2 güvenlik kararı — bkz. api/player/game/route.ts:24-25; okuma imzalı
 * sporcu oturumuyla yapılır). Widget'larda oturum yoktur ve RLS'e delik
 * açmak yerine UCI en dar veri verilir: tek tam sayı. Service-role istemcisi
 * yalnız burada, yalnız bu tek alanlık okumada kullanılır.
 *
 * KİMLİK GEREKTİRMEZ (herkese açık tek sayı); sınır kovaları middleware'in
 * GENEL katmanındandır (120/dk). Vercel kenar önbelleği s-maxage=60 ile
 * cihaz başına dakikalık widget yoklamalarını kaynak veri tabanına
 * iletmez; cache-first widget tasarımının sunucu tarafı karşılığıdır.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const hafta = gundeminHaftasi();
  // createServerSupabaseClient env eksikse FIRLAR — istemci kurmayı da
  // sarmala: widget her durumda temiz JSON bekler, ham 500 değil.
  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("[refleks-tepe] istemci kurulamadı:", (e as Error).message?.slice(0, 200));
    return NextResponse.json(
      { hata: "yapilandirma-yok", hafta, skor: null },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  const { data, error } = await supabase
    .from("game_scores")
    .select("skor")
    .eq("game", "refleks")
    .eq("hafta", hafta)
    .order("skor", { ascending: false })
    .limit(1);

  if (error) {
    console.error("[refleks-tepe] okuma hatası:", error.message?.slice(0, 200));
    return NextResponse.json(
      { hata: "okunamadi", hafta, skor: null },
      {
        status: 500,
        headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" },
      }
    );
  }

  const skor = data && data.length > 0 ? Number(data[0].skor) : null;
  return NextResponse.json(
    { hafta, skor },
    {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
    }
  );
}

/**
 * Türkiye takvimine göre ISO-8601 hafta anahtarı: "YYYY-Www" (2026-W51,
 * 2026-W53, 2027-W01...). Sunucu UTC çalışır; Türkiye daima UTC+3 olduğu
 * için +3 kaydırıp takvim tarihini almak yeterlidir (auto-notify ile aynı
 * varsayım). Hafta anahtarı mobildeki haftaKeyi() ile BİREBİR aynı olmalı
 * (mobil-depo src/lib/refleks-game.ts:272-300) — oyun satırları o anahtarla
 * yazılıyor; perşembe kurallı ISO standardı her iki tarafta da aynı sonucu
 * verir.
 */
export function gundeminHaftasi(gunceller = new Date()): string {
  const tr = new Date(gunceller.getTime() + 3 * 3600_000);
  const d = new Date(Date.UTC(tr.getUTCFullYear(), tr.getUTCMonth(), tr.getUTCDate()));
  // ISO hafta: hafta 1, içinde perşembe bulunan haftadır. Tarihi kendi
  // haftasının perşemesine taşı, yılın ilk perşembesine göre say.
  const gun = (d.getUTCDay() + 6) % 7; // Pazartesi = 0
  d.setUTCDate(d.getUTCDate() - gun + 3); // o haftanın perşembesi
  const yil = d.getUTCFullYear();
  const ilkPersembe = new Date(Date.UTC(yil, 0, 4));
  const ip = (ilkPersembe.getUTCDay() + 6) % 7;
  ilkPersembe.setUTCDate(ilkPersembe.getUTCDate() - ip + 3); // yılın ilk perşembesi
  const hafta = 1 + Math.round((d.getTime() - ilkPersembe.getTime()) / (7 * 86400000));
  return `${yil}-W${String(hafta).padStart(2, "0")}`;
}
