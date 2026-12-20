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
 *  - Silme: tek satır daima `filtre.id` uuid; toplu silme (`sil-toplu`) yalnız
 *    TOPLU_SILME_IZIN'deki tablolarda ve `filtre.ids` uuid dizisiyle yapılır.
 *    (istisna: club_settings — PK'sı `key`, bkz. aşağıdaki özel yol).
 *  - Sunucu hedefli dallar: `kapat-aktif` (yalnız prayer_sessions — hedefi
 *    sunucu seçer, gövde okunmaz) ve `upsert` (yalnız UPSERT_ON_CONFLICT
 *    tabloları; onConflict değeri sunucuda sabittir, istemciden alınmaz).
 *  - K2 (§c-6, docs/K2-OKUMA-GOÇU.md): insert/update/upsert yanıtı yazılan
 *    satırın `id`sini taşır. Okuma göçünden sonra istemcinin insert-geri-
 *    okuma kalıpları (PlayersTab.tsx:788-795, CoachesTab.tsx:405-410,
 *    clubDataService.ts:313-316) SELECT revoke ile imkânsızlaşacağı için
 *    id'nin tek kaynağı bu yanıttır. Eklenen bir alandır; mevcut alanlar
 *    değişmedi (geriye dönük uyumlu).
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

/**
 * `islem: "sil-toplu"` ile toplu silinebilen tablolar — IZIN'de delete:true
 * olanların ALT KÜMESİ. Kanıt (2026-12-20, tarayıcıdan `.in("id", ids)` ile
 * silen tüm çağrı noktaları):
 *   dues               DuesTab.tsx:381, :491 (dönem silme / ödeme iptali)
 *   prayer_attendance  QrAttendanceTab.tsx:219-223 (satır id'leri önce select
 *                      ile toplanır; bkz. api/player/record/route.ts:108-112)
 *   tasks_assignments  TasksTab.tsx:630-633; :667-670 "tümünü sil" id'leri
 *                      önce select ile toplayıp ≤MAKS_TOPLU_ID parçalara böler
 *   equipment_logs     InventoryManager.tsx:1639-1642 (geçmiş temizleme)
 *   activity_logs      ActivityLogsTab.tsx:244
 *   club_messages      NotificationsTab.tsx:338 (tüm bildirim geçmişini temizle)
 */
const TOPLU_SILME_IZIN = new Set<Tablo>([
  "dues",
  "prayer_attendance",
  "tasks_assignments",
  "equipment_logs",
  "activity_logs",
  "club_messages",
]);
const MAKS_TOPLU_ID = 500;

/**
 * `islem: "upsert"` destekleyen tablolar. Çakışma anahtarı sunucuda SABİTTİR;
 * istemci onConflict seçemez. Kanıt: MatchResultsTab.tsx:345-356 —
 * upsert({match_id, home_goals, away_goals, scorer_player_ids, goal_events,
 * is_finalized, updated_at}, { onConflict: "match_id" }).
 */
const UPSERT_ON_CONFLICT: Partial<Record<Tablo, "match_id">> = {
  match_results: "match_id",
};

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

type Islem = "insert" | "update" | "delete" | "sil-toplu" | "kapat-aktif" | "upsert";
const GECERLI_ISLEMLER: readonly Islem[] = [
  "insert",
  "update",
  "delete",
  "sil-toplu",
  "kapat-aktif",
  "upsert",
];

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
    // club_settings.value birim-haritası JSON'u taşır ve büyük kulüplerde
    // 4.000'ı rahat aşabilir (envanter K1 göçü bulgusu); onun tavanı yüksek,
    // diğer her string için 4.000 savunması aynen durur.
    const ustSinir = tablo === "club_settings" && anahtar === "value" ? 60000 : 4000;
    if (typeof deger === "string" && deger.length > ustSinir) {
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
    // welcome_bonus_claimed: PlayersTab.tsx:690 yeni sporcu insert'inde `true`
    // yazar (hoş geldin hediyesi yeni sporcuya anında verilir); :703-711 yalnız
    // hoş geldin migration'ı henüz koşmamışsa alanı düşürüp tekrar dener.
    "welcome_bonus_claimed",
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
    // mesaj_tipi: kilit taslağı §4-e — mesaj türü uçta SUNUCUDA türetilir
    // (duyuru/medya/sistem/iletisim/hesap-silme). Bugün hiçbir tarayıcı
    // insert'i kolonu göndermiyor (MediaTab.tsx:221, TasksTab.tsx:754,
    // TrainingsTab.tsx:285 yalnız body/message_text/age_group/sender_name/
    // image_url/created_at yazıyor); SIRA 3 taşımasında uçlar türü türetip
    // buradan geçirebilsin ve /api/feedback'in yazdığı değerle tek kaynak
    // kalsın diye listeye alındı.
    "mesaj_tipi",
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
  const islem = String(govde?.islem ?? "").toLowerCase() as Islem;

  if (!IZIN[tablo]) {
    return reddet(400, `Bu uç üzerinden yazılamaz: ${tablo || "(boş)"}.`, "table_forbidden");
  }
  if (!GECERLI_ISLEMLER.includes(islem)) {
    return reddet(
      400,
      "islem değeri insert | update | delete | sil-toplu | kapat-aktif | upsert olmalı.",
      "bad_islem"
    );
  }
  if (islem === "insert" || islem === "update" || islem === "delete") {
    if (!IZIN[tablo][islem]) {
      return reddet(403, `${tablo} tablosunda ${islem} kapalı.`, "op_forbidden");
    }
  } else if (islem === "sil-toplu") {
    // Üst küme denetimi: delete:true olmanın ÖTESİNDE TOPLU_SILME_IZIN şart.
    if (!TOPLU_SILME_IZIN.has(tablo)) {
      return reddet(403, `${tablo} tablosunda toplu silme (sil-toplu) kapalı.`, "op_forbidden");
    }
  } else if (islem === "kapat-aktif") {
    if (tablo !== "prayer_sessions") {
      return reddet(403, "kapat-aktif yalnız prayer_sessions tablosunda geçerlidir.", "op_forbidden");
    }
  } else if (islem === "upsert") {
    if (!UPSERT_ON_CONFLICT[tablo]) {
      return reddet(403, `${tablo} tablosunda upsert kapalı.`, "op_forbidden");
    }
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

  type YazmaSonucu = {
    error?: { code?: string; message?: string } | null;
    data?: unknown;
  };
  let sonuc: YazmaSonucu;
  let silinenSayi: number | null = null;
  let kapatilanSayi: number | null = null;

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
    } else if (islem === "sil-toplu") {
      // Toplu silme: hedef YALNIZCA filtre.ids'deki UUID'lerdir — tablo adı
      // dışındaki hiçbir filtre alanı (session_id, tarih aralığı vb.) kabul
      // edilmez; tekil delete'teki UUID denetimi her elemana ayrı ayrı uygulanır.
      if (filtre.ids !== undefined && !Array.isArray(filtre.ids)) {
        return reddet(400, "Toplu silme için 'filtre.ids' bir UUID dizisi olmalı.", "bad_filter");
      }
      const hamIds = Array.isArray(filtre.ids) ? filtre.ids : [];
      if (hamIds.length === 0) {
        return reddet(400, "Toplu silme için en az bir UUID içeren 'filtre.ids' zorunlu.", "bad_filter");
      }
      if (hamIds.length > MAKS_TOPLU_ID) {
        return reddet(
          400,
          `Toplu silmede en fazla ${MAKS_TOPLU_ID} id gönderilebilir; listeyi bölüp tekrar deneyin.`,
          "bad_filter"
        );
      }
      const ids = Array.from(new Set(hamIds.map((x) => String(x))));
      if (!ids.every((x) => UUID.test(x))) {
        return reddet(400, "filtre.ids içinde UUID biçiminde olmayan değer var.", "bad_filter");
      }
      const silme = await supabase.from(tablo).delete().in("id", ids).select("id");
      sonuc = silme;
      silinenSayi = Array.isArray(silme.data) ? silme.data.length : null;
    } else if (islem === "kapat-aktif") {
      // Hedefi sunucu seçer: gövdeden tek alan okunmaz, yalnız AKTİF oturumlar
      // kapanır. QrAttendanceTab.tsx:136-139 ve mobil "yeni QR" akışının
      // update({is_active:false}).eq("is_active",true) kapatmasıyla birebir aynı.
      const kapatma = await supabase
        .from("prayer_sessions")
        .update({ is_active: false })
        .eq("is_active", true)
        .select("id");
      sonuc = kapatma;
      kapatilanSayi = Array.isArray(kapatma.data) ? kapatma.data.length : null;
    } else if (islem === "upsert") {
      // Yalnız UPSERT_ON_CONFLICT tablosu (bugün: match_results → match_id).
      // Kolon süzgeci insert kurallarıyla çalışır (TABLO_KOLONLARI + KANIT_KOLONLAR).
      const cakisma = UPSERT_ON_CONFLICT[tablo];
      const { temiz, dusurulen } = suz(hamVeri, tablo, "insert");
      if (!temiz) {
        return reddet(
          400,
          "Yazılacak geçerli alan kalmadı." +
            (dusurulen.length ? ` Atılan alanlar: ${dusurulen.join(", ")}` : ""),
          "empty_payload"
        );
      }
      if (!cakisma || !UUID.test(String(temiz[cakisma] ?? ""))) {
        return reddet(400, `upsert için gövdede UUID biçiminde '${cakisma ?? "?"}' zorunlu.`, "bad_filter");
      }
      sonuc = await supabase
        .from(tablo)
        .upsert(temiz, { onConflict: cakisma })
        .select("id")
        .maybeSingle();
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

  // K2 §c-6: satır id'si yanıttan taşınır — insert `.select("id").single()`,
  // update/upsert `.maybeSingle()` zaten id'yi sunucuya döndürüyordu; buraya
  // yalnız okunması eklendi. delete/sil-toplu/kapat-aktif/club_settings
  // dallarında satır id'si kavramı yok (silinen/kapatılan sayaçları durur).
  const etkilenenId =
    islem === "insert" || islem === "update" || islem === "upsert"
      ? (sonuc.data as { id?: unknown } | null)?.id
      : undefined;

  return NextResponse.json({
    ok: true,
    tablo,
    islem,
    ...(typeof etkilenenId === "string" && etkilenenId ? { id: etkilenenId } : {}),
    ...(silinenSayi !== null ? { silinen: silinenSayi } : {}),
    ...(kapatilanSayi !== null ? { kapatilan: kapatilanSayi } : {}),
  });
}
