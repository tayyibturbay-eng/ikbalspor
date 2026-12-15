import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Personel kapak görseli yükleme ucu ( Forma & Ekipman vb. ).
 *
 * Neden: web paneli club-media bucket'ına Doğrudan (tarayıcıdaki Supabase
 * oturumuyla) yazıyor; mobil uygulamanın ise Depolama yazma yetkisi yok —
 * tüm yazmalar like /api/admin/record olduğu gibi sunucu üzerinden geçer.
 * Bu uç admin/record ile aynı yetkiyi (personeliDogrula) ve aynı Deseni kullanır.
 *
 * Gövde: { base64Govde: string, uzanti?: "jpg"|"png"|"webp"|"gif", klasor?: string,
 *          medyaKaydı?: boolean }
 * Yanıt: { ok: true, url: <publicUrl>, medyaKaydedildi?: boolean }
 *
 * medyaKaydı = true gelirse yüklenen görsel için club_messages tablosuna
 * "Medya • Envanter" etiketli otomatik bir kayıt açılır; böylece görsel web
 * Medya Arşivi (MediaTab), herkese açık /medya sayfası ve mobil StaffMediaScreen
 * listelerinde de görünür. Varsayılan YANLIŞTIR: envanter/Stok paneli şu an bu
 * bayrağı göndermiyor, mevcut davranış değişmesin.
 */

const MAKS_BAYT = 3.5 * 1024 * 1024; // çözülmüş hâli ~3.5 MB

function trTarih(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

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
    "medyaKaydı"?: boolean;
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

  // Opsiyonel: bayrak geldiyse Medya Arşivi'nin okuduğu club_messages tablosuna
  // başlıksız/otomatik bir medya kaydı aç (başlık = klasör + tarih, etiket Envanter).
  let medyaKaydedildi = false;
  if (govde?.["medyaKaydı"] === true) {
    const baslik = `${klasor} • ${trTarih(new Date())}`;
    const metin = ["Medya • Envanter", baslik, `Görsel: ${data.publicUrl}`].join(
      "\n"
    );
    const gonderenci = String(yetki.kim || "").includes("@")
      ? String(yetki.kim)
      : String(yetki.kim || "").startsWith("coach")
      ? "Antrenör"
      : "Yönetici";
    const satir = {
      body: metin,
      message_text: metin,
      age_group: "Medya • Envanter",
      sender_name: gonderenci,
      created_at: new Date().toISOString(),
    };
    const ilk = await supabase
      .from("club_messages")
      .insert({ ...satir, image_url: data.publicUrl });
    const sonuc = ilk.error ? await supabase.from("club_messages").insert(satir) : ilk;
    medyaKaydedildi = !sonuc.error;
    if (sonuc.error) {
      console.error("admin/media: medya kaydı açılamadı:", sonuc.error.message);
    }
  }

  return NextResponse.json({ ok: true, url: data.publicUrl, medyaKaydedildi });
}

/**
 * GET: herkese açık "Tüm görseller" beslemesi — club-media bucket'ındaki
 * inventory/ (ve bir alt seviyedeki alt klasörlerdeki) görselleri tarar.
 *
 * Neden açık? Bucket zaten herkese açık okunur (tüm URL'ler getPublicUrl ile
 * paylaşılıyor); bu uç yalnızca o kamuya açık URL'leri sayar, hiçbir özel alan
 * ifşa etmez ve IP başına hız sınırına tabidir. Medya bölümleri envanter
 * fotoğraflarını da görsün diye MediaTab, (genel)/medya ve mobil tarafı besler.
 */
const GORSEL_UZANTI = /\.(png|jpe?g|webp|gif)$/i;
const MAKS_GORSEL = 80;

type DepoNesnesi = { name: string; id: string | null; created_at?: string };

export async function GET(req: Request) {
  const limit = sinirla(`media-list:${istemciIp(req)}`, 120, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla istek. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/media GET: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, gorseller: [] });
  }

  const depo = supabase.storage.from("club-media");
  const toplanan: { yol: string; url: string; ad: string; created_at?: string }[] = [];

  const liste = (prefix: string, adet: number) =>
    depo.list(prefix, { limit: adet, sortBy: { column: "created_at", order: "desc" } });

  const ust = await liste("inventory", 100);
  const nesneler = (ust.data || []) as DepoNesnesi[];
  const klasorler: string[] = [];
  for (const n of nesneler) {
    if (n.id === null) klasorler.push(n.name);
    else if (GORSEL_UZANTI.test(n.name)) {
      toplanan.push({
        yol: `inventory/${n.name}`,
        ad: n.name,
        created_at: n.created_at,
        url: depo.getPublicUrl(`inventory/${n.name}`).data.publicUrl,
      });
    }
  }
  // inventory/<alt-klasör> görselleri de dahil (en fazla 8 alt klasör).
  for (const alt of klasorler.slice(0, 8)) {
    const ic = await liste(`inventory/${alt}`, 40);
    for (const n of (ic.data || []) as DepoNesnesi[]) {
      if (n.id !== null && GORSEL_UZANTI.test(n.name)) {
        const yol = `inventory/${alt}/${n.name}`;
        toplanan.push({
          yol,
          ad: `${alt}/${n.name}`,
          created_at: n.created_at,
          url: depo.getPublicUrl(yol).data.publicUrl,
        });
      }
    }
  }

  toplanan.sort((a, b) =>
    String(b.created_at || b.yol).localeCompare(String(a.created_at || a.yol))
  );

  return NextResponse.json({ ok: true, gorseller: toplanan.slice(0, MAKS_GORSEL) });
}
