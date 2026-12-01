import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function hata(durum: number, mesaj: string) {
  return NextResponse.json({ ok: false, error: mesaj }, { status: durum });
}

const GECERLI_TARIH = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!govde || typeof govde !== "object") {
    return hata(400, "Geçersiz başvuru verisi.");
  }

  const ip = istemciIp(req);
  const limit = sinirla(`uye:${ip}`, 5, 60 * 60 * 1000);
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
  } catch {
    return hata(
      503,
      "Başvuru servisi yapılandırılmamış. Lütfen kulüp yönetimini bilgilendirin."
    );
  }

  const parentPhoneE164 = phoneDigits.startsWith("0")
    ? `+90${phoneDigits.slice(1)}`
    : `+90${phoneDigits}`;

  const temelKayit = {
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
    status: "yeni",
  };

  // Tabloda KVKK onay kolonları varsa onların da kaydedilmesini dene;
  // yoksa temel alanlarla tekrar dene (eski şema uyumluluğu).
  const { error } = await supabase
    .from("membership_requests")
    .insert({
      ...temelKayit,
      kvkk_approved: true,
      consent_approved: true,
      guardian_approved: true,
    });

  if (error) {
    const fallback = await supabase
      .from("membership_requests")
      .insert(temelKayit);
    if (fallback.error) {
      return hata(
        500,
        "Başvurunuz kaydedilemedi. Lütfen tekrar deneyin; sorun sürerse kulüp yönetimimize telefonla ulaşın."
      );
    }
  }

  return NextResponse.json({
    ok: true,
    message: "Ön kayıt başvurunuz alındı. Kulüp yönetimimiz en kısa sürede dönüş yapacaktır.",
  });
}
