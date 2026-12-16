import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Personel kapak görseli yükleme ucu ( Forma & Ekipman / Stok, mobil Medya vb. ).
 *
 * Neden: web paneli club-media bucket'ına Doğrudan (tarayıcıdaki Supabase
 * oturumuyla) yazabiliyor; mobil uygulamanın ise Depolama yazma yetkisi yok —
 * tüm yazmalar like /api/admin/record olduğu gibi sunucu üzerinden geçer.
 * Bu uç admin/record ile aynı yetkiyi (personeliDogrula) ve aynı Deseni kullanır.
 *
 * Gövde: { base64Govde: string, uzanti?: "jpg"|"png"|"webp"|"gif", klasor?: string }
 * Yanıt: { ok: true, url: <publicUrl> }
 *
 * NOT: Bu uç YALNIZCA dosyayı bucket'a yükler ve herkese açık URL'sini döner;
 * club_messages'e hiçbir kayıt açmaz. Medya galerisi (Medya Arşivi, /medya)
 * yalnızca MediaTab / StaffMediaScreen'in "[MEDYA:...]" işaretçisiyle yayınladığı
 * paylaşımları listeler. Envanter/Stok fotoğrafları artık medya akışına düşmez —
 * envanter kendi panelinde (InventoryManager / StaffInventoryScreen) görünür.
 */

const MAKS_BAYT = 3.5 * 1024 * 1024; // çözülmüş hâli ~3.5 MB

const MIME_HARITASI: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json(
    { ok: false, error, ...(kod ? { kod } : {}) },
    { status: durum }
  );
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");

  const limit = sinirla(`media:${istemciIp(req)}`, 40, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla dosya yüklemesi. Lütfen biraz bekleyin.");
  }

  const govde = (await req.json().catch(() => null)) as {
    base64Govde?: string;
    uzanti?: string;
    klasor?: string;
  } | null;

  let b64 = String(govde?.base64Govde ?? "").trim();
  if (!b64) return reddet(400, "base64Govde alanı zorunlu.", "empty_payload");
  b64 = b64.replace(/^data:[^;]+;base64,/, ""); // data-URI önekinı sil

  const uzanti = String(govde?.uzanti ?? "jpg")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const mime = MIME_HARITASI[uzanti];
  if (!mime) return reddet(400, "Yalnızca jpg/png/webp/gif kabul edilir.", "bad_type");

  let bayt: Buffer;
  try {
    bayt = Buffer.from(b64, "base64");
  } catch {
    return reddet(400, "base64 çözülemedi.", "bad_payload");
  }
  if (bayt.length === 0) return reddet(400, "Boş dosya.", "empty_payload");
  if (bayt.length > MAKS_BAYT) {
    return reddet(413, "Görsel çok büyük (en fazla ~3.5 MB).", "too_large");
  }

  const klasor =
    String(govde?.klasor ?? "inventory").replace(/[^a-z0-9_-]/gi, "").slice(0, 30) ||
    "inventory";
  const yol = `${klasor}/${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}.${uzanti}`;

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/media: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const { error } = await supabase.storage
    .from("club-media")
    .upload(yol, bayt, { contentType: mime, upsert: true });
  if (error) {
    console.error("admin/media upload hatası:", error.message);
    return reddet(500, `Yükleme başarısız: ${error.message}`, "upload_failed");
  }

  const { data } = supabase.storage.from("club-media").getPublicUrl(yol);

  return NextResponse.json({ ok: true, url: data.publicUrl });
}
