// src/middleware.ts
// ============================================================================
// UPSTASH RATE-LIMIT — API uçlarını oturum kimliği (yoksa IP) başına sınırlar.
//
// Varsayım: Vercel env'inde UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
// TANIMLI. Tanımsızsa middleware kendini tamamen devre dışı bırakır (fail-open)
// — anahtarlar eklenene kadar bugünkü davranış birebir sürer.
//
// Cron uçları (/api/auto-notify, /api/refleks-odul, /api/mac-yedek,
// /api/cron/*) BİLEREK hariçtir: Vercel cron isteklerinde kullanıcı IP'si
// yoktur; sınıra takılırsalar haftalık/günlük işler 429 yer.
//
// Hiyerarşi (kova anahtarı = doğrulanmış oturum kimliği, kimlik yoksa IP;
// kayan pencere):
//   • SIK katman (dakikada 30): yalnız YAZMA uçları — auth girişi, üyelik
//     başvurusu, talep kararları, push kaydı/gönderimi, sporcu yazma işlemleri
//     (yoklama/tahmin/ödül/kart/pin/profil), doküman yazmaları (yükle/sil/
//     karar/süre), admin CRUD + medya yükleme + PIN/cihaz/maç uçları, kulüp
//     bonusu ekle/sil/topla. Anahtar artık KİŞİ/oturum başına: aynı NAT'ı
//     paylaşan yönetici + antrenör + sporcu birbirini budamaz; IP yalnızca
//     oturumsuz uçlarda (giriş/başvuru) ve kimlik doğrulanamadığında fallback.
//     Okuma eylemleri (liste | listele | listele-son | url-al | benim |
//     siralama) gövdeden OKUNUP GENEL'e düşer — panel açılışları ve belge
//     önizlemeleri artık SIK kovayı tüketmez.
//   • GENEL katman (dakikada 120): kalan tüm /api/* okuma uçları; kişi ve
//     özellik başınadır, gerçek bir kulüp panelinin normal kullanımı bu
//     sayıya yaklaşamaz.
// Kimlik = staff-session.ts / player-session.ts ile BİÇİMİ AYNI imzalı
// çerezler (ikbal_staff / ikbal_player, mobilde x-staff-session /
// x-player-session başlıkları); imza Edge'de Web Crypto HMAC-SHA-256 ile
// doğrulanır — taklit çerezle sonsuz yeni kova açılamaz. SESSION_SECRET
// yoksa/kısaysa kimlik devre dışı, eski IP anahtarına dönülür.
// Aşan 429 + Türkçe kısa mesaj; Upstash'a erişilemezse İZİN verilir
// (limit altyapısı iş akışını kırmamak için kendisi feda edilir).
// ============================================================================

import { NextRequest, NextResponse } from "next/server";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
// Edge-güvenli (içe-bağımlılıksız) oturum sözleşmesi — bkz. session-contract.ts.
import {
  OYUNCU_CEREZ_ADI,
  OYUNCU_OTURUM_BASLIGI,
  STAFF_CEREZ_ADI,
  STAFF_OTURUM_BASLIGI,
  imzalamaGizliSiri,
} from "@/lib/session-contract";

const URL_ENV = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN_ENV = process.env.UPSTASH_REDIS_REST_TOKEN;

// Cron + sağlık yolları: asla sınırma.
const MUAF = [
  "/api/auto-notify",
  "/api/refleks-odul",
  "/api/mac-yedek",
  "/api/cron/",
];

// İlk yol parçasına göre SIK katman eşleşmesi. SIK artık yalnız yazma
// trafiğini sayar; gövde çoğullamalı rotalarda aşağıdaki OKUMA_ISLEMLERI
// beyaz listesi okuma çağrılarını GENEL'e indirir (güvenli varsayılan SIK:
// beyaz listede olmayan her şey — bilinmeyen islem, okunamayan gövde dahil
// — yazma kabul edilir).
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

// Gövdedeki `islem` alanıyla çoğullanan rotalar. Değer kümesi route
// kodlarından çıkarıldı (2026-12-17):
//   /api/documents            → url-al | benim | liste okuma;
//                               yukle | belge-sil(-kendi) | talep-ac |
//                               talep-karar | belge-karar | belge-sure yazma.
//   /api/admin/yonetici-bonus → listele-son okuma; ekle | sil yazma.
//   /api/yonetici-bonus       → listele okuma; topla yazma (puan claim RPC).
//   /api/player/game          → siralama okuma; kaydet yazma.
// (player/record'ın TÜM islem değerleri yazmadır: yoklama | takim-yoklama |
//  tahmin | hos-geldin | odul-talep | kart | profil | pin — beyaz liste yok.)
const OKUMA_ISLEMLERI: Record<string, Set<string>> = {
  "/api/documents": new Set(["url-al", "benim", "liste"]),
  "/api/admin/yonetici-bonus": new Set(["listele-son"]),
  "/api/yonetici-bonus": new Set(["listele"]),
  "/api/player/game": new Set(["siralama"]),
};

// K2 OKUMA GÖÇÜ (docs/K2-OKUMA-GOÇU.md §c): gövdesiz GET okuma uçları.
// okumaIstegiMi YALNIZ POST gövdesindeki `islem`e baktığı için bu uçlar
// aksi halde SIK kovanın (30/dk) içinde kalırdı; mobil StaffQr'nin 3 sn'lik
// sessiz yenilemesi (StaffQrScreen.tsx:278-280 — docs §c-2 bu ucu böyle
// tasarladı) 2 dakikada 429 yerdi. GET idempotent okumadır: SIK'ın
// "yalnızca YAZMA'lar" kuralı bozulmadan GENEL'e (120/dk) indirilir.
// BEYAZ LİSTE dar tutulur — tanınmayan GET'ler SIK kalır. Uçların kendi
// personeliDogrula kapısı + route içi limitörleri ayrıca durur.
const GET_OKUMA = new Set([
  "/api/admin/requests",
  "/api/admin/prayer-sessions",
  "/api/admin/players",
  "/api/admin/coaches",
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
    // GENEL: kişi+özellik başına 120/dk — panel açılışları, liste ve
    // önizleme okumaları burada; insan kullanımının kat kat üstü.
    genel = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(120, "60 s"), prefix: "rl:genel" });
    // SIK: kişi+özellik başına 30/dk. Eski 10/dk IP+özellik başınaydı ve
    // tek NAT'taki tüm personel + okuma trafiği aynı kovayı paylaşıyordu;
    // okumalar çıktığı ve anahtar kişiye indiği için kalan SIK anahtarı
    // yalnızca YAZMA'lardır ve hızlı ama meşru akışlar (ard arda bonus
    // ekleme, yoklama satırı insert+delete çiftleri, geri alma 2 POST)
    // 10/dk'ya takılabiliyordu. 30/dk, uç-içi limitörlerin (ör.
    // admin/yonetici-bonus 120/10dk, send-push 20/10dk, mac-yenile 2/10dk)
    // çok üstünde kalmadan spam'i keser.
    sik = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(30, "60 s"), prefix: "rl:sik" });
  }
} catch (hata) {
  genel = null;
  sik = null;
  console.error(
    "[middleware] rate-limit devre dışı (UPSTASH env hatalı):",
    String((hata as Error)?.message || hata).slice(0, 160)
  );
}

// ---------------------------------------------------------------------------
// OTURUM KİMLİĞİ (edge-safe). Sözleşmenin tek kaynağı src/lib/session-contract.ts:
// çerez/başlık adları, SECRET normalizasyonu ve uzunluk eşiği ORADAN import
// edilir; imzalama biçimi — base64url(JSON) + "." + base64url(HMAC-SHA256) —
// de orada tanımlıdır. Node "crypto" edge'e taşınamadığı için doğrulama
// ALGORİTMASI burada Web Crypto ile yürür; bu bilinçli tek çoğaltmadır ve
// biçim değişirse session-contract.ts'ın başındaki uyarı gibi iki taraf
// birlikte güncellenmelidir. Kimlik çıkaramama yetki gevşetmez: yalnız
// rate-limit kovası IP'ye düşer; rotaların kendi yetki kontrolü değişmez.
// ---------------------------------------------------------------------------

let hmacAnahtari: Promise<CryptoKey | null> | null = null;

function imzaAnahtari(): Promise<CryptoKey | null> {
  if (!hmacAnahtari) {
    // imzalamaGizliSiri(): normalizasyon + eşik + dev anahtarı tek kaynakta;
    // üretimde SECRET geçersizse null döner ve burada asla throw EDİLMEZ —
    // eksik/bozuk SECRET yalnızca kimlik-extraction'ı kapatır (IP fallback).
    const secret = imzalamaGizliSiri();
    hmacAnahtari = secret
      ? crypto.subtle
          .importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
          .catch(() => null)
      : Promise.resolve(null);
  }
  return hmacAnahtari;
}

function b64urlCoz(deger: string): Uint8Array | null {
  try {
    const ikili = atob(deger.replace(/-/g, "+").replace(/_/g, "/"));
    const bayt = new Uint8Array(ikili.length);
    for (let i = 0; i < ikili.length; i++) bayt[i] = ikili.charCodeAt(i);
    return bayt;
  } catch {
    return null;
  }
}

function b64urlKodla(imza: ArrayBuffer): string {
  const bayt = new Uint8Array(imza);
  let ikili = "";
  for (let i = 0; i < bayt.length; i++) ikili += String.fromCharCode(bayt[i]);
  return btoa(ikili).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function imzaliKimlikOku(
  deger: string,
  beklenenTur: "staff" | "player",
  anahtar: CryptoKey
): Promise<string | null> {
  const nokta = deger.lastIndexOf(".");
  if (nokta <= 0) return null;
  const govde = deger.slice(0, nokta);
  const imza = deger.slice(nokta + 1);

  const hamGovde = b64urlCoz(govde);
  if (!hamGovde) return null;
  let oz: Record<string, unknown>;
  try {
    oz = JSON.parse(new TextDecoder().decode(hamGovde)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof oz.exp !== "number" || oz.exp < Date.now()) return null;

  let kim = "";
  if (beklenenTur === "staff") {
    if (oz.r !== "admin" && oz.r !== "coach") return null;
    if (typeof oz.c !== "string" || !oz.c) return null;
    kim = `calisan:${oz.r}:${oz.c}`;
  } else {
    if (oz.t !== "player" || typeof oz.p !== "string" || !oz.p) return null;
    kim = `sporcu:${oz.p}`;
  }

  const hesaplanan = b64urlKodla(await crypto.subtle.sign("HMAC", anahtar, new TextEncoder().encode(govde)));
  if (hesaplanan.length !== imza.length) return null;
  let fark = 0;
  for (let i = 0; i < imza.length; i++) fark |= hesaplanan.charCodeAt(i) ^ imza.charCodeAt(i);
  if (fark !== 0) return null;

  // Kova anahtarına sınırlı, güvenli alfabe yazılır.
  return kim.replace(/[^A-Za-z0-9:._-]/g, "").slice(0, 96);
}

async function kimlik(req: NextRequest): Promise<string | null> {
  const anahtar = await imzaAnahtari();
  if (!anahtar) return null; // SESSION_SECRET yok → IP fallback (mevcut davranış)
  const adaylar: Array<[string | null, string | null, "staff" | "player"]> = [
    [req.cookies.get(STAFF_CEREZ_ADI)?.value ?? null, req.headers.get(STAFF_OTURUM_BASLIGI), "staff"],
    [req.cookies.get(OYUNCU_CEREZ_ADI)?.value ?? null, req.headers.get(OYUNCU_OTURUM_BASLIGI), "player"],
  ];
  for (const [cerez, baslik, tur] of adaylar) {
    for (const deger of [cerez, baslik]) {
      if (!deger) continue;
      const kim = await imzaliKimlikOku(deger.trim(), tur, anahtar).catch(() => null);
      if (kim) return kim;
    }
  }
  return null;
}

// Gövde çoğullamalı rotada istek GERÇEKTEN okuma mı? Okuyamazsak (beden
// desteklenmiyorsa, JSON değilse, büyükse) HER ZAMAN yazma sayılır — en
// kötü ihtimalle bugünkü sık davranış sürer, güvenlik gevşemez.
async function okumaIstegiMi(req: NextRequest, okumalar: Set<string>): Promise<boolean> {
  if (req.method !== "POST") return false;
  const ct = (req.headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("application/json")) return false;
  const boy = Number(req.headers.get("content-length") || "-1");
  if (boy > 64_000) return false; // dosya/belge yüklemesi → ayrıştırma, SIK kal
  try {
    const govde = (await req.clone().json()) as { islem?: unknown } | null;
    const islem = String(govde?.islem ?? "").trim().toLowerCase();
    return islem.length > 0 && okumalar.has(islem);
  } catch {
    return false;
  }
}

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (!path.startsWith("/api/")) return NextResponse.next();
  if (MUAF.some((m) => path.startsWith(m))) return NextResponse.next();
  if (!genel || !sik) return NextResponse.next(); // anahtar yok → devre dışı

  const birinci = path.split("/")[2] || "";
  let katman = SIK.has(birinci) ? sik : genel;
  const okumalar = OKUMA_ISLEMLERI[path];
  const okumaGet = req.method === "GET" && GET_OKUMA.has(path);
  if (
    katman === sik &&
    (okumaGet || (okumalar ? await okumaIstegiMi(req, okumalar) : false))
  ) {
    katman = genel;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "bilinmeyen";
  // Kimlik varsa kova KİŞİ/oturum başınadır (aynı NAT'takiler birbirini
  // budamaz); yoksa eski davranış: IP. Özellik ayrımı (:birinci) korunur.
  const kim = await kimlik(req);
  const kova = `${kim || ip}:${birinci}`;

  return katman
    .limit(kova)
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
