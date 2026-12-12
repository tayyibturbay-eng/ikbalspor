import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { calcAgeGroupFromBirthDate } from "@/lib/age-groups";
import { MEMBERSHIP_STATUS } from "@/lib/membership-status";
import { POSITIONS } from "@/types/club";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json(
    { ok: false, error, ...(kod ? { kod } : {}) },
    { status: durum }
  );
}

function generatePlayerCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const num = 1000 + (arr[0] % 9000);
  return `IKB-${num}`;
}

function generatePin(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const num = 100000 + (arr[0] % 900000);
  return String(num);
}

function normalizePosition(raw?: string | null): string {
  const val = metinTemizle(raw, 40);
  if (!val) return "Orta Saha";
  const matched = (POSITIONS as readonly string[]).find(
    (p) => p.toLocaleLowerCase("tr-TR") === val.toLocaleLowerCase("tr-TR")
  );
  return matched || val;
}

function eksikKolonBul(mesaj?: string): string | null {
  if (!mesaj) return null;
  const m1 = /column (?:[\w]+\.)?([a-z_][\w]*)/i.exec(mesaj);
  if (m1?.[1]) return m1[1];
  const m2 = /'([a-z_][\w]*)'\s+column/i.exec(mesaj);
  if (m2?.[1]) return m2[1];
  return null;
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return reddet(yetki.durum, yetki.hata, "forbidden");
  }

  const limit = sinirla(`decide:${istemciIp(req)}:${yetki.kim}`, 60, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla işlem denemesi. Lütfen biraz bekleyin.");
  }

  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!govde || typeof govde !== "object") {
    return reddet(400, "Geçersiz istek gövdesi.");
  }

  const requestId = String(govde.requestId ?? "").trim();
  const islem = metinTemizle(govde.islem, 20).toLowerCase();

  if (!UUID.test(requestId)) {
    return reddet(400, "Geçerli bir 'requestId' (UUID) gönderin.", "bad_request_id");
  }

  const onayIstegi = ["onayla", "approve", "kayit"].includes(islem);
  const silmeIstegi = ["sil", "delete", "reddet"].includes(islem);

  if (!onayIstegi && !silmeIstegi) {
    return reddet(400, "'islem' zorunlu: onayla | sil.", "bad_islem");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "requests/decide: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const { data: talep, error: talepHata } = await supabase
    .from("membership_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();

  if (talepHata) {
    console.error("requests/decide: talep okunamadı", {
      code: (talepHata as { code?: string }).code,
      message: (talepHata as { message?: string }).message?.slice(0, 200),
    });
    return reddet(502, "Üyelik talebi okunamadı.", "read_failed");
  }

  if (!talep) {
    return reddet(404, "Üyelik talebi bulunamadı.", "not_found");
  }

  const row = talep as Record<string, unknown>;

  if (silmeIstegi) {
    const { error: silHata } = await supabase
      .from("membership_requests")
      .delete()
      .eq("id", requestId);

    if (silHata) {
      console.error("requests/decide: talep silinemedi", {
        code: (silHata as { code?: string }).code,
        message: (silHata as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, "Üyelik talebi silinemedi.", "delete_failed");
    }

    return NextResponse.json({
      ok: true,
      islem: "sil",
      requestId,
    });
  }

  const fullName = metinTemizle(row.full_name, 100);
  const birthDate =
    typeof row.birth_date === "string" && /^\d{4}-\d{2}-\d{2}/.test(row.birth_date)
      ? row.birth_date.slice(0, 10)
      : null;
  const ageGroup =
    (birthDate ? calcAgeGroupFromBirthDate(birthDate) : null) ||
    metinTemizle(row.age_group, 60) ||
    "U13";
  const parentPhone = metinTemizle(row.parent_phone, 30) || null;
  const licenseNo = metinTemizle(row.license_no, 50) || null;
  const chosenPosition = normalizePosition(
    typeof govde.mevki === "string" ? govde.mevki : (row.position as string | null)
  );

  let sporcuKodu = generatePlayerCode();
  for (let i = 0; i < 6; i += 1) {
    const { data: mevcutKod } = await supabase
      .from("players")
      .select("id")
      .eq("player_code", sporcuKodu)
      .maybeSingle();
    if (!mevcutKod) break;
    sporcuKodu = generatePlayerCode();
  }

  const pin = generatePin();

  const oyuncuPayload: Record<string, unknown> = {
    full_name: fullName,
    birth_date: birthDate,
    age_group: ageGroup,
    position: chosenPosition,
    parent_phone: parentPhone,
    license_no: licenseNo,
    player_code: sporcuKodu,
    player_pin: pin,
    pin_changed: false,
    skill_points: 0,
    goals_scored: 0,
    pace: 45,
    shooting: 45,
    passing: 45,
    dribbling: 45,
    defending: 45,
    physical: 45,
  };

  let createdPlayer: { id?: string } | null = null;
  let mutablePayload = { ...oyuncuPayload };

  for (let deneme = 1; deneme <= 12; deneme += 1) {
    const { data: eklenen, error: insertHata } = await supabase
      .from("players")
      .insert(mutablePayload)
      .select("id")
      .single();

    if (!insertHata && eklenen) {
      createdPlayer = eklenen as { id?: string };
      break;
    }

    const errObj = (insertHata || {}) as { code?: string; message?: string };
    if (errObj.code === "42703" || errObj.code === "PGRST204") {
      const eksikKolon = eksikKolonBul(errObj.message);
      if (eksikKolon && eksikKolon in mutablePayload) {
        delete mutablePayload[eksikKolon];
        continue;
      }
    }

    console.error("requests/decide: sporcu oluşturulamadı", {
      code: errObj.code,
      message: errObj.message?.slice(0, 240),
    });
    return reddet(
      502,
      `Sporcu kaydı oluşturulamadı${errObj.code ? ` (${errObj.code})` : ""}.`,
      "player_insert_failed"
    );
  }

  if (!createdPlayer?.id) {
    return reddet(502, "Sporcu kaydı oluşturulamadı.", "player_insert_failed");
  }

  const approvedStatus =
    (MEMBERSHIP_STATUS as Record<string, string>).APPROVED || "onaylandi";

  const { error: updateReqHata } = await supabase
    .from("membership_requests")
    .update({
      status: approvedStatus,
      position: chosenPosition,
      age_group: ageGroup,
    })
    .eq("id", requestId);

  if (updateReqHata) {
    console.error("requests/decide: talep durumu güncellenemedi", {
      code: (updateReqHata as { code?: string }).code,
      message: (updateReqHata as { message?: string }).message?.slice(0, 200),
    });
    return NextResponse.json({
      ok: true,
      islem: "onayla",
      playerId: createdPlayer.id,
      sporcuKodu,
      pin,
      izlenmesiGerekir: "Talep durumu güncellenemedi",
    });
  }

  return NextResponse.json({
    ok: true,
    islem: "onayla",
    playerId: createdPlayer.id,
    sporcuKodu,
    pin,
  });
}