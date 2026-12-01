import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { MEMBERSHIP_STATUS } from "@/lib/membership-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hata(durum: number, mesaj: string) {
  return NextResponse.json({ ok: false, error: mesaj }, { status: durum });
}

const GECERLI_TARIH = /^\d{4}-\d{2}-\d{2}$/;

type SupabaseHata = {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
};

/**
 * PostgREST "kolon yok" (42703) ve "zorunlu kolon boş" (23502) hatalarından
 * kolon adını çıkarır. Şema kaydığında formun 500 yememesi için kullanılıyor.
 */
function kolonBul(hata: SupabaseHata, kod: "42703" | "23502"): string | null {
  const metin = kod === "42703" ? hata.message || "" : hata.details || hata.message || "";
  const eslesme = /column (?:[\w]+\.)?([a-z_][\w]*)/i.exec(metin);
  return eslesme ? eslesme[1] : null;
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!govde || typeof govde !== "object") {
    return hata(400, "Geçersiz başvuru verisi.");
  }

  const ip = istemciIp(req);
  const limit = sinirla(`uye:${ip}`, 10, 60 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Saatiniz için çok fazla başvuru gönderildi. Lütfen daha sonra tekrar deneyin."
    );
  }

  const fullName = metinTemizle(govde.full_name, 80);
  const parentName = metinTemizle(govde.parent_name, 80);
  const guardianName = metinTemizle(govde.guardian_name, 80);
  const guardianPhone = metinTemizle(govde.guardian_phone, 20);
  const notes = metinTemizle(govde.notes, 500);
  const licenseNo = metinTemizle(govde.license_no, 40);
  const position = metinTemizle(govde.position, 40);
  const ageGroup = metinTemizle(govde.age_group, 40);

  const birthDateRaw = metinTemizle(govde.birth_date, 10);
  const birthDate = GECERLI_TARIH.test(birthDateRaw) ? birthDateRaw : null;

  const phoneDigits = String(govde.parent_phone || "").replace(/\D/g, "");

  if (fullName.length < 4 || !fullName.includes(" ")) {
    return hata(400, "Lütfen sporcunun adını ve soyadını birlikte girin.");
  }
  if (!birthDate) {
    return hata(400, "Doğum tarihi zorunludur (YYYY-AA-GG).");
  }
  if (phoneDigits.length < 10) {
    return hata(400, "Veli telefon numarası en az 10 haneli olmalıdır.");
  }
  if (
    govde.kvkk_approved !== true ||
    govde.consent_approved !== true ||
    govde.guardian_approved !== true
  ) {
    return hata(400, "Başvuru için KVKK ve veli onay kutularının tümü işaretlenmelidir.");
  }

  let supabase;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "membership-request: sunucu istemcisi kurulamadı:",
      e instanceof Error ? e.message : e
    );
    return hata(
      503,
      "Başvuru servisi yapılandırılmamış. Lütfen kulüp yönetimini bilgilendirin."
    );
  }

  const parentPhoneE164 = phoneDigits.startsWith("0")
    ? `+90${phoneDigits.slice(1)}`
    : `+90${phoneDigits}`;

  // payload tek kaynak: tablo bir kolonu kabul etmezse döngüden düşürülür.
  // (Eski kod iki sabit insert deniyordu; yedek olan da aynı eksik kolonları
  //  taşıdığı için ikinci deneme de aynı hatayla patlıyordu.)
  const payload: Record<string, unknown> = {
    full_name: fullName,
    birth_date: birthDate,
    parent_phone: parentPhoneE164,
    parent_name: parentName || null,
    guardian_name: guardianName || null,
    guardian_phone: guardianPhone || null,
    license_no: licenseNo || null,
    position: position || null,
    age_group: ageGroup || null,
    notes: notes || null,
    // KRİTİK: panel bekleyen talepleri MEMBERSHIP_STATUS.PENDING ('bekliyor')
    // üzerinden süzüyor. Eskiden buraya "yeni" yazılıyordu ve isPendingStatus
    // bu değeri tanımıyor → başvuru oluşsa bile yönetici ekranında görünmezdi.
    status: MEMBERSHIP_STATUS.PENDING,
    kvkk_approved: true,
    consent_approved: true,
    guardian_approved: true,
    consent_at: new Date().toISOString(),
  };

  const dusurulenKolonlar: string[] = [];

  for (let deneme = 1; deneme <= 8; deneme += 1) {
    const { error } = await supabase.from("membership_requests").insert(payload);

    if (!error) {
      if (dusurulenKolonlar.length > 0) {
        console.warn(
          "membership-request: şema uyuşmazlığı nedeniyle kolonlar düşürüldü ->",
          dusurulenKolonlar.join(", "),
          "(migration: 20261201160000_kayit_formu_onay_kolonlari.sql)"
        );
      }
      return NextResponse.json({
        ok: true,
        message:
          "Ön kayıt başvurunuz alındı. Kulüp yönetimimiz en kısa sürede dönüş yapacaktır.",
      });
    }

    const h = error as SupabaseHata;

    // Eksik kolon → o kolonu düşür ve tekrar dene (kendini onaran davranış).
    if (h.code === "42703") {
      const kolon = kolonBul(h, "42703");
      if (kolon && kolon in payload) {
        dusurulenKolonlar.push(kolon);
        delete payload[kolon];
        continue;
      }
    }

    // Zorunlu kolon boş/eksik → kullanıcıya/duruma anlamlı mesaj.
    if (h.code === "23502") {
      const kolon = kolonBul(h, "23502") || "bilinmeyen";
      console.error(`membership-request: zorunlu kolon doldurulamadı: ${kolon}`);
      return hata(
        400,
        `Başvuru tamamlanamadı: "${kolon}" alanı veritabanında zorunlu. Lütfen bu alanla birlikte tekrar deneyin.`
      );
    }

    // Geri kalan her şey (RLS 42501, RLS politikası 403, timeout, check ihlali...)
    // GİZLENMEZ: gerçek hata kodu ve mesajı loglanır. Daha önce hiçbir şey
    // loglanmadığı için Vercel panelinde tek satır yoktu ve hata günlerce
    // "jenerik 500" olarak kaldı.
    console.error("membership-request: insert reddedildi", {
      kod: h.code || "bilinmiyor",
      mesaj: (h.message || "").slice(0, 300),
      detay: (h.details || "").slice(0, 200),
      ipucu: h.hint ? String(h.hint).slice(0, 200) : null,
      deneme,
      gonderilenKolonlar: Object.keys(payload).join(","),
    });

    // Yetki/RLS hatası müşteri hatası değildir: 502 + yönetime iletilen bilgi.
    if (h.code === "42501") {
      return hata(
        502,
        "Başvuru kaydedilemedi: veritabanı yetki hatası. Kulüp yönetimi SUPABASE_SERVICE_ROLE_KEY ve RLS politikalarını kontrol etmeli."
      );
    }

    return hata(
      500,
      "Başvurunuz kaydedilemedi. Lütfen tekrar deneyin; sorun sürerse kulüp yönetimimize telefonla ulaşın."
    );
  }

  // 8 denemede de eksik kolon: şema ciddi biçimde kaymış.
  console.error(
    "membership-request: şema çok kaymış, kolonlar düşürüle düşürüle kayıt açılamadı:",
    dusurulenKolonlar.join(", ")
  );
  return hata(
    500,
    "Başvurunuz kaydedilemedi. Kulüp yönetimi şema migration'ını (20261201160000) çalıştırmalı."
  );
}
