// src/middleware.ts
// ============================================================================
// UPSTASH RATE-LIMIT — API uçlarını IP başına sınırlar.
//
// Varsayım: Vercel env'inde UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
// TANIMLI. Tanımsızsa middleware kendini tamamen devre dışı bırakır (fail-open)
// — anahtarlar eklenene kadar bugünkü davranış birebir sürer.
//
// Cron uçları (/api/auto-notify, /api/refleks-odul, /api/mac-yedek,
// /api/cron/*) BİLEREK hariçtir: Vercel cron isteklerinde kullanıcı IP'si
// yoktur; sınıra takılırlarsa haftalık/günlük işler 429 yer.
//
// Hiyerarşi (IP başına, kayan pencere):
//   • SIK katman (dakikada 10): auth, üyelik başvurusu, talep kararları,
//     push kaydı/gönderimi, sporcu uçları, dokümanlar, admin*, kulüp bonusu.
//     Kimlik ve yazma uçları — brute-force/spam hedefi.
//   • GENEL katman (dakikada 120): kalan tüm /api/* okuma uçları; gerçek bir
//     kulüp panelinin normal kullanımı bu sayıya yaklaşamaz.
// Aşan 429 + Türkçe kısa mesaj; Upstash'a erişilemezse İZİN verilir
// (limit altyapısı iş akışını kırmamak için kendisi feda edilir).
// ============================================================================

import { NextRequest, NextResponse } from "next/server";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const URL_ENV = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN_ENV = process.env.UPSTASH_REDIS_REST_TOKEN;

// Cron + sağlık yolları: asla sınırma.
const MUAF = [
  "/api/auto-notify",
  "/api/refleks-odul",
  "/api/mac-yedek",
  "/api/cron/",
];

// İlk yol parçasına göre SIK katman eşleşmesi.
const SIK = new Set([
  "auth",
  "membership-request",
  "requests",
  "push",
  "send-push",
  "player",
  "documents",
  "admin",
  "yonetici-bonus",
]);

let genel: Ratelimit | null = null;
let sik: Ratelimit | null = null;
// 17.12 ÇÖKÜŞ DERSİ: env değerleri tırnaklı/bozuk yapıştırıldığında
// `new Redis()` İMPORT sırasında patlayıp TÜM /api/* uçlarını
// MIDDLEWARE_INVOCATION_FAILED ile öldürdü. Kurucu artık try/catch içinde;
// çevresinde tırnak/bosluk olan değerler temizlenir, yine de bozuksa
// limitör SESSİZCE devre dışı kalır (fail-open) — site asla kırılmaz.
try {
  if (URL_ENV && TOKEN_ENV) {
    const temizle = (v: string) => v.trim().replace(/^["']+|["']+$/g, "").trim();
    const url = temizle(URL_ENV);
    const token = temizle(TOKEN_ENV);
    new URL(url); // geçersizse throw → catch → fail-open
    const redis = new Redis({ url, token });
    genel = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(120, "60 s"), prefix: "rl:genel" });
    sik = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(10, "60 s"), prefix: "rl:sik" });
  }
} catch (hata) {
  genel = null;
  sik = null;
  console.error(
    "[middleware] rate-limit devre dışı (UPSTASH env hatalı):",
    String((hata as Error)?.message || hata).slice(0, 160)
  );
}

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (!path.startsWith("/api/")) return NextResponse.next();
  if (MUAF.some((m) => path.startsWith(m))) return NextResponse.next();
  if (!genel || !sik) return NextResponse.next(); // anahtar yok → devre dışı

  const birinci = path.split("/")[2] || "";
  const katman = SIK.has(birinci) ? sik : genel;
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "bilinmeyen";

  return katman
    .limit(`${ip}:${birinci}`)
    .then(({ success, limit }) =>
      success
        ? NextResponse.next()
        : NextResponse.json(
            { hata: "Çok fazla istek gönderdiniz, lütfen biraz bekleyin.", limitDk: limit },
            { status: 429 }
          )
    )
    .catch(() => NextResponse.next()); // Upstash'a ulaşılamazsa akışı kesme
}

export const config = {
  matcher: "/api/:path*",
};
