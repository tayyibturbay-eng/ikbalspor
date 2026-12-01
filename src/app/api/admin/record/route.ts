import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Personel veri yazma ucunun tek kapısı.
 *
 * Neden: web paneli ve mobil uygulama yazma işlemlerini yayındaki (publishable/
 * anon) anahtarla doğrudan PostgREST'e yapıyordu. Bu anahtar herkese açık bir
 * değerdir; yani veritabanı INSERT/UPDATE/DELETE yetkisi olan herhangi biri,
 * giriş yapmadan aidat silebilir, antrenman uydurabilir, sporcu puanını
 * değiştirebilir. FAZ 2'de yetkiler teker teker geri alınırken bu kapı açılıyor.
 *
 * Tasarım notları:
 *  - Yetki: personeliDogrula (staff çerezi / x-staff-session / Supabase Bearer).
 *  - Tablo beyaz listesi: yalnızca aşağıdaki tablolar. Aksi taktirde 400.
 *  - Kolon filtresi: KANIT_KOLONLAR (kimlik/parola/sahiplik) her zaman atılır;
 *    update'te `id` yalnızca `filtre` üzerinden verilir, gövdeden alınmaz.
 *    Tam kolon beyaz listesi, canlı şemasının tam dökümü alındıktan sonra
 *    TABLO_KOLONLARI doldurularak sıkılaştırılacak (bkz. docs/FAZ2.md 2.2).
 *  - Silme: toplu işlem yok, daima tek satır ve `filtre.id` uuid zorunlu.
 */

const IZIN = {
  dues: { insert: true, update: true, delete: true },
  trainings: { insert: true, update: true, delete: true },
  attendance: { insert: true, update: true, delete: true },
  equipment_stock: { insert: true, update: true, delete: true },
  equipment_logs: { insert: true, update: false, delete: true },
  jersey_sets: { insert: true, update: true, delete: true },
  tasks_assignments: { insert: true, update: true, delete: true },
  club_settings: { insert: false, update: true, delete: false },
  activity_logs: { insert: true, update: false, delete: false },
  prayer_sessions: { insert: true, update: true, delete: true },
  prayer_attendance: { insert: true, update: true, delete: true },
  sponsors: { insert: true, update: true, delete: true },
  match_results: { insert: true, update: true, delete: true },
  players: { insert: false, update: true, delete: false },
  coaches: { insert: false, update: true, delete: false },
} as const;

type Tablo = keyof typeof IZIN;

/** Asla istemciden gelen değerin yazılmasına izin verilmeyen kolonlar. */
const KANIT_KOLONLAR = new Set([
  "id",
  "player_pin",
  "pin",
  "pin_hash",
  "pin_changed",
  "player_credentials",
  "created_by",
  "user_id",
  "auth_user_id",
  "role",
  "staff_role",
  "is_admin",
  "bound_device_id",
  "kvkk_approved",
  "consent_approved",
  "guardian_approved",
  "consent_at",
  "status", // başvuru durumu yalnızca /api/requests/decide ile değişir
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAKS_KOLON = 40;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/** Gövdeden gelen anahtarları süzer: bilinmeyen/tehlikeli kolonlar düşürülür. */
function suz(govde: Record<string, unknown>, tablo: Tablo, islem: "insert" | "update") {
  const temiz: Record<string, unknown> = {};
  const dusurulen: string[] = [];
  const beyazListe = TABLO_KOLONLARI[tablo];

  for (const [anahtar, deger] of Object.entries(govde)) {
    if (!/^[a-z][a-z0-9_]{1,62}$/i.test(anahtar)) {
      dusurulen.push(anahtar);
      continue;
    }
    if (KANIT_KOLONLAR.has(anahtar)) {
      dusurulen.push(anahtar);
      continue;
    }
    // FAZ 2/3: TABLO_KOLONLARI doldurulduysa yalnızca listedekiler geçerli.
    if (beyazListe && !beyazListe.includes(anahtar)) {
      dusurulen.push(anahtar);
      continue;
    }
    if (deger === undefined) continue;
    if (typeof deger === "string" && deger.length > 4000) {
      dusurulen.push(`${anahtar}(çok uzun)`);
      continue;
    }
    temiz[anahtar] = deger;
    if (Object.keys(temiz).length >= MAKS_KOLON) break;
  }

  if (islem === "update" && Object.keys(temiz).length === 0) return { temiz: null, dusurulen };
  if (islem === "insert" && Object.keys(temiz).length === 0) return { temiz: null, dusurulen };
  return { temiz, dusurulen };
}

/**
 * Tablo bazlı kolon beyaz listeleri. Canlı şema dökümü alındıkça doldurulur:
 *   select table_name, string_agg(column_name, ',' order by ordinal_position)
 *     from information_schema.columns
 *    where table_schema='public' group by 1;
 * Doldurulmadığı sürece yalnızca KANIT_KOLONLAR reddedilir (zayıf ama personel
 * kapısı + tablo beyaz listesiyle birlikte kabul edilebilir).
 */
const TABLO_KOLONLARI: Partial<Record<Tablo, readonly string[]>> = {};

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");

  const limit = sinirla(`yaz:${istemciIp(req)}`, 240, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla veri işlemi. Lütfen biraz bekleyin.");
  }

  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const tablo = String(govde?.table ?? "") as Tablo;
  const islem = String(govde?.islem ?? "").toLowerCase() as "insert" | "update" | "delete";

  if (!IZIN[tablo]) {
    return reddet(400, `Bu uç üzerinden yazılamaz: ${tablo || "(boş)"}.`, "table_forbidden");
  }
  if (!["insert", "update", "delete"].includes(islem)) {
    return reddet(400, "islem değeri insert | update | delete olmalı.", "bad_islem");
  }
  if (!IZIN[tablo][islem as "insert" | "update" | "delete"]) {
    return reddet(403, `${tablo} tablosunda ${islem} kapalı.`, "op_forbidden");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/record: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const hamVeri = (govde?.veri ?? {}) as Record<string, unknown>;
  const filtre = (govde?.filtre ?? {}) as Record<string, unknown>;

  type YazmaSonucu = { error?: { code?: string; message?: string } | null };
  let sonuc: YazmaSonucu;

  try {
    if (islem === "delete") {
      const id = String(filtre.id ?? "");
      if (!UUID.test(id)) {
        return reddet(400, "Silme için UUID tipinde 'filtre.id' zorunlu.", "bad_filter");
      }
      sonuc = await supabase.from(tablo).delete().eq("id", id);
    } else {
      const { temiz, dusurulen } = suz(hamVeri, tablo, islem);
      if (!temiz) {
        return reddet(
          400,
          "Yazılacak geçerli alan kalmadı." +
            (dusurulen.length ? ` Atılan alanlar: ${dusurulen.join(", ")}` : ""),
          "empty_payload"
        );
      }
      if (islem === "insert") {
        sonuc = await supabase.from(tablo).insert(temiz).select("id").single();
      } else {
        const id = String(filtre.id ?? "");
        if (!UUID.test(id)) {
          return reddet(400, "Güncelleme için UUID tipinde 'filtre.id' zorunlu.", "bad_filter");
        }
        sonuc = await supabase.from(tablo).update(temiz).eq("id", id).select("id").maybeSingle();
      }
    }
  } catch (e) {
    console.error("admin/record: beklenmeyen hata", e instanceof Error ? e.message : e);
    return reddet(500, "Veri işlemi sırasında sunucu hatası.", "write_failed");
  }

  const hata = sonuc.error;
  if (hata) {
    console.error("admin/record: yazma reddedildi", {
      tablo,
      islem,
      kod: hata.code || "?",
      mesaj: (hata.message || "").slice(0, 300),
    });
    if (hata.code === "42501") {
      return reddet(502, "Veritabanı yazma yetkisi reddetti (FAZ 2 SQL'i service_role'e yetki vermeli).", "grant");
    }
    return reddet(502, `Veritabanı yazmayı reddetti${hata.code ? ` (${hata.code})` : ""}.`, "write_failed");
  }

  return NextResponse.json({ ok: true, tablo, islem });
}
