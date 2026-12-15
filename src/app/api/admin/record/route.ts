import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { aidatDonemEtiketi } from "@/lib/aidat";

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
 *    TABLO_KOLONLARI tablo başına izin verilen kolonları sayar; update'te `id`
 *    yalnızca `filtre` üzerinden verilir, gövdeden alınmaz.
 *  - Silme: toplu işlem yok, daima tek satır ve `filtre.id` uuid zorunlu
 *    (istisna: club_settings — PK'sı `key`, bkz. aşağıdaki özel yol).
 *
 * TABLO_KOLONLARI kaynağı (2026-12-01): her iki depodaki TÜM istemci yazma
 * noktalarının satır satır envanteri — docs/YAZMA_ENVANTERI_FAZ2B.md. Bu liste
 * şemanın tamamı değil, PANELİN GERÇEKTEN YAZDIĞI kolonların toplamıdır;
 * uydurma kolon adları 42703'e düşmeden burada reddedilir. SIRA 3 taşımasında
 * yeni bir kolon gerekirse dökümle doğrulayıp BURAYA ekleyin.
 */

const IZIN = {
  dues: { insert: true, update: true, delete: true },
  trainings: { insert: true, update: true, delete: true },
  // attendance: iki depoda da hiçbir yazma noktası yok (yalnızca salt okuma
  // tespit edildi) — yazma hedefi olarak kapalı tutuluyor.
  equipment_stock: { insert: true, update: true, delete: true },
  equipment_logs: { insert: true, update: true, delete: true },
  jersey_sets: { insert: true, update: true, delete: true },
  tasks_assignments: { insert: true, update: true, delete: true },
  club_settings: { insert: false, update: true, delete: false },
  activity_logs: { insert: true, update: false, delete: true },
  prayer_sessions: { insert: true, update: true, delete: true },
  prayer_attendance: { insert: true, update: true, delete: true },
  sponsors: { insert: true, update: true, delete: true },
  match_results: { insert: true, update: true, delete: true },
  // players/coaches: panel fiilen insert + update + delete yapıyor (envanter
  // SIRA 3 satırı); kapalı bırakmak taşımayı ilk günden kırardı. Kimlik
  // kolonları (pin, created_by, bound_device_id...) KANIT_KOLONLAR'da durur.
  players: { insert: true, update: true, delete: true },
  coaches: { insert: true, update: true, delete: true },
  club_messages: { insert: true, update: false, delete: true },
  match_predictions: { insert: false, update: true, delete: false },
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
  // dues.month_label VERİTABANI tarafından doldurulur
  // (trg_fill_dues_month_label, sema dökümü 3-TRIGGER). İstemci yalnız
  // due_month yazar; buraya yazmaya çalışansa 42703 değil sessiz düşürme görür.
  "month_label",
  // NOT: `status` küresel yasaktan çıkarıldı — aidat tahsilatı (dues.status)
  // ve malzeme teslimi (equipment_logs.status) personelin meşru işi.
  // Başvuru durumu (membership_requests.status) riski ise sürmüyor: tablo
  // IZIN'da yok; onay hâlâ yalnız /api/requests/decide üzerinden verilir.
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// club_settings'in PRIMARY KEY'i `key` (metin); tabloda uuid `id` yok —
// güncelleme bu yüzden filtre.key + upsert(onConflict:key) ile yapılır.
const ANAHTAR = /^[a-z0-9_.:-]{1,80}$/i;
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
 * Tablo bazlı kolon beyaz listeleri — KANIT_KOLONLAR'dakiler bilinçli olarak
 * burada da listelenmez (zaten her zaman reddedilirler). Kaynak:
 * docs/YAZMA_ENVANTERI_FAZ2B.md (her iki depo, 2026-12-01 satır bazlı tarama).
 * Listelenmemiş kolon = reddedilir. Şemayı genişleten yeni bir alan
 * eklendiğinde önce dökümle doğrulanıp buraya yazılır.
 */
const TABLO_KOLONLARI: Partial<Record<Tablo, readonly string[]>> = {
  dues: [
    "player_id", "amount", "payment_date", "due_month",
    "status", "paid_at", "note",
  ],
  trainings: [
    "title", "training_type", "age_groups", "day_of_week", "day",
    "training_date", "start_time", "end_time", "location",
    "coach_id", "coach_name", "extra_player_ids", "notes",
  ],
  equipment_stock: [
    "product_name", "category", "size_label",
    "total_count", "available_count", "stock_count", "photo_url",
  ],
  equipment_logs: [
    "player_id", "item_type", "item_name", "jersey_number",
    "size_label", "condition_status", "status", "notes", "created_at",
  ],
  jersey_sets: [
    "set_name", "kit_type", "size_label", "total_count", "total_quantity",
    "available_count", "photo_url", "items",
  ],
  // home_goals/away_goals/score/week yalnızca sunucunun corumfit senkron
  // rotasında yazılır; personel kapağından puan verilerine dokunulamaz.
  tasks_assignments: [
    "title", "task_type", "age_group", "event_date", "match_time",
    "has_shuttle", "location", "notes", "squad_player_ids",
    "home_team", "away_team", "week_reminder_sent_at", "day_before_reminder_sent_at",
  ],
  club_settings: ["key", "value"],
  activity_logs: ["actor", "action", "details"],
  prayer_sessions: ["title", "qr_token", "session_date", "is_active"],
  prayer_attendance: ["session_id", "player_id"],
  sponsors: [
    "title", "company_name", "logo_url", "description",
    "link_url", "display_order", "is_active",
  ],
  match_results: [
    "match_id", "home_goals", "away_goals",
    "scorer_player_ids", "goal_events", "is_finalized", "updated_at",
  ],
  players: [
    "full_name", "birth_date", "age_group", "secondary_age_group",
    "representative_group", "position", "jersey_number", "parent_phone",
    "player_code", "license_no", "is_representative",
    "skill_points", "points", "goals_scored",
    "stat_pac", "stat_sho", "stat_pas", "stat_dri", "stat_def", "stat_phy",
    "pace", "shooting", "passing", "dribbling", "defending", "physical",
    // card_title bilinçli olarak beyaz listede YOK: unvan yalnız
    // /api/player/record "kart" dalında istatistiklerden otomatik türetilir.
    "card_motto", "photo_url",
  ],
  coaches: ["full_name", "coach_code", "phone", "assigned_groups", "is_active"],
  club_messages: [
    "sender_name", "age_group", "body", "message_text",
    "image_url", "icon_url", "sound_key", "created_at",
  ],
  match_predictions: [
    "actual_home_score", "actual_away_score",
    "actual_scorer_name", "awarded_points", "points_earned",
  ],
};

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
    if (tablo === "club_settings") {
      // Şema gerçeği: PK = key, uuid id YOK. İzin verilen tek işlem update
      // (IZIN'de insert/delete zaten kapalı); hedef satır gövdeden değil,
      // yalnızca filtre.key'den alınır.
      const key = String(filtre.key ?? "").trim();
      if (!ANAHTAR.test(key)) {
        return reddet(
          400,
          "club_settings güncellemesi için metin tipinde 'filtre.key' zorunlu (tabloda id kolonu yoktur).",
          "bad_filter"
        );
      }
      const { temiz, dusurulen } = suz(hamVeri, "club_settings", "update");
      if (!temiz || typeof temiz.value !== "string") {
        return reddet(
          400,
          "club_settings için geçerli bir 'value' metni yok." +
            (dusurulen.length ? ` Atılan alanlar: ${dusurulen.join(", ")}` : ""),
          "empty_payload"
        );
      }
      sonuc = await supabase
        .from("club_settings")
        .upsert({ key, value: temiz.value }, { onConflict: "key" });
    } else if (islem === "delete") {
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
    if (hata.code === "23505" && tablo === "dues") {
      // ÇİFT ÖDEME RACE YAKALAMASI: dues_tek_aidat_odeyen partial unique
      // indeksi (migration 20261215030000_aidat_tekilleme.sql) aynı sporcunun
      // aynı dönemindeki ikinci ödenmiş aidadı reddeder. İki panel aynı anda
      // davrandığında istemci tarafı kontrol atlanabilir; kullanıcı teknik
      // hata yerine aynı Türkçe uyarıyı görür (web ve mobil aynı metni gösterir).
      const hamDonem = String(hamVeri.due_month ?? hamVeri.payment_date ?? "").slice(0, 7);
      return reddet(
        409,
        `Bu sporcunun ${hamDonem ? aidatDonemEtiketi(hamDonem) : "seçilen"} döneminde zaten ödenmiş aidatı var.`,
        "cift_aidat"
      );
    }
    return reddet(502, `Veritabanı yazmayı reddetti${hata.code ? ` (${hata.code})` : ""}.`, "write_failed");
  }

  return NextResponse.json({ ok: true, tablo, islem });
}
