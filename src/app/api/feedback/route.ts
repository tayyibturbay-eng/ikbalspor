import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Kamuya açık geri bildirim ucu: /iletisim ve /hesap-silme formları.
 *
 * Neden: bu iki sayfa club_messages'a anon (publishable) anahtarla DOĞRUDAN
 * yazıyordu — panel anon yazma kilidi (migration 20261219120000, ön koşul 3)
 * kapanmadan önce taşınmaları gereken son kamuya açık insert'ler. Artık
 * satırı service-role ile sunucu yazıyor; sender_name gövdesi ve mesaj_tipi
 * burada türetiliyor, hız sınırı IP başına 10/saat.
 *
 * Gövde sözleşmesi:
 *   { tip: "iletisim" | "hesap-silme", mesaj: string(5-2000),
 *     konu?: string, irtibat?: string }
 *
 * Yazılan satır, sayfaların ESKİ doğrudan insert'iyle birebir aynı kolonları
 * taşır (sender_name, age_group, body — created_at DB default'u) + mesaj_tipi.
 */

function hata(durum: number, mesaj: string) {
  return NextResponse.json({ ok: false, error: mesaj }, { status: durum });
}

const TIPLER = ["iletisim", "hesap-silme"] as const;
type Tip = (typeof TIPLER)[number];

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!govde || typeof govde !== "object") {
    return hata(400, "Geçersiz istek gövdesi.");
  }

  const tip = String(govde.tip ?? "") as Tip;
  if (!TIPLER.includes(tip)) {
    return hata(400, "tip değeri 'iletisim' veya 'hesap-silme' olmalı.");
  }

  const ip = istemciIp(req);
  const limit = sinirla(`geri-bildirim:${ip}`, 10, 60 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Saatiniz için çok fazla mesaj gönderildi. Lütfen biraz bekleyin."
    );
  }

  // mesaj: uçtan uca kullanıcı metni — sadece kırp ve sınırla (satır sonları
  // kalsın; textarea içeriği bugüne dek olduğu gibi body'ye aynen girer).
  const mesaj = typeof govde.mesaj === "string" ? govde.mesaj.trim() : "";
  if (mesaj.length < 5) {
    return hata(400, "Mesaj en az 5 karakter olmalı.");
  }
  if (mesaj.length > 2000) {
    return hata(400, "Mesaj en fazla 2000 karakter olabilir.");
  }
  // konu/irtibat tek satırlık alanlar: kontrol karakterleri + etiket temiz.
  const konu = metinTemizle(govde.konu, 80);
  const irtibat = metinTemizle(govde.irtibat, 40);

  // body şablonları sayfaların eskiden yazdigi metinle birebir aynı olmalı
  // (panel tarafındaki okuma/arama bu biçime alışık).
  const satir =
    tip === "iletisim"
      ? {
          sender_name: konu || "İsimsiz",
          age_group: "İletişim",
          body: `İletişim Mesajı (${irtibat || "Telefon yok"}): ${mesaj}`,
        }
      : {
          sender_name: konu || "İsimsiz",
          age_group: "Hesap Silme Talebi",
          body: `Hesap Silme Talebi | Tel: ${irtibat} | Gerekçe: ${
            mesaj || "Belirtilmedi"
          }`,
        };

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "feedback: sunucu istemcisi kurulamadı:",
      e instanceof Error ? e.message : e
    );
    return hata(
      503,
      "Mesaj servisi yapılandırılmamış. Lütfen kulüp yönetimini bilgilendirin."
    );
  }

  const { error } = await supabase.from("club_messages").insert({
    ...satir,
    // mesaj_tipi uçta sunucuda türetilir (kilit taslağı §4-e); istemci
    // göndermez, gönderse de okunmaz.
    mesaj_tipi: tip,
  });
  if (error) {
    console.error("feedback: insert reddedildi", {
      kod: (error as { code?: string }).code || "?",
      mesaj: (error.message || "").slice(0, 300),
      tip,
    });
    return hata(
      502,
      "Mesajınız kaydedilemedi. Lütfen tekrar deneyin; sorun sürerse kulüp yönetimimize telefonla ulaşın."
    );
  }

  return NextResponse.json({
    ok: true,
    message:
      tip === "iletisim"
        ? "Mesajınız kulüp yönetimine iletildi."
        : "Hesap ve kişisel veri silme talebiniz alındı.",
  });
}
