// GECE OTOMATİK MAÇ YEDEĞİ — Vercel Cron her gece 00:30 UTC (= 03:30 TR).
// 16.12.2026 kazası: Corumfit senkronu 324 maç satırını sildi ve bir daha
// geri eklenemedi; kulüp el yedeğiyle kurtarıldı. Bu uç her gece
// tasks_assignments maç satırlarının TAM dökümünü club_settings."mac_yedek"
// anahtarına yazar; bir önceki gecenin yedeği "mac_yedek_onceki"ne taşınır
// (yani son iki gece korunur). Geri yükleme: /api/admin/mac-geri-yukle.
// Boş döküm ASLA yazılmaz — boş yedek eski iyi yedeği ezmesin.
// Vercel cron, CRON_SECRET tanımlıysa isteklere `Authorization: Bearer <secret>` ekler.

import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sureliSinir } from "@/lib/rate-limit-upstash";
import { sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Yüzlerce satır okuma + tek upsert: 60 sn tavanı rahat yeter.
export const maxDuration = 60;

const YEDEK_ANAHTAR = "mac_yedek";
const ONCEKI_ANAHTAR = "mac_yedek_onceki";
// Web paneli "mac"/"Mac", Corumfit senkronu "maç" yazar; eski kayıtlarda
// "match" de var. PostgREST .in() karşılaştırması BÜYÜK/KÜÇÜK harfe duyarlı
// olduğundan dört biçim de açıkça listelenir (auto-notify ile aynı liste).
const MAC_TURLERI = ["maç", "mac", "Mac", "match"];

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

  // Savunma derinliği (20.12): cron normalde günde 1 koşar; 4/saat GLOBAL tavan
  // (IP değil — cron isteğinde kullanıcı IP'si yok) yalnızca CRON_SECRET sızsa ya
  // da uç elle spam'lense devreye girer. middleware bu ucu MUAF listesinden
  // BİLEREK dışarıda tuttuğu için sınır burada tutulur.
  const rl = await sureliSinir("mac-yedek:global", 4, 60 * 60);
  if (!rl.izinli) return sinirYaniti(rl);

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "mac-yedek: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return NextResponse.json(
      { ok: false, error: "Sunucu yapılandırması eksik." },
      { status: 503 }
    );
  }

  // TAM döküm: select("*") + id sıralı range sayfaları. PostgREST tek
  // istekte en fazla ~1000 satır döner; 324 satırlık kaza dökümü bile
  // sınıra yaklaşabilir diye sayfalıyoruz — yedek eksik olmasın.
  const rows: Record<string, unknown>[] = [];
  const SAYFA = 500;
  for (let offset = 0; offset < 100_000; offset += SAYFA) {
    const { data, error } = await supabase
      .from("tasks_assignments")
      .select("*")
      .in("task_type", MAC_TURLERI)
      .order("id", { ascending: true })
      .range(offset, offset + SAYFA - 1);
    if (error) {
      console.error("mac-yedek: maç satırları okunamadı", {
        sqlstate: (error as { code?: string }).code || "bilinmeyen",
        mesaj: error.message?.slice(0, 200),
      });
      return NextResponse.json(
        { ok: false, error: `Maç satırları okunamadı: ${error.message}` },
        { status: 500 }
      );
    }
    const sayfa = (data || []) as Record<string, unknown>[];
    rows.push(...sayfa);
    if (sayfa.length < SAYFA) break;
  }

  // Boş döküm kaza işaretidir (yanlışlıkla toplu silme vb.); YAZMA.
  // Mevcut iyi yedek olduğu gibi kalsın, rotasyon da yapılmasın.
  if (rows.length === 0) {
    console.warn(
      "mac-yedek: hiç maç satırı bulunamadı — mevcut yedek korunuyor, boş yedek yazılmadı."
    );
    return NextResponse.json({ ok: false, sebep: "bos" });
  }

  // ROTASYON: dünkü "mac_yedek" → "mac_yedek_onceki" (üzerine yazılır,
  // böylece son iki gecenin dökümü elde kalır).
  const { data: mevcutYedek, error: okumaHatasi } = await supabase
    .from("club_settings")
    .select("key, value, updated_at")
    .eq("key", YEDEK_ANAHTAR)
    .maybeSingle();
  if (okumaHatasi) {
    // Okuma başarısızsa rotasyon atlanır ama yeni yedek yine de yazılır;
    // tek gecelik yedek, hiç yedek olmamasından iyidir.
    console.error("mac-yedek: mevcut yedek okunamadı (rotasyon atlanıyor)", {
      sqlstate: (okumaHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: okumaHatasi.message?.slice(0, 200),
    });
  }
  const mevcutDeger =
    typeof mevcutYedek?.value === "string" ? mevcutYedek.value : null;
  if (mevcutDeger) {
    const { error: tasiHata } = await supabase
      .from("club_settings")
      .upsert({ key: ONCEKI_ANAHTAR, value: mevcutDeger }, { onConflict: "key" });
    if (tasiHata) {
      console.error(
        "mac-yedek: önceki yedek taşınamadı (yeni yedek yine de yazılacak)",
        {
          sqlstate: (tasiHata as { code?: string }).code || "bilinmeyen",
          mesaj: tasiHata.message?.slice(0, 200),
        }
      );
    }
  }

  // BAYRAK deseni: club_settings.value bir TEXT sütundur ve JSON metninin
  // kendisi saklanır (mac_yenile_son_calisma ile aynı); updated_at DB
  // tarafında otomatik güncellenir.
  const deger = JSON.stringify({
    opened_at: new Date().toISOString(),
    row_count: rows.length,
    rows,
  });
  const { error: yazmaHatasi } = await supabase
    .from("club_settings")
    .upsert({ key: YEDEK_ANAHTAR, value: deger }, { onConflict: "key" });
  if (yazmaHatasi) {
    console.error("mac-yedek: yedek yazılamadı", {
      sqlstate: (yazmaHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: yazmaHatasi.message?.slice(0, 200),
    });
    return NextResponse.json(
      { ok: false, error: `Yedek yazılamadı: ${yazmaHatasi.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, satir: rows.length });
}
