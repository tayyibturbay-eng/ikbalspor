"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubLiveUpdates } from "@/lib/realtime-club";
import { AGE_GROUPS, Player } from "@/types/club";
import { useOnay } from "@/components/ui/OnayDialog";
import { PlayerPicker } from "@/components/admin/PlayerPicker";

const supabase = createClient();

/* ------------------------------------------------------------------ */
/*  K1: yazma sunucu üzerinden (FAZ 2)                                 */
/*                                                                     */
/*  Tarayıcı anon anahtarla doğrudan PostgREST'e YAZMIYOR; tüm         */
/*  INSERT/UPDATE/DELETE çağrıları /api/admin/record vekiline gidiyor  */
/*  (AttendanceReport.tsx kalıbı: personel çerezi tarayıcıda otomatik  */
/*  gider, Supabase Auth token'ı varsa Bearer eklenir). OKUMALAR       */
/*  bilinçli olarak anon istemcide kaldı. Vekil insert'te satır        */
/*  DÖNDÜRMEZ — satırı gereken yerler yazma sonrası yeniden okumayla   */
/*  (bilinen id kümesiyle fark) bulur; bkz. K1 notları.                */
/* ------------------------------------------------------------------ */
async function personelBasliklari(): Promise<Record<string, string>> {
  const basliklar: Record<string, string> = { "Content-Type": "application/json" };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) basliklar.Authorization = `Bearer ${token}`;
  return basliklar;
}

async function adminYaz(params: {
  table: string;
  islem: "insert" | "update" | "delete" | "sil-toplu";
  veri?: Record<string, unknown>;
  filtre?: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/admin/record", {
      method: "POST",
      headers: await personelBasliklari(),
      credentials: "include",
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin." };
  }
}

interface JerseySetRow {
  id: string;
  set_name: string;
  kit_type: string;
  size_label?: string | null;
  total_count: number;
  available_count: number;
  photo_url?: string | null;
}

interface StockItemRow {
  id: string;
  product_name: string;
  category: string;
  size_label?: string | null;
  item_number?: number | null;
  total_count: number;
  available_count: number;
  photo_url?: string | null;
}

interface EquipmentLogRow {
  id: string;
  player_id: string;
  item_type?: string | null;
  item_name: string;
  jersey_number?: number | null;
  size_label?: string | null;
  condition_status?: string | null;
  status: string;
  notes?: string | null;
  created_at: string;
}

interface UnitDetail {
  id: string;
  parent_id: string;
  number: number;
  size: string;
  status: "Müsait" | "Teslim Edildi" | "Kayıp";
  is_goalkeeper?: boolean;
  assigned_to?: string;
}

interface InventoryManagerProps {
  players: Player[];
  onFeedback?: (msg: string) => void;
  onLogActivity?: (action: string, details: string) => Promise<void>;
}

const SIZE_OPTIONS = ["XS", "S", "M", "L", "XL", "XXL", "Standart"] as const;

const CONDITION_OPTIONS = [
  "Yeni / Sıfır",
  "İyi Durumda",
  "Kullanılmış",
  "Yıpranmış",
] as const;

const UNIT_SELECTABLE_STATUSES: Array<"Müsait" | "Kayıp"> = [
  "Müsait",
  "Kayıp",
];

const STATUS_FALLBACKS: Record<string, string[]> = {
  teslim_edildi: ["Teslim Edildi", "delivered", "assigned", "emanet"],
  iade_alindi: ["İade Edildi", "returned", "iade"],
  kayip: ["Kayıp", "Kayıp / Hasarlı", "lost", "damaged"],
};

function isDefaultGoalkeeperNumber(num: number): boolean {
  return num === 1 || num === 12;
}

/* Tasarım dili (DESIGN.md §1): durum renkleri sabit hex değil, iki temada da
   çalışan semantik token'lardan boyanır; rozetler k-etiket ailesindendir. */
function getUnitCardStyle(status: UnitDetail["status"]): string {
  if (status === "Kayıp") {
    return "bg-[var(--status-danger-bg)] border-[var(--status-danger-text)]/40";
  }
  if (status === "Teslim Edildi") {
    return "bg-[var(--status-warning-bg)] border-[var(--status-warning-text)]/40";
  }
  return "bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--status-success-text)]/60";
}

function getUnitBadgeStyle(status: UnitDetail["status"]): string {
  if (status === "Kayıp") {
    return "k-etiket k-etiket--tehlike !py-0";
  }
  if (status === "Teslim Edildi") {
    return "k-etiket k-etiket--uyari !py-0";
  }
  return "k-etiket k-etiket--basari !py-0";
}

/* Geçmiş satırındaki işlem durumu için k-etiket varyantı (fallback zincirinin
   çıktısı farklı dillerde olabildiğinden alt-dizi eşleşmesiyle bulunur). */
function logEtiketSinifi(status: string): string {
  const s = (status || "").toLocaleLowerCase("tr-TR");
  if (s.includes("teslim") || s.includes("delivered") || s.includes("assigned") || s.includes("emanet"))
    return "k-etiket k-etiket--uyari";
  if (s.includes("iade") || s.includes("return"))
    return "k-etiket k-etiket--lacivert";
  if (s.includes("kayıp") || s.includes("kayip") || s.includes("lost") || s.includes("damaged"))
    return "k-etiket k-etiket--tehlike";
  return "k-etiket k-etiket--lacivert";
}

/* DESIGN.md §4: ikon seti yok — inline SVG, tek çizgi sözleşmesi. */
function IkonOnay() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-3 h-3 shrink-0"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function IkonKapat() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-3 h-3 shrink-0"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/*  GÖRSEL NORMALİZASYONU — kök neden düzeltmesi                       */
/*                                                                     */
/*  Eski kayıtlarda üç bozuk photo_url biçimi birikti:                 */
/*   1) "blob:https://..." — yükleme başarısızken nesne-URL'si DB'ye   */
/*      yazılabiliyordu; blob'lar yalnız o sekme oturumunda yaşar,     */
/*      çıkış-giriş/yenileme sonrası ÖLÜR → "görsel kırıldı".          */
/*   2) "/inventory/..." veya "inventory/..." — bucket yolu site       */
/*      köküne göre çözülüp 404 veriyordu.                             */
/*   3) Boş "/icon.png" — yer tutucu, gerçek görsel değil.             */
/*  Tek yardımcı hem yazarken hem okurken normalize eder; mutlak ve    */
/*  dış host URL'lerine dokunmaz.                                      */
/* ------------------------------------------------------------------ */
const LOGO_PLACEHOLDER = "/logo.png";

function normalizePhotoUrl(raw?: string | null): string {
  const t = (raw || "").trim();
  if (!t || /^\/icon\.png$/i.test(t)) return "/icon.png";
  // Oturum-ömrü blob/data URL'leri: kalıcı kayıt olarak anlamsız.
  if (/^(blob|data):/i.test(t)) return LOGO_PLACEHOLDER;
  // Şemasız yol: bucket-yolu uzantılarını club-media public URL'sine çevir.
  const mutlakDegil = !/^[a-z][a-z0-9+.-]*:\/\//i.test(t);
  const bucketYol = t.startsWith("/") ? t.slice(1) : t;
  if (
    mutlakDegil &&
    /^inventory\/[^?#]+\.(png|jpe?g|webp|gif|avif|svg)$/i.test(bucketYol)
  ) {
    try {
      const { data } = supabase.storage
        .from("club-media")
        .getPublicUrl(bucketYol);
      if (data?.publicUrl) return data.publicUrl;
    } catch {
      // istemci hazır değilse yolu olduğu gibi bırak
    }
  }
  // Mutlak URL'ler (public URL + dış hostlar) ve site içi yollar olduğu gibi.
  return t;
}

/* Yazma tarafı: ölü blob/data URL'si ve placeholder'lar DB'ye "gerçek görsel"
   gibi yazılmaz; geri kalan normalize edilmiş (mümkünse mutlak) değer gider. */
function gecerliKapakUrl(raw: string): string {
  const t = normalizePhotoUrl(raw);
  if (t === LOGO_PLACEHOLDER || t === "/icon.png") return "/icon.png";
  return t;
}

/* Okuma tarafı kapak görseli: normalize + kırık görselde kulüp logosu ve
   "Görsel yüklenemedi" ipucu. raw=true → oluşturulmakta olan önizlemede
   (blob: yerel olarak geçerlidir) normalizasyon atlanır. */
function KapakGorsel({
  src,
  alt,
  className,
  raw = false,
}: {
  src?: string | null;
  alt: string;
  className: string;
  raw?: boolean;
}) {
  const hedef = raw ? (src || "").trim() || "/icon.png" : normalizePhotoUrl(src);
  const [kirik, setKirik] = useState(false);
  useEffect(() => setKirik(false), [hedef]);
  const kaynak = kirik ? LOGO_PLACEHOLDER : hedef;
  return (
    <img
      src={kaynak}
      alt={kirik ? `${alt} — görsel yüklenemedi` : alt}
      title={kirik ? "Görsel yüklenemedi" : undefined}
      onError={() => setKirik(true)}
      className={className}
    />
  );
}

/* TR-güvenli ad normalizasyonu — mobil tarafla aynı sözleşme ("İ" → "i"). */
function normAd(s: string): string {
  return (s || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/i̇/g, "i")
    .replace(/[’'"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function durumAktifZimmet(status: string): "aktif" | "sonlu" | "bilinmiyor" {
  const s = (status || "").toLocaleLowerCase("tr-TR");
  if (
    s.includes("teslim") ||
    s.includes("delivered") ||
    s.includes("assigned") ||
    s.includes("emanet")
  )
    return "aktif";
  if (
    s.includes("iade") ||
    s.includes("return") ||
    s.includes("kayıp") ||
    s.includes("kayip") ||
    s.includes("lost") ||
    s.includes("damaged")
  )
    return "sonlu";
  return "bilinmiyor";
}

function buildDefaultUnits(
  parentId: string,
  totalCount: number,
  availableCount: number,
  defaultSize: string,
  preferredFirstNumber?: number | null
): UnitDetail[] {
  const count = Math.max(1, Number(totalCount || 1));
  const unavailableCount = Math.max(
    0,
    Math.min(count, count - Number(availableCount ?? count))
  );
  return Array.from({ length: count }, (_, idx) => {
    const num =
      idx === 0 && preferredFirstNumber && preferredFirstNumber > 0
        ? preferredFirstNumber
        : idx + 1;
    const isOut = idx < unavailableCount;
    return {
      id: `${parentId}-u-${num}-${idx}`,
      parent_id: parentId,
      number: num,
      size: defaultSize || "M",
      status: isOut ? "Teslim Edildi" : "Müsait",
      is_goalkeeper: isDefaultGoalkeeperNumber(num),
    };
  });
}

export function InventoryManager({
  players,
  onFeedback,
  onLogActivity,
}: InventoryManagerProps) {
  const { onay } = useOnay();
  const [jerseySets, setJerseySets] = useState<JerseySetRow[]>([]);
  const [stockItems, setStockItems] = useState<StockItemRow[]>([]);
  const [logs, setLogs] = useState<EquipmentLogRow[]>([]);

  const [panelTab, setPanelTab] = useState<"forma" | "ekipman">("forma");
  // TEK SAYFA: kart ızgarası, birim/zimmet paneli ve "Yeni Ekle" formu aynı
  // ekranın alt alta bölümleridir (kullanıcı ayrık "Katalog" sekmesi istemedi).

  const [jerseyName, setJerseyName] = useState("");
  const [kitType, setKitType] = useState("İç Saha");
  const [jerseyQty, setJerseyQty] = useState("20");
  const [jerseyDefaultSize, setJerseyDefaultSize] = useState("M");
  const [jerseyPhotoUrl, setJerseyPhotoUrl] = useState("/icon.png");
  const [creatingJersey, setCreatingJersey] = useState(false);

  const [productName, setProductName] = useState("");
  const [category, setCategory] = useState("Eşofman Takımı");
  const [otherQty, setOtherQty] = useState("10");
  const [otherSize, setOtherSize] = useState("M");
  const [otherNumber, setOtherNumber] = useState("");
  const [otherPhotoUrl, setOtherPhotoUrl] = useState("/icon.png");
  const [creatingOther, setCreatingOther] = useState(false);

  const [selectedJerseySetId, setSelectedJerseySetId] = useState<string>("");
  const [selectedStockId, setSelectedStockId] = useState<string>("");
  const [deletingSetId, setDeletingSetId] = useState<string | null>(null);
  const [deletingStockId, setDeletingStockId] = useState<string | null>(null);

  const [jerseyUnitsMap, setJerseyUnitsMap] = useState<
    Record<string, UnitDetail[]>
  >({});
  const [stockUnitsMap, setStockUnitsMap] = useState<
    Record<string, UnitDetail[]>
  >({});

  const [customJerseyNumber, setCustomJerseyNumber] = useState("");
  const [customJerseySize, setCustomJerseySize] = useState("M");

  const [customStockNumber, setCustomStockNumber] = useState("");
  const [customStockSize, setCustomStockSize] = useState("M");

  const [ageFilter, setAgeFilter] = useState<string>("Tümü");
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>("");
  const [jerseyNumber, setJerseyNumber] = useState<string>("");
  const [sizeLabel, setSizeLabel] = useState<string>("L");
  const [conditionStatus, setConditionStatus] = useState<string>("Yeni / Sıfır");
  const [actionStatus, setActionStatus] = useState<
    "teslim_edildi" | "iade_alindi"
  >("teslim_edildi");
  const [notes, setNotes] = useState<string>("");

  const [historyFilterPlayerId, setHistoryFilterPlayerId] =
    useState<string>("all");
  const [selectedLogIds, setSelectedLogIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearingHistory, setClearingHistory] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Yükleme/hata durumu gerçek durum bildirimleri olsun; realtime
  // tazelenmelerinde iskelet flaşlanmasın diye yalnız ilk çekimde kullanılır.
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const notify = useCallback(
    (ok: boolean, text: string) => {
      setFeedback({ ok, text });
      onFeedback?.(text);
    },
    [onFeedback]
  );

  const playerMap = useMemo(() => {
    const map = new Map<string, Player>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  const filteredPlayers = useMemo(() => {
    if (ageFilter === "Tümü") return players;
    return players.filter((p) => p.age_group === ageFilter);
  }, [players, ageFilter]);

  /* "Kimde?" tek kaynak: equipment_logs (created_at DESC geldi) en yeni
    olayı kazanır — teslim → sahip, iade/kayıp → boş. Ekstra sorgu yok;
    anahtar: normalize(item_name) + "::" + jersey_number. */
  const aktifZimmetSahipleri = useMemo(() => {
    const harita = new Map<string, string>();
    for (const log of logs) {
      const key = `${normAd(log.item_name)}::${log.jersey_number ?? ""}`;
      if (harita.has(key)) continue; // daha yeni satır zaten kararını verdi
      const hal = durumAktifZimmet(log.status);
      if (hal === "aktif") {
        const ad = playerMap.get(log.player_id)?.full_name;
        if (ad) harita.set(key, ad);
        else harita.set(key, ""); // sahip çözülemedi: eski satıra düşme
      } else if (hal === "sonlu") {
        harita.set(key, ""); // iade/kayıp teslimi geçersiz kılar
      }
      // "bilinmiyor": eski satıra bakmaya devam et
    }
    return harita;
  }, [logs, playerMap]);

  /* null = log'da bu birim için hiç kayıt yok (eski assigned_to yedeğe geçer);
     "" = kayıt var ama zimmet açık değil (iade/kayıp). */
  function unitSahibi(itemName: string, number: number): string | null {
    return aktifZimmetSahipleri.get(`${normAd(itemName)}::${number}`) ?? null;
  }

  function kartSahibi(itemName: string, unit: UnitDetail): string {
    const logSahip = unitSahibi(itemName, unit.number);
    if (logSahip !== null) return logSahip;
    return unit.status === "Teslim Edildi" ? unit.assigned_to || "" : "";
  }

  /* ---- TEK SAYIM KAYNAĞI --------------------------------------------
     Kart rozetleri, "Stok x/y" etiketleri ve birim paneli bundan önce
     ÜÇ ayrı yerden sayıyordu ve toplamlar tutmuyordu:
       • kart "N zimmetli" = total_count - available_count (DB) — kayıplar
         zimmetli sayılıyordu;
       • birim paneli = club_settings'teki birim listesi (status sayımı);
       • DB sayaçları, birim ekle/sil ve Kayıp→Müsait dönüşlerinde hiç
         güncellenmiyordu → kalıcı sürüklenme.
     Artık tek hesap: birim listesi (units map, yoksa DB'den türeyen varsayılan).
     teslim = "Teslim Edildi", kayıp = "Kayıp", müsait = kalan.
     DB sayaçları da her işlemde bu türetime göre geri yazılır (yakınsama). */
  function jerseyBirimleri(j: JerseySetRow): UnitDetail[] {
    const existing = jerseyUnitsMap[j.id];
    return existing && existing.length > 0
      ? existing
      : buildDefaultUnits(
          j.id,
          j.total_count,
          j.available_count,
          j.size_label || "M"
        );
  }

  function stokBirimleri(s: StockItemRow): UnitDetail[] {
    const existing = stockUnitsMap[s.id];
    return existing && existing.length > 0
      ? existing
      : buildDefaultUnits(
          s.id,
          s.total_count,
          s.available_count,
          s.size_label || "M",
          s.item_number
        );
  }

  function birimSayilari(list: UnitDetail[]) {
    const toplam = list.length;
    const teslim = list.filter((u) => u.status === "Teslim Edildi").length;
    const kayip = list.filter((u) => u.status === "Kayıp").length;
    return { toplam, teslim, kayip, musait: Math.max(0, toplam - teslim - kayip) };
  }

  /* Birim listesi değiştiğinde DB sayaçlarını türetime eşitle (tek doğruluk).
     await edilir: ardından gelen fetchInventoryData eski sayacı geri yazmasın. */
  async function dbSayilariEsitle(
    tip: "forma" | "ekipman",
    id: string,
    list: UnitDetail[]
  ) {
    const s = birimSayilari(list);
    if (tip === "forma") {
      setJerseySets((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, total_count: s.toplam, available_count: s.musait }
            : item
        )
      );
      // K1: yazma sunucu üzerinden (eski kod da sonucu yok sayıyordu).
      await adminYaz({
        table: "jersey_sets",
        islem: "update",
        veri: { total_count: s.toplam, available_count: s.musait },
        filtre: { id },
      });
    } else {
      setStockItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, total_count: s.toplam, available_count: s.musait }
            : item
        )
      );
      // K1: yazma sunucu üzerinden (eski kod da sonucu yok sayıyordu).
      await adminYaz({
        table: "equipment_stock",
        islem: "update",
        veri: { total_count: s.toplam, available_count: s.musait },
        filtre: { id },
      });
    }
  }

  /* Üst admin sayfası her realtime burst'te players'a YENİ dizi kimliği
     veriyor. Bu kimlik fetchInventoryData'nın deps'ine girerse effect
     cleanup+remount olur, realtime kanalı kopar, syncUnitMapsFromDb
     (WRITE yapabiliyor) tekrar tekrar çalışırdı. players artık effect
     zincirinde değil; asenkron okumalar ref'ten yapılır. Ref her render'da
     (render gövdesinde) güncellenir; fetchInventoryData yalnız async
     bağlamlardan (timer, realtime olayı, mutation sonrası) çağrıldığından
     okuma her zaman commit edilmiş son dizeri görür — stale closure yok. */
  const playersRef = useRef<Player[]>(players);
  playersRef.current = players;

  /* Üst sayfa players'ı async yüklediği için mount'ta boş gelebilir; ilk
     varsayılan seçim fetchInventoryData içinde kaçarsa buradan gelir. Sadece
     state yazar (aynı değer → React bail-out); eski kalıptaki gibi kanal
     kurup sorgu atan effect zincirini tetiklemez. */
  useEffect(() => {
    setSelectedPlayerId((prev) => prev || players[0]?.id || "");
  }, [players]);

  const fetchInventoryData = useCallback(async () => {
    const [jRes, sRes, lRes] = await Promise.all([
      supabase
        .from("jersey_sets")
        .select("*")
        .order("set_name", { ascending: true }),
      supabase
        .from("equipment_stock")
        .select("*")
        .order("product_name", { ascending: true }),
      supabase
        .from("equipment_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200),
    ]);

    setLoadError(
      jRes.error?.message || sRes.error?.message || lRes.error?.message || null
    );

    const jList = (jRes.data as JerseySetRow[] | null) || [];
    const sList = (sRes.data as StockItemRow[] | null) || [];
    const lList = (lRes.data as EquipmentLogRow[] | null) || [];

    setInitialLoaded(true);
    setJerseySets(jList);
    setStockItems(sList);
    setLogs(lList);

    setSelectedPlayerId((prev) => prev || playersRef.current[0]?.id || "");
    setSelectedJerseySetId((prev) =>
      jList.some((x) => x.id === prev) ? prev : jList[0]?.id || ""
    );
    setSelectedStockId((prev) =>
      sList.some((x) => x.id === prev) ? prev : sList[0]?.id || ""
    );
    // players bilinçli olarak deps'te değil: güncel değer playersRef'ten
    // okunuyor (yukarıdaki yorum). Böylece kimlik stabil kalır ve aşağıdaki
    // effect yalnız mount'ta çalışır.
  }, []);

  const syncUnitMapsFromDb = useCallback(async () => {
    try {
      const { data } = await supabase
        .from("club_settings")
        .select("key, value")
        .in("key", ["ikbal_jersey_units_v1", "ikbal_stock_units_v1"]);

      const byKey = new Map<string, string>();
      for (const row of (data || []) as Array<{
        key?: string;
        value?: string | null;
      }>) {
        if (row.key && row.value) byKey.set(row.key, row.value);
      }

      const dbJersey = byKey.get("ikbal_jersey_units_v1");
      if (dbJersey) {
        setJerseyUnitsMap(JSON.parse(dbJersey) as Record<string, UnitDetail[]>);
        localStorage.setItem("ikbal_jersey_units_v1", dbJersey);
      } else {
        const rawJ = localStorage.getItem("ikbal_jersey_units_v1");
        if (rawJ) {
          setJerseyUnitsMap(JSON.parse(rawJ) as Record<string, UnitDetail[]>);
          // K1: yazma sunucu üzerinden. club_settings'in PK'sı `key`; vekil bu
          // tabloda update dalında sunucu tarafında onConflict:key upsert yapar.
          await adminYaz({
            table: "club_settings",
            islem: "update",
            veri: { value: rawJ },
            filtre: { key: "ikbal_jersey_units_v1" },
          });
        }
      }

      const dbStock = byKey.get("ikbal_stock_units_v1");
      if (dbStock) {
        setStockUnitsMap(JSON.parse(dbStock) as Record<string, UnitDetail[]>);
        localStorage.setItem("ikbal_stock_units_v1", dbStock);
      } else {
        const rawS = localStorage.getItem("ikbal_stock_units_v1");
        if (rawS) {
          setStockUnitsMap(JSON.parse(rawS) as Record<string, UnitDetail[]>);
          // K1: yazma sunucu üzerinden (club_settings anahtarlı upsert yolu).
          await adminYaz({
            table: "club_settings",
            islem: "update",
            veri: { value: rawS },
            filtre: { key: "ikbal_stock_units_v1" },
          });
        }
      }
    } catch {
      // yoksay
    }
  }, []);

  /* Mount-once: iki callback de stabil artık (fetchInventoryData players'ı
     ref'ten okuyor, syncUnitMapsFromDb deps'siz), yani bu effect yalnız
     mount'ta çalışır; üst sayfanın players kimliği değişse de kanal
     kapanıp yeniden kurulmaz. Birim haritaları DB'den burada BİR KEZ
     alınır; realtime olayları club_settings'i dinlemediği için olay
     başına syncUnitMapsFromDb çağırmak gereksiz okuma + upsert WRITE
     demekti — olaylar yalnız veri tazelemesi yapar. Cleanup kanalı ve
     timer'ı kapatır, sızıntı bırakmaz. */
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void syncUnitMapsFromDb();
      void fetchInventoryData();
    }, 0);

    const unsubscribe = subscribeClubLiveUpdates(
      supabase,
      () => {
        void fetchInventoryData();
      },
      "admin-inventory-live"
    );

    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [fetchInventoryData, syncUnitMapsFromDb]);

  function saveJerseyUnitsMap(next: Record<string, UnitDetail[]>) {
    setJerseyUnitsMap(next);
    const serialized = JSON.stringify(next);
    try {
      localStorage.setItem("ikbal_jersey_units_v1", serialized);
    } catch {
      // yoksay
    }
    // K1: yazma sunucu üzerinden; sonucun beklenmeyen (void) semantik korundu.
    void adminYaz({
      table: "club_settings",
      islem: "update",
      veri: { value: serialized },
      filtre: { key: "ikbal_jersey_units_v1" },
    });
  }

  function saveStockUnitsMap(next: Record<string, UnitDetail[]>) {
    setStockUnitsMap(next);
    const serialized = JSON.stringify(next);
    try {
      localStorage.setItem("ikbal_stock_units_v1", serialized);
    } catch {
      // yoksay
    }
    // K1: yazma sunucu üzerinden; sonucun beklenmeyen (void) semantik korundu.
    void adminYaz({
      table: "club_settings",
      islem: "update",
      veri: { value: serialized },
      filtre: { key: "ikbal_stock_units_v1" },
    });
  }

  const activeJerseySet = useMemo(
    () =>
      jerseySets.find((j) => j.id === selectedJerseySetId) ||
      jerseySets[0] ||
      null,
    [jerseySets, selectedJerseySetId]
  );

  const activeOtherItem = useMemo(
    () =>
      stockItems.find((s) => s.id === selectedStockId) || stockItems[0] || null,
    [stockItems, selectedStockId]
  );

  const currentJerseyUnits: UnitDetail[] = useMemo(() => {
    if (!activeJerseySet) return [];
    const existing = jerseyUnitsMap[activeJerseySet.id];
    const base =
      existing && existing.length > 0
        ? existing
        : buildDefaultUnits(
            activeJerseySet.id,
            activeJerseySet.total_count,
            activeJerseySet.available_count,
            activeJerseySet.size_label || "M"
          );
    return base.map((u) => ({
      ...u,
      is_goalkeeper:
        typeof u.is_goalkeeper === "boolean"
          ? u.is_goalkeeper
          : isDefaultGoalkeeperNumber(u.number),
    }));
  }, [activeJerseySet, jerseyUnitsMap]);

  const currentStockUnits: UnitDetail[] = useMemo(() => {
    if (!activeOtherItem) return [];
    const existing = stockUnitsMap[activeOtherItem.id];
    if (existing && existing.length > 0) return existing;
    return buildDefaultUnits(
      activeOtherItem.id,
      activeOtherItem.total_count,
      activeOtherItem.available_count,
      activeOtherItem.size_label || "M",
      activeOtherItem.item_number
    );
  }, [activeOtherItem, stockUnitsMap]);

  async function insertEquipmentLogSafe(payload: {
    player_id: string;
    item_type: string;
    item_name: string;
    jersey_number: number | null;
    size_label: string;
    condition_status: string;
    status: string;
    notes: string | null;
    created_at: string;
  }) {
    if (!payload.player_id) return { error: null };

    // K1: yazma sunucu üzerinden. Vekil PostgREST'in ham hata metnini geri
    // taşımaz; kontrol kısıtı ihlali yanıt metninde SQL kodu "(23514)" olarak
    // görünür — eski "equipment_logs_status_check" metin kontrolü bu koda
    // taşındı. Aday durum listesi ve deneme sırası BİREBİR korunur.
    const res = await adminYaz({
      table: "equipment_logs",
      islem: "insert",
      veri: payload,
    });
    if (res.ok) return { error: null };

    const hataMetni = res.error || "";
    if (hataMetni.includes("23514")) {
      const candidates = STATUS_FALLBACKS[payload.status] || [
        "Teslim Edildi",
        "İade Edildi",
        "Kayıp",
      ];
      for (const candidate of candidates) {
        const retryStatus = await adminYaz({
          table: "equipment_logs",
          islem: "insert",
          veri: { ...payload, status: candidate },
        });
        if (retryStatus.ok) return { error: null };
      }
    }

    // Eski şemada condition_status/item_type kolonları yoksa (42703 ya da
    // PGRST204 "schema cache") bu iki alan düşürülüp tekrar denenir — eski
    // davranışın vekil taşımasındaki kod tabanlı karşılığı.
    const missingCol =
      hataMetni.includes("42703") ||
      hataMetni.includes("PGRST204") ||
      hataMetni.includes("schema cache");

    if (missingCol) {
      const {
        condition_status: _c,
        item_type: _t,
        ...fallbackPayload
      } = payload;
      void _c;
      void _t;
      const retry = await adminYaz({
        table: "equipment_logs",
        islem: "insert",
        veri: fallbackPayload,
      });
      return {
        error: retry.ok ? null : retry.error || "Kayıt sunucuya yazılamadı.",
      };
    }

    return { error: hataMetni || "Kayıt sunucuya yazılamadı." };
  }

  async function applyLostDeductionForJersey(
    setRow: JerseySetRow,
    unit: UnitDetail
  ) {
    const fixedTotal = Number(setRow.total_count || 0);
    const nextAvail = Math.max(
      0,
      Math.min(fixedTotal, Number(setRow.available_count || 0) - 1)
    );

    setJerseySets((prev) =>
      prev.map((item) =>
        item.id === setRow.id ? { ...item, available_count: nextAvail } : item
      )
    );

    // K1: yazma sunucu üzerinden (eski kod da sonucu yok sayıyordu).
    await adminYaz({
      table: "jersey_sets",
      islem: "update",
      veri: { available_count: nextAvail },
      filtre: { id: setRow.id },
    });

    await insertEquipmentLogSafe({
      player_id: selectedPlayerId || players[0]?.id || "",
      item_type: "forma",
      item_name: setRow.set_name,
      jersey_number: unit.number,
      size_label: unit.size,
      condition_status: "Kayıp / Hasarlı",
      status: "kayip",
      notes: `Beden/Numara/Durum panelinden #${unit.number} kayıp işaretlendi (${nextAvail}/${fixedTotal}).`,
      created_at: new Date().toISOString(),
    });

    await onLogActivity?.(
      "Forma Kayıp Stok Düşümü",
      `${setRow.set_name} #${unit.number} (${unit.size}) Kayıp seçildi -> Stok ${nextAvail}/${fixedTotal}`
    );
    notify(
      true,
      `${setRow.set_name} #${unit.number} Kayıp olarak işaretlendi (${nextAvail}/${fixedTotal}).`
    );
  }

  async function applyLostDeductionForStock(
    stockRow: StockItemRow,
    unit: UnitDetail
  ) {
    const fixedTotal = Number(stockRow.total_count || 0);
    const nextAvail = Math.max(
      0,
      Math.min(fixedTotal, Number(stockRow.available_count || 0) - 1)
    );

    setStockItems((prev) =>
      prev.map((item) =>
        item.id === stockRow.id
          ? { ...item, available_count: nextAvail }
          : item
      )
    );

    // K1: yazma sunucu üzerinden (eski kod da sonucu yok sayıyordu).
    await adminYaz({
      table: "equipment_stock",
      islem: "update",
      veri: { available_count: nextAvail },
      filtre: { id: stockRow.id },
    });

    await insertEquipmentLogSafe({
      player_id: selectedPlayerId || players[0]?.id || "",
      item_type: "ekipman",
      item_name: stockRow.product_name,
      jersey_number: unit.number,
      size_label: unit.size,
      condition_status: "Kayıp / Hasarlı",
      status: "kayip",
      notes: `Beden/Numara/Durum panelinden #${unit.number} kayıp işaretlendi (${nextAvail}/${fixedTotal}).`,
      created_at: new Date().toISOString(),
    });

    await onLogActivity?.(
      "Malzeme Kayıp Stok Düşümü",
      `${stockRow.product_name} #${unit.number} (${unit.size}) Kayıp seçildi -> Stok ${nextAvail}/${fixedTotal}`
    );
    notify(
      true,
      `${stockRow.product_name} #${unit.number} Kayıp olarak işaretlendi (${nextAvail}/${fixedTotal}).`
    );
  }

  async function handleUpdateJerseyUnit(
    unitId: string,
    patch: Partial<UnitDetail>
  ) {
    if (!activeJerseySet) return;
    const prevUnit = currentJerseyUnits.find((u) => u.id === unitId);
    if (!prevUnit) return;

    const updatedUnit: UnitDetail = { ...prevUnit, ...patch };
    const updatedList = currentJerseyUnits.map((u) =>
      u.id === unitId ? updatedUnit : u
    );
    saveJerseyUnitsMap({
      ...jerseyUnitsMap,
      [activeJerseySet.id]: updatedList,
    });

    if (prevUnit.status !== "Kayıp" && updatedUnit.status === "Kayıp") {
      await applyLostDeductionForJersey(activeJerseySet, updatedUnit);
      // Uygulanan -1 yerine tek kaynaktan türeyen sayaçları yaz (sürüklenme payı kalmasın).
      await dbSayilariEsitle("forma", activeJerseySet.id, updatedList);
      await fetchInventoryData();
    } else if (prevUnit.status === "Kayıp" && updatedUnit.status === "Müsait") {
      // Kayıp → Müsait dönüşünde stok hiç geri eklenmiyordu (sürüklenme kaynağı #3).
      await dbSayilariEsitle("forma", activeJerseySet.id, updatedList);
      const s = birimSayilari(updatedList);
      await onLogActivity?.(
        "Forma Stoğa Dönüş",
        `${activeJerseySet.set_name} #${updatedUnit.number} kayıptan müsaite alındı (Stok ${s.musait}/${s.toplam}).`
      );
      notify(
        true,
        `#${updatedUnit.number} stoğa döndü — stok ${s.musait}/${s.toplam}.`
      );
      await fetchInventoryData();
    }
  }

  async function handleToggleGoalkeeperForUnit(unit: UnitDetail) {
    if (!activeJerseySet) return;
    const hedef = !unit.is_goalkeeper;
    const updatedList = currentJerseyUnits.map((u) =>
      u.id === unit.id ? { ...u, is_goalkeeper: hedef } : u
    );
    saveJerseyUnitsMap({
      ...jerseyUnitsMap,
      [activeJerseySet.id]: updatedList,
    });
    await onLogActivity?.(
      hedef ? "Kaleci Forması İşaretleme" : "Kaleci Forması Kaldırma",
      `${activeJerseySet.set_name} #${unit.number} ${
        hedef
          ? "kaleci forması olarak işaretlendi."
          : "kaleci forması olmaktan çıkarıldı."
      }`
    );
    notify(
      true,
      `${activeJerseySet.set_name} #${unit.number} ${
        hedef
          ? "kaleci forması olarak işaretlendi."
          : "artık kaleci forması değil."
      }`
    );
  }

  async function handleDeleteJerseyUnit(unit: UnitDetail) {
    if (!activeJerseySet) return;
    if (
      !(await onay(
        `#${unit.number} numaralı formayı bu panelden silmek istediğinizden emin misiniz? Forma sayısı buna göre güncellenir.`,
        { baslik: "Formayı Sil", olumluMetin: "Evet, Sil" }
      ))
    )
      return;

    const updatedList = currentJerseyUnits.filter((u) => u.id !== unit.id);
    saveJerseyUnitsMap({
      ...jerseyUnitsMap,
      [activeJerseySet.id]: updatedList,
    });
    // Onay metni "forma sayısı güncellenir" diyor ama DB sayaçları hiç
    // güncellenmiyordu (sürüklenme kaynağı #2) — artık eşitleniyor.
    await dbSayilariEsitle("forma", activeJerseySet.id, updatedList);
    await onLogActivity?.(
      "Forma Birimi Silme",
      `${activeJerseySet.set_name} #${unit.number} (${unit.size}) panelden silindi; kalan forma sayısı: ${updatedList.length}.`
    );
    notify(
      true,
      `#${unit.number} numaralı forma silindi — kalan forma sayısı ${updatedList.length}.`
    );
  }

  async function handleUpdateStockUnit(
    unitId: string,
    patch: Partial<UnitDetail>
  ) {
    if (!activeOtherItem) return;
    const prevUnit = currentStockUnits.find((u) => u.id === unitId);
    if (!prevUnit) return;

    const updatedUnit: UnitDetail = { ...prevUnit, ...patch };
    const updatedList = currentStockUnits.map((u) =>
      u.id === unitId ? updatedUnit : u
    );
    saveStockUnitsMap({
      ...stockUnitsMap,
      [activeOtherItem.id]: updatedList,
    });

    if (prevUnit.status !== "Kayıp" && updatedUnit.status === "Kayıp") {
      await applyLostDeductionForStock(activeOtherItem, updatedUnit);
      await dbSayilariEsitle("ekipman", activeOtherItem.id, updatedList);
      await fetchInventoryData();
    } else if (prevUnit.status === "Kayıp" && updatedUnit.status === "Müsait") {
      // İade/kayıp sonrası stoğa dönüşte sayaç geri yazılmıyordu.
      await dbSayilariEsitle("ekipman", activeOtherItem.id, updatedList);
      const s = birimSayilari(updatedList);
      await onLogActivity?.(
        "Malzeme Stoğa Dönüş",
        `${activeOtherItem.product_name} #${updatedUnit.number} kayıptan müsaite alındı (Stok ${s.musait}/${s.toplam}).`
      );
      notify(
        true,
        `#${updatedUnit.number} stoğa döndü — stok ${s.musait}/${s.toplam}.`
      );
      await fetchInventoryData();
    }
  }

  function handleAddCustomJerseyUnit() {
    if (!activeJerseySet) return;
    const num = parseInt(customJerseyNumber, 10);
    if (Number.isNaN(num) || num < 1 || num > 999) {
      notify(false, "Lütfen 1 ile 999 arasında geçerli bir forma numarası girin.");
      return;
    }

    const baseList = [...currentJerseyUnits];
    if (baseList.some((u) => u.number === num)) {
      notify(false, `#${num} numarası zaten listede mevcut.`);
      return;
    }

    baseList.push({
      id: `${activeJerseySet.id}-u-${num}-${Date.now()}`,
      parent_id: activeJerseySet.id,
      number: num,
      size: customJerseySize,
      status: "Müsait",
      is_goalkeeper: isDefaultGoalkeeperNumber(num),
    });

    saveJerseyUnitsMap({ ...jerseyUnitsMap, [activeJerseySet.id]: baseList });
    // Birim eklemek DB sayaçlarını hiç güncellemiyordu (sürüklenme kaynağı #1).
    void dbSayilariEsitle("forma", activeJerseySet.id, baseList);
    setCustomJerseyNumber("");
    notify(true, `#${num} numaralı forma (${customJerseySize}) eklendi.`);
  }

  function handleAddCustomStockUnit() {
    if (!activeOtherItem) return;
    const num = parseInt(customStockNumber, 10);
    if (Number.isNaN(num) || num < 1 || num > 999) {
      notify(
        false,
        "Lütfen 1 ile 999 arasında geçerli bir malzeme numarası girin."
      );
      return;
    }

    const baseList =
      stockUnitsMap[activeOtherItem.id] &&
      stockUnitsMap[activeOtherItem.id].length > 0
        ? [...stockUnitsMap[activeOtherItem.id]]
        : buildDefaultUnits(
            activeOtherItem.id,
            activeOtherItem.total_count,
            activeOtherItem.available_count,
            activeOtherItem.size_label || "M",
            activeOtherItem.item_number
          );

    if (baseList.some((u) => u.number === num)) {
      notify(false, `#${num} numarası zaten listede mevcut.`);
      return;
    }

    baseList.push({
      id: `${activeOtherItem.id}-u-${num}-${Date.now()}`,
      parent_id: activeOtherItem.id,
      number: num,
      size: customStockSize,
      status: "Müsait",
    });

    saveStockUnitsMap({ ...stockUnitsMap, [activeOtherItem.id]: baseList });
    void dbSayilariEsitle("ekipman", activeOtherItem.id, baseList);
    setCustomStockNumber("");
    notify(true, `#${num} numaralı malzeme (${customStockSize}) eklendi.`);
  }

  async function handleDeleteJerseySet(item: JerseySetRow) {
    if (
      !(await onay(
        `"${item.set_name}" forma takımını silmek istediğinizden emin misiniz?`,
        { baslik: "Forma Takımını Sil", olumluMetin: "Evet, Sil" }
      ))
    )
      return;

    setDeletingSetId(item.id);
    // K1: yazma sunucu üzerinden.
    const silme = await adminYaz({
      table: "jersey_sets",
      islem: "delete",
      filtre: { id: item.id },
    });
    setDeletingSetId(null);

    if (!silme.ok) {
      notify(false, "Forma takımı silinemedi: " + (silme.error || "bilinmeyen hata"));
      return;
    }

    const nextSets = jerseySets.filter((x) => x.id !== item.id);
    setJerseySets(nextSets);
    if (selectedJerseySetId === item.id) {
      setSelectedJerseySetId(nextSets[0]?.id || "");
    }

    const nextUnitsMap = { ...jerseyUnitsMap };
    delete nextUnitsMap[item.id];
    saveJerseyUnitsMap(nextUnitsMap);

    await onLogActivity?.(
      "Forma Takımı Silme",
      `"${item.set_name}" forma takımı silindi.`
    );
    notify(true, `"${item.set_name}" forma takımı silindi.`);
  }

  async function handleDeleteStockItem(item: StockItemRow) {
    if (
      !(await onay(
        `"${item.product_name}" malzeme takımını silmek istediğinizden emin misiniz?`,
        { baslik: "Malzemeyi Sil", olumluMetin: "Evet, Sil" }
      ))
    )
      return;

    setDeletingStockId(item.id);
    // K1: yazma sunucu üzerinden.
    const silme = await adminYaz({
      table: "equipment_stock",
      islem: "delete",
      filtre: { id: item.id },
    });
    setDeletingStockId(null);

    if (!silme.ok) {
      notify(false, "Malzeme takımı silinemedi: " + (silme.error || "bilinmeyen hata"));
      return;
    }

    const nextStock = stockItems.filter((x) => x.id !== item.id);
    setStockItems(nextStock);
    if (selectedStockId === item.id) {
      setSelectedStockId(nextStock[0]?.id || "");
    }

    const nextStockMap = { ...stockUnitsMap };
    delete nextStockMap[item.id];
    saveStockUnitsMap(nextStockMap);

    await onLogActivity?.(
      "Malzeme Takımı Silme",
      `"${item.product_name}" malzeme takımı silindi.`
    );
    notify(true, `"${item.product_name}" malzeme takımı silindi.`);
  }

  async function insertJerseySetSafe(baseRow: {
    set_name: string;
    kit_type: string;
    size_label: string;
    total_count: number;
    available_count: number;
    photo_url: string;
  }): Promise<{ id: string | null; error: string | null }> {
    // K1: yazma sunucu üzerinden. Vekil insert'te satır DÖNDÜRMEZ; eski kod
    // `.select("*").single()` ile dönen id'yi birim haritası için kullanıyordu.
    // Yeni satır, yazmadan sonra tablo yeniden okunup EKRANDA BİLİNEN eski id
    // kümesiyle fark alınarak bulunur (set_name eşleşmesi öncelikli; tablo
    // küçük — panel zaten tamamını listeliyor).
    const oncekiIdler = new Set(jerseySets.map((j) => j.id));

    const ilk = await adminYaz({
      table: "jersey_sets",
      islem: "insert",
      veri: { ...baseRow },
    });
    // Eski semantik: ilk hata hangisiyse o döner; aday denemeleri yalnız
    // kit_type kontrol kısıtı (jersey_sets_kit_type_check → SQL 23514)
    // reddinde devreye girer ve hepsi patlarsa İLK hata raporlanır.
    let sonuc = ilk;

    if (!ilk.ok && (ilk.error || "").includes("23514")) {
      const candidates = [
        "home",
        "away",
        "third",
        "goalkeeper",
        "İç Saha",
        "Deplasman",
      ];
      for (const candidate of candidates) {
        const retry = await adminYaz({
          table: "jersey_sets",
          islem: "insert",
          veri: { ...baseRow, kit_type: candidate },
        });
        if (retry.ok) {
          sonuc = retry;
          break;
        }
      }
    }

    if (!sonuc.ok) {
      return { id: null, error: sonuc.error || "Forma takımı sunucuya yazılamadı." };
    }

    const { data: taze } = await supabase
      .from("jersey_sets")
      .select("id, set_name");
    const yeniSatirlar = (
      (taze as Array<{ id: string; set_name: string }> | null) || []
    ).filter((x) => !oncekiIdler.has(x.id));
    const yeniId =
      (yeniSatirlar.find((x) => x.set_name === baseRow.set_name) ||
        yeniSatirlar[0])?.id ?? null;

    return { id: yeniId, error: null };
  }

  const filteredLogs = useMemo(() => {
    if (historyFilterPlayerId === "all") return logs;
    return logs.filter((l) => l.player_id === historyFilterPlayerId);
  }, [logs, historyFilterPlayerId]);

  const toggleSelectLog = (id: string) => {
    setSelectedLogIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    const visibleIds = filteredLogs.map((l) => l.id);
    const allSelected =
      visibleIds.length > 0 &&
      visibleIds.every((id) => selectedLogIds.includes(id));
    if (allSelected) {
      setSelectedLogIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedLogIds((prev) =>
        Array.from(new Set([...prev, ...visibleIds]))
      );
    }
  };

  async function handleUploadCover(file: File, setter: (url: string) => void) {
    const ext = (file.name.split(".").pop() || "png").toLowerCase();
    const filePath = `inventory/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}.${ext}`;

    const { error } = await supabase.storage
      .from("club-media")
      .upload(filePath, file, { upsert: true });

    if (!error) {
      const { data } = supabase.storage
        .from("club-media")
        .getPublicUrl(filePath);
      if (data?.publicUrl) {
        setter(data.publicUrl);
        notify(true, "Kapak görseli yüklendi.");
        return;
      }
    }

    /* Yedek hat: tarayıcı-storage yazması RLS/kota nedeniyle reddedilirse
       sunucu ucu üzerinden dene (/api/admin/media — club-media'ya service
       rolüyle yazar, aynı public URL Sözleşmesi). Blob yalnız SON çaredir:
       DB'ye asla yazılmaz (gecerliKapakUrl), önizleme sekme-ömrüldür. */
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      /* Önek BİR KEZ burada sıyrılır: JSON gövdesi artık ham base64 taşır.
         /api/admin/media sunucu yanında "/^data:[^;]+;base64,/" önekinı
         hâlâ soyuyor — önekle gönderen eski istemciler (mobil) olduğu gibi
         çalışır, iki biçim de geçerli. Kalan ~%33 taban tabana base64'ün
         kendisidir (JSON taşımasının kaçınılmaz oranı); DB'ye photo_url
         olarak hiçbir zaman gömülmez, yalnız public URL yazılır. */
      const b64Govde = b64.replace(/^data:[^;]+;base64,/, "");
      // Web paneli personel API'lerini Supabase bearer ile çağırır (AttendanceReport
      // / DocumentsTab kalıbı); mobil x-staff-session gönderir. İkisini de kabul eder.
      const { data: oturum } = await supabase.auth.getSession();
      const token = oturum?.session?.access_token;
      const res = await fetch("/api/admin/media", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: "include",
        body: JSON.stringify({
          base64Govde: b64Govde,
          uzanti: ext,
          klasor: "inventory",
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        url?: string;
      } | null;
      if (res.ok && json?.ok && json.url) {
        setter(json.url);
        notify(true, "Kapak görseli yüklendi.");
        return;
      }
    } catch {
      // sunucu ucu da ulaşılamadı — aşağıdaki son çare
    }

    setter(URL.createObjectURL(file));
    notify(
      false,
      "Görsel sunucuya yüklenemedi — önizleme yalnız bu sekmede geçerli, kayıt görselsiz olur."
    );
  }

  async function handleCreateJersey(e: React.FormEvent) {
    e.preventDefault();
    const qty = Math.max(1, parseInt(jerseyQty, 10) || 1);
    const title = jerseyName.trim() || `${kitType} Forma Seti (${qty} Adet)`;

    setCreatingJersey(true);
    const ekleme = await insertJerseySetSafe({
      set_name: title,
      kit_type: kitType,
      size_label: jerseyDefaultSize,
      total_count: qty,
      available_count: qty,
      // blob:/data: ve bucket yolu DB'ye olduğu gibi yazılmaz (kök neden:
      // oturum sonrası ölen blob URL'ler / 404 veren göreceli yollar).
      photo_url: gecerliKapakUrl(jerseyPhotoUrl),
    });
    setCreatingJersey(false);

    if (ekleme.error) {
      notify(false, "Forma eklenemedi: " + ekleme.error);
      return;
    }

    // K1: vekil insert satırı döndürmediği için id, yeniden okumayla
    // bulundu (bkz. insertJerseySetSafe); id çözülemezse eski "id yok"
    // dalındaki gibi birim haritası kurmadan devam edilir.
    const createdId = ekleme.id;
    if (createdId) {
      const autoUnits = buildDefaultUnits(
        createdId,
        qty,
        qty,
        jerseyDefaultSize
      );
      saveJerseyUnitsMap({ ...jerseyUnitsMap, [createdId]: autoUnits });
      setSelectedJerseySetId(createdId);
    }

    setJerseyName("");
    await onLogActivity?.(
      "Forma Ekleme",
      `${title} (${qty} adet, 1-${qty} numaralandırıldı; #1 ve #12 ön tanımlı kaleci)`
    );
    notify(
      true,
      `${qty} adet forma eklendi (#1 ve #12 ön tanımlı kaleci formasıdır).`
    );
    await fetchInventoryData();
  }

  async function handleCreateOtherItem(e: React.FormEvent) {
    e.preventDefault();
    const qty = Math.max(1, parseInt(otherQty, 10) || 1);
    const name = productName.trim() || category;
    const parsedNum = otherNumber.trim() ? parseInt(otherNumber, 10) : null;
    const effectiveSize =
      category === "Top" ? otherSize || "Standart" : otherSize;

    // K1: yazma sunucu üzerinden. Vekil insert satırı döndürmediği için yeni
    // satır, bilinen eski id kümesiyle fark alınarak yeniden okunur — forma
    // tarafındaki insertJerseySetSafe kalıbıyla aynı (product_name eşleşmesi
    // öncelikli).
    const oncekiIdler = new Set(stockItems.map((x) => x.id));
    setCreatingOther(true);
    const ekleme = await adminYaz({
      table: "equipment_stock",
      islem: "insert",
      veri: {
        product_name: name,
        category,
        size_label: effectiveSize,
        total_count: qty,
        available_count: qty,
        photo_url: gecerliKapakUrl(otherPhotoUrl),
      },
    });
    setCreatingOther(false);

    if (!ekleme.ok) {
      notify(false, "Malzeme eklenemedi: " + (ekleme.error || "bilinmeyen hata"));
      return;
    }

    const { data: taze } = await supabase
      .from("equipment_stock")
      .select("*")
      .order("product_name", { ascending: true });
    const yeniSatirlar = ((taze as StockItemRow[] | null) || []).filter(
      (x) => !oncekiIdler.has(x.id)
    );
    const createdRow =
      yeniSatirlar.find((x) => x.product_name === name) ||
      yeniSatirlar[0] ||
      null;
    if (createdRow?.id) {
      setSelectedStockId(createdRow.id);
      const autoStockUnits = buildDefaultUnits(
        createdRow.id,
        qty,
        qty,
        effectiveSize,
        parsedNum && !Number.isNaN(parsedNum) ? parsedNum : null
      );
      saveStockUnitsMap({ ...stockUnitsMap, [createdRow.id]: autoStockUnits });
      setStockItems((prev) =>
        prev.some((x) => x.id === createdRow.id)
          ? prev.map((x) => (x.id === createdRow.id ? createdRow : x))
          : [...prev, createdRow]
      );
    }

    setProductName("");
    setOtherNumber("");
    await onLogActivity?.(
      "Malzeme Ekleme",
      `${name} (${category}, ${qty} adet, Beden: ${effectiveSize}${
        parsedNum ? `, No: #${parsedNum}` : ""
      })`
    );
    notify(true, `${name} (${qty} adet) envantere ve birim paneline eklendi.`);
    await fetchInventoryData();
  }

  async function handleAssignOrReturn(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    if (!selectedPlayerId) {
      notify(false, "Lütfen bir sporcu seçin.");
      return;
    }

    const rawNum = jerseyNumber.trim()
      ? parseInt(jerseyNumber.trim(), 10)
      : null;

    if (rawNum !== null && (isNaN(rawNum) || rawNum < 1 || rawNum > 999)) {
      notify(false, "Numara 1 ile 999 arasında olmalıdır.");
      return;
    }

    const targetPlayer = playerMap.get(selectedPlayerId);

    if (panelTab === "forma") {
      const chosenSet = jerseySets.find((j) => j.id === selectedJerseySetId);
      if (!chosenSet) {
        notify(false, "Lütfen bir forma seti seçin.");
        return;
      }

      const setUnits =
        jerseyUnitsMap[chosenSet.id] && jerseyUnitsMap[chosenSet.id].length > 0
          ? [...jerseyUnitsMap[chosenSet.id]]
          : buildDefaultUnits(
              chosenSet.id,
              chosenSet.total_count,
              chosenSet.available_count,
              chosenSet.size_label || "M"
            );

      let effectiveNum = rawNum;
      if (effectiveNum === null) {
        const firstAvailable = setUnits.find((u) => u.status === "Müsait");
        if (!firstAvailable) {
          notify(false, "Bu forma setinde boştaki müsait numara kalmadı.");
          return;
        }
        effectiveNum = firstAvailable.number;
      }

      if (
        actionStatus === "teslim_edildi" &&
        !setUnits.some((u) => u.status === "Müsait")
      ) {
        // Stok kontrolü tek kaynaktan: birim listesi (DB sayacı bayat kalabiliyordu).
        notify(false, "Seçilen forma setinde müsait stok kalmadı.");
        return;
      }

      setSubmitting(true);
      const { error: logErr } = await insertEquipmentLogSafe({
        player_id: selectedPlayerId,
        item_type: "forma",
        item_name: chosenSet.set_name,
        jersey_number: effectiveNum,
        size_label: sizeLabel,
        condition_status: conditionStatus,
        status: actionStatus,
        notes: notes.trim() || null,
        created_at: new Date().toISOString(),
      });

      if (logErr) {
        setSubmitting(false);
        notify(false, "Kayıt oluşturulamadı: " + logErr);
        return;
      }

      // K1: yazma sunucu üzerinden (eski kod da sonucu yok sayıyordu).
      await adminYaz({
        table: "jersey_sets",
        islem: "update",
        veri: { size_label: sizeLabel },
        filtre: { id: chosenSet.id },
      });

      const matchedIdx = setUnits.findIndex((u) => u.number === effectiveNum);
      const unitStatus: UnitDetail["status"] =
        actionStatus === "teslim_edildi" ? "Teslim Edildi" : "Müsait";

      if (matchedIdx >= 0) {
        setUnits[matchedIdx] = {
          ...setUnits[matchedIdx],
          size: sizeLabel,
          status: unitStatus,
          is_goalkeeper:
            typeof setUnits[matchedIdx].is_goalkeeper === "boolean"
              ? setUnits[matchedIdx].is_goalkeeper
              : isDefaultGoalkeeperNumber(effectiveNum),
          assigned_to:
            actionStatus === "teslim_edildi"
              ? targetPlayer?.full_name
              : undefined,
        };
      } else {
        setUnits.push({
          id: `${chosenSet.id}-u-${effectiveNum}`,
          parent_id: chosenSet.id,
          number: effectiveNum,
          size: sizeLabel,
          status: unitStatus,
          is_goalkeeper: isDefaultGoalkeeperNumber(effectiveNum),
          assigned_to:
            actionStatus === "teslim_edildi"
              ? targetPlayer?.full_name
              : undefined,
        });
      }
      saveJerseyUnitsMap({ ...jerseyUnitsMap, [chosenSet.id]: setUnits });
      // Sayaçlar birim listesinden türetilir: teslim+iade+kayıp her zaman toplama eşit.
      await dbSayilariEsitle("forma", chosenSet.id, setUnits);

      setSubmitting(false);
      setJerseyNumber("");
      setNotes("");
      await onLogActivity?.(
        "Forma İşlemi",
        `${targetPlayer?.full_name || "Sporcu"} -> ${
          chosenSet.set_name
        } #${effectiveNum} (Beden: ${sizeLabel}, İşlem: ${actionStatus})`
      );
      notify(
        true,
        `${chosenSet.set_name} (#${effectiveNum}, Beden: ${sizeLabel}) için ${
          actionStatus === "teslim_edildi" ? "emanet teslim" : "iade"
        } kaydedildi.`
      );
      await fetchInventoryData();
      return;
    }

    const chosenStock = stockItems.find((s) => s.id === selectedStockId);
    if (!chosenStock) {
      notify(false, "Lütfen bir ekipman seçin.");
      return;
    }

    const stockUnits =
      stockUnitsMap[chosenStock.id] && stockUnitsMap[chosenStock.id].length > 0
        ? [...stockUnitsMap[chosenStock.id]]
        : buildDefaultUnits(
            chosenStock.id,
            chosenStock.total_count,
            chosenStock.available_count,
            chosenStock.size_label || "M",
            chosenStock.item_number
          );

    const effectiveStockNum =
      rawNum !== null
        ? rawNum
        : actionStatus === "iade_alindi"
          ? // Numara verilmeden iade: zimmetteki ilk birim geri alınır
            // (eskiden yalnız DB sayacı +1'leniyor, birim paneli yanlıştı).
            (stockUnits.find((u) => u.status === "Teslim Edildi")?.number ??
              stockUnits.find((u) => u.status === "Müsait")?.number ??
              null)
          : stockUnits.find((u) => u.status === "Müsait")?.number ?? null;

    if (
      actionStatus === "teslim_edildi" &&
      !stockUnits.some((u) => u.status === "Müsait")
    ) {
      notify(false, "Seçilen ekipmanda müsait stok kalmadı.");
      return;
    }

    setSubmitting(true);
    const { error: eqErr } = await insertEquipmentLogSafe({
      player_id: selectedPlayerId,
      item_type: "ekipman",
      item_name: chosenStock.product_name,
      jersey_number: effectiveStockNum,
      size_label: sizeLabel,
      condition_status: conditionStatus,
      status: actionStatus,
      notes: notes.trim() || null,
      created_at: new Date().toISOString(),
    });

    if (eqErr) {
      setSubmitting(false);
      notify(false, "Ekipman kaydı eklenemedi: " + eqErr);
      return;
    }

    // K1: yazma sunucu üzerinden (eski kod da sonucu yok sayıyordu).
    await adminYaz({
      table: "equipment_stock",
      islem: "update",
      veri: { size_label: sizeLabel },
      filtre: { id: chosenStock.id },
    });

    if (effectiveStockNum !== null) {
      const matchedIdx = stockUnits.findIndex(
        (u) => u.number === effectiveStockNum
      );
      const unitStatus: UnitDetail["status"] =
        actionStatus === "teslim_edildi" ? "Teslim Edildi" : "Müsait";
      if (matchedIdx >= 0) {
        stockUnits[matchedIdx] = {
          ...stockUnits[matchedIdx],
          size: sizeLabel,
          status: unitStatus,
          assigned_to:
            actionStatus === "teslim_edildi"
              ? targetPlayer?.full_name
              : undefined,
        };
      }
      saveStockUnitsMap({ ...stockUnitsMap, [chosenStock.id]: stockUnits });
    }
    await dbSayilariEsitle("ekipman", chosenStock.id, stockUnits);

    setSubmitting(false);
    setJerseyNumber("");
    setNotes("");
    await onLogActivity?.(
      "Malzeme İşlemi",
      `${targetPlayer?.full_name || "Sporcu"} -> ${
        chosenStock.product_name
      } (Beden: ${sizeLabel}${
        effectiveStockNum !== null ? `, No: #${effectiveStockNum}` : ""
      }, İşlem: ${actionStatus})`
    );
    notify(
      true,
      `${chosenStock.product_name} (Beden: ${sizeLabel}${
        effectiveStockNum !== null ? `, No: #${effectiveStockNum}` : ""
      }) için ${
        actionStatus === "teslim_edildi" ? "emanet teslim" : "iade"
      } kaydedildi.`
    );
    await fetchInventoryData();
  }

  async function handleDeleteSingleLog(id: string) {
    setDeletingId(id);
    // K1: yazma sunucu üzerinden.
    const silme = await adminYaz({
      table: "equipment_logs",
      islem: "delete",
      filtre: { id },
    });
    setDeletingId(null);
    if (!silme.ok) {
      notify(false, "Kayıt silinemedi: " + (silme.error || "bilinmeyen hata"));
      return;
    }
    setLogs((prev) => prev.filter((item) => item.id !== id));
    setSelectedLogIds((prev) => prev.filter((item) => item !== id));
    await onLogActivity?.("Malzeme Geçmişi Silme", `Kayıt silindi (#${id})`);
    notify(true, "Malzeme geçmişi kaydı silindi.");
  }

  async function handleDeleteLogsBatch(ids: string[], label: string) {
    if (ids.length === 0) return;
    setClearingHistory(true);
    // K1: toplu silme vekilin "sil-toplu" dalıyla yapılır (equipment_logs
    // TOPLU_SILME_IZIN'de). Uç çağrı başına en fazla 500 id kabul eder
    // (MAKS_TOPLU_ID); liste parçalara bölünür — geçmiş zaten son 200 kayıtla
    // sınırlı olduğundan pratikte tek parça gider.
    const PARCA_BOYU = 500;
    let silmeHatasi: string | null = null;
    for (let i = 0; i < ids.length && !silmeHatasi; i += PARCA_BOYU) {
      const parca = ids.slice(i, i + PARCA_BOYU);
      const silme = await adminYaz({
        table: "equipment_logs",
        islem: "sil-toplu",
        filtre: { ids: parca },
      });
      if (!silme.ok) silmeHatasi = silme.error || "bilinmeyen hata";
    }
    setClearingHistory(false);
    if (silmeHatasi) {
      notify(false, "Geçmiş temizlenemedi: " + silmeHatasi);
      return;
    }
    setLogs((prev) => prev.filter((item) => !ids.includes(item.id)));
    setSelectedLogIds((prev) => prev.filter((item) => !ids.includes(item)));
    await onLogActivity?.(
      "Malzeme Geçmişi Temizleme",
      `${ids.length} kayıt silindi (${label})`
    );
    notify(true, `${ids.length} adet malzeme kaydı temizlendi (${label}).`);
  }

  /* Boş durum CTA'ları: aşağıdaki oluşturma formüne kaydır ve ilk alana
     odaklan (form artık ayrı sekmede değil, aynı sayfanın içinde). */
  function gitVeOdaklan(formId: string) {
    window.setTimeout(() => {
      const el = document.getElementById(formId);
      if (!el) return;
      const azaltilmis = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: azaltilmis ? "auto" : "smooth", block: "start" });
      const hedef = el.querySelector<HTMLElement>("input:not([type='hidden']), select");
      window.setTimeout(
        () => hedef?.focus({ preventScroll: true }),
        azaltilmis ? 0 : 350
      );
    }, 60);
  }

  // Segment deseni (DESIGN.md §4, Fikstur): aktif = kırmızı dolgu, pasif =
  // subtle zemin + tel çerçeve; ortak ritim px-3.5 py-1.5 rounded-xl.
  const sekmeSeridi = (
    <div className="k-artik p-3 sm:p-3.5 flex flex-wrap items-center gap-2">
      <button
        type="button"
        aria-pressed={panelTab === "forma"}
        onClick={() => setPanelTab("forma")}
        className={`flex-1 sm:flex-initial min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors duration-150 ${
          panelTab === "forma"
            ? "bg-[var(--brand-red)] text-white"
            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
        }`}
      >
        Formalar&nbsp;<span className="k-sayi">({jerseySets.length})</span>
      </button>
      <button
        type="button"
        aria-pressed={panelTab === "ekipman"}
        onClick={() => setPanelTab("ekipman")}
        className={`flex-1 sm:flex-initial min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors duration-150 ${
          panelTab === "ekipman"
            ? "bg-[var(--brand-red)] text-white"
            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
        }`}
      >
        Diğer Malzemeler&nbsp;<span className="k-sayi">({stockItems.length})</span>
      </button>
    </div>
  );

  if (!initialLoaded) {
    return (
      <div className="space-y-5 text-[var(--text-primary)] tabular-nums min-w-0">
        {sekmeSeridi}
        <div className="space-y-4" aria-busy="true" aria-live="polite">
          <p className="k-koz">Envanter yükleniyor…</p>
          <div className="k-artik p-4 sm:p-6 space-y-3">
            <div className="k-iskelet h-5 w-2/5" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="k-iskelet h-11" />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={`satir-${i}`}
                className="k-artik k-artik--yumusuk p-3 flex items-center gap-3"
              >
                <div className="k-iskelet w-12 h-12 shrink-0 !rounded-xl" />
                <div className="flex-1 space-y-2">
                  <div className="k-iskelet h-3.5 w-3/5" />
                  <div className="k-iskelet h-3 w-2/5" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-5 text-[var(--text-primary)] tabular-nums min-w-0">
        {sekmeSeridi}
        <div
          role="alert"
          className="k-artik p-4 sm:p-5 bg-[var(--status-danger-bg)] flex flex-wrap items-center justify-between gap-3"
        >
          <p className="text-xs font-bold text-[var(--status-danger-text)]">
            Envanter kayıtları yüklenemedi: {loadError}
          </p>
          <button
            type="button"
            onClick={() => void fetchInventoryData()}
            className="k-buton k-buton--hayalet min-h-[38px] !py-2 !px-4 !text-xs"
          >
            Tekrar Dene
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 text-[var(--text-primary)] tabular-nums min-w-0">
      {sekmeSeridi}

      <form
        onSubmit={handleAssignOrReturn}
        className="k-artik p-4 sm:p-6 space-y-4 min-w-0"
      >
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
          <div>
            <span className="k-koz !text-[11px]">ZİMMET PANELİ</span>
            <h3 className="text-base sm:text-lg font-black text-[var(--text-primary)] tracking-tight">
              Forma &amp; Ekipman Emanet / İade İşlemi
            </h3>
          </div>
          <label htmlFor="env-yas-grubu" className="sr-only">
            Yaş grubu filtresi
          </label>
          <select
            id="env-yas-grubu"
            value={ageFilter}
            onChange={(e) => setAgeFilter(e.target.value)}
            className="k-alan !w-auto min-h-[38px] !py-1.5 !px-3 text-xs"
          >
            <option value="Tümü">Tüm Yaş Grupları</option>
            {AGE_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1">
              Sporcu *
            </label>
            {/* ORTAK PlayerPicker (yaş grubu filtresi üstteki seçicide kaldı;
                STOK/katalog akışı aynen korunur) */}
            <PlayerPicker
              players={filteredPlayers}
              value={selectedPlayerId}
              onChange={setSelectedPlayerId}
              placeholder="Sporcu ismi ara..."
              className="w-full"
            />
          </div>

          {panelTab === "forma" ? (
            <div>
              <label
                htmlFor="env-forma-seti"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Forma Seti *
              </label>
              <select
                id="env-forma-seti"
                value={selectedJerseySetId}
                onChange={(e) => setSelectedJerseySetId(e.target.value)}
                className="k-alan k-sayi min-h-[42px] !text-xs sm:!text-sm"
              >
                {jerseySets.map((j) => {
                  const s = birimSayilari(jerseyBirimleri(j));
                  return (
                    <option key={j.id} value={j.id}>
                      {j.set_name} (Stok: {s.musait}/{s.toplam})
                    </option>
                  );
                })}
              </select>
            </div>
          ) : (
            <div>
              <label
                htmlFor="env-ekipman"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Ekipman *
              </label>
              <select
                id="env-ekipman"
                value={selectedStockId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedStockId(nextId);
                  const found = stockItems.find((s) => s.id === nextId);
                  if (found?.category === "Top") {
                    setSizeLabel("Standart");
                  }
                }}
                className="k-alan k-sayi min-h-[42px] !text-xs sm:!text-sm"
              >
                {stockItems.map((st) => {
                  const s = birimSayilari(stokBirimleri(st));
                  return (
                    <option key={st.id} value={st.id}>
                      {st.product_name} (Stok: {s.musait}/{s.toplam})
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="env-numara"
              className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
            >
              Numara (Boşsa İlk Müsait)
            </label>
            <input
              id="env-numara"
              type="number"
              min={1}
              max={999}
              value={jerseyNumber}
              onChange={(e) => setJerseyNumber(e.target.value)}
              placeholder="Boş bırakılırsa ilk müsait seçilir"
              className="k-alan k-sayi min-h-[42px] !text-xs sm:!text-sm font-black"
            />
          </div>

          <div>
            <label
              htmlFor="env-beden"
              className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
            >
              Beden *
            </label>
            <select
              id="env-beden"
              value={sizeLabel}
              onChange={(e) => setSizeLabel(e.target.value)}
              className="k-alan min-h-[42px] !text-xs sm:!text-sm"
            >
              {SIZE_OPTIONS.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="env-islem"
              className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
            >
              İşlem Türü
            </label>
            <select
              id="env-islem"
              value={actionStatus}
              onChange={(e) =>
                setActionStatus(
                  e.target.value as "teslim_edildi" | "iade_alindi"
                )
              }
              className="k-alan min-h-[42px] !text-xs sm:!text-sm"
            >
              <option value="teslim_edildi">Emanet / Teslim Et</option>
              <option value="iade_alindi">İade Alındı</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="env-durum"
              className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
            >
              Malzeme Durumu
            </label>
            <select
              id="env-durum"
              value={conditionStatus}
              onChange={(e) => setConditionStatus(e.target.value)}
              className="k-alan min-h-[42px] !text-xs sm:!text-sm"
            >
              {CONDITION_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="env-not"
              className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
            >
              Açıklama / Not
            </label>
            <input
              id="env-not"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="İsteğe bağlı not..."
              className="k-alan !font-semibold min-h-[42px] !text-xs sm:!text-sm"
            />
          </div>
        </div>

        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className="p-3 rounded-xl text-xs font-bold"
          >
            <span
              className={`inline-flex items-start gap-2 rounded-xl px-3 py-2 ${
                feedback.ok
                  ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
                  : "bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]"
              }`}
            >
              {feedback.text}
            </span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="k-buton k-buton--kirmizi w-full sm:w-auto min-h-[42px] !px-6"
        >
          {submitting ? "Kaydediliyor..." : "Emanet / İade İşlemini Kaydet"}
        </button>
      </form>

      {panelTab === "forma" ? (
        <div className="k-artik p-4 sm:p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="k-koz !text-[11px]">ENVENTER</span>
              <h3 className="text-base font-black tracking-tight">
                Forma Setleri &amp; Beden / Numara / Durum Paneli
              </h3>
            </div>
            <span className="k-etiket k-etiket--uyari">
              Ön Tanımlı Kaleci: #1 ve #12 (Değiştirilebilir)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-[var(--status-warning-bg)] border border-[var(--status-warning-text)]/60 inline-block" />
                Teslim Edildi
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-[var(--status-danger-bg)] border border-[var(--status-danger-text)]/60 inline-block" />
                Kayıp (-1 Stok)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded bg-[var(--status-success-bg)] border border-[var(--status-success-text)]/60 inline-block" />
                Müsait
              </span>
            </div>

          {jerseySets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-6 text-center space-y-3">
              <p className="text-xs font-bold text-[var(--text-secondary)]">
                Henüz forma takımı yok. Aşağıdaki "Yeni Forma Ekle" formundan ilk
                setini ekle — numaralar 1&apos;den otomatik dizilir.
              </p>
              <button
                type="button"
                onClick={() => gitVeOdaklan("yeni-forma-formu")}
                className="k-buton k-buton--lacivert min-h-[38px] !py-2 !px-4 !text-xs"
              >
                Forma Ekle
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {jerseySets.map((j) => {
                const secili = activeJerseySet?.id === j.id;
                // TEK SAYIM: zimmetli artık birim listesinden türetilir —
                // kayıplar zimmetli sayılmaz, panel ile kart aynı kaynaktan sayar.
                const s = birimSayilari(jerseyBirimleri(j));
                return (
                  <div
                    key={j.id}
                    className={`k-artik k-kart relative p-2.5 flex flex-col gap-2 min-w-0 ${
                      secili
                        ? "!border-[var(--brand-navy)] bg-[var(--brand-navy-soft)]"
                        : ""
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={secili}
                      aria-label={`${j.set_name} forma setini aç`}
                      onClick={() => setSelectedJerseySetId(j.id)}
                      className="block text-left cursor-pointer min-w-0"
                    >
                      <span className="relative block">
                        <KapakGorsel
                          src={j.photo_url}
                          alt={j.set_name}
                          className="w-full h-28 sm:h-32 object-contain rounded-xl bg-white border border-[var(--border-subtle)] p-1.5"
                        />
                        <span className="absolute top-1.5 right-1.5 k-etiket k-sayi bg-white/95 text-[var(--brand-navy)] border-[var(--border-subtle)]">
                          {s.musait}/{s.toplam}
                        </span>
                      </span>
                      <span className="mt-2 block text-xs font-black truncate">
                        {j.set_name}
                      </span>
                      <span className="block text-[11px] k-sayi text-[var(--text-secondary)] truncate">
                        {j.kit_type} • Beden: {j.size_label || "M"}
                      </span>
                    </button>
                    <div className="mt-auto flex items-center justify-between gap-2 min-w-0">
                      <span className="flex items-center gap-1 min-w-0">
                        {s.teslim > 0 ? (
                          <span className="k-etiket k-etiket--uyari k-sayi truncate">
                            {s.teslim} zimmetli
                          </span>
                        ) : (
                          <span className="k-etiket k-etiket--basari">Müsait</span>
                        )}
                        {s.kayip > 0 ? (
                          <span
                            className="k-etiket k-etiket--tehlike k-sayi shrink-0"
                            title={`${s.kayip} birim kayıp/hasarlı — stoktan düşüktür, zimmetli değildir`}
                          >
                            {s.kayip} kayıp
                          </span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        aria-label={`${j.set_name} forma takımını sil`}
                        disabled={deletingSetId === j.id}
                        onClick={() => void handleDeleteJerseySet(j)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-[11px] font-extrabold cursor-pointer shrink-0 disabled:opacity-50 transition-colors duration-150 hover:border hover:border-[var(--status-danger-text)]/40"
                      >
                        {deletingSetId === j.id ? "..." : "Sil"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {activeJerseySet && (
            <div className="rounded-2xl bg-[var(--bg-subtle)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black">
                  {activeJerseySet.set_name}{" "}
                  <span className="k-sayi text-[var(--text-secondary)]">
                    ({currentJerseyUnits.length} adet)
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={customJerseyNumber}
                    onChange={(e) => setCustomJerseyNumber(e.target.value)}
                    placeholder="No"
                    aria-label="Eklenecek forma numarası"
                    className="k-alan k-sayi !bg-[var(--bg-surface)] w-20 !px-2 !py-1 !text-xs min-h-[36px]"
                  />
                  <select
                    value={customJerseySize}
                    onChange={(e) => setCustomJerseySize(e.target.value)}
                    aria-label="Eklenecek forma bedeni"
                    className="k-alan !bg-[var(--bg-surface)] !px-2 !py-1 !text-xs min-h-[36px] !w-auto"
                  >
                    {SIZE_OPTIONS.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddCustomJerseyUnit}
                    className="k-buton k-buton--lacivert min-h-[36px] !py-1 !px-2.5 !text-xs"
                  >
                    + Numara
                  </button>
                </div>
              </div>

              {currentJerseyUnits.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-4 text-center text-[11px] font-bold text-[var(--text-secondary)]">
                  Bu sette tanımlı birim yok — yukarıdan numara ekleyerek
                  başlayabilirsin.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 pr-1">
                  {currentJerseyUnits.map((unit: UnitDetail) => {
                    const sahip = kartSahibi(
                      activeJerseySet?.set_name || "",
                      unit
                    );
                    return (
                    <div
                      key={unit.id}
                      className={`rounded-2xl border p-3 space-y-2 text-xs transition-colors duration-150 ${getUnitCardStyle(
                        unit.status
                      )}`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1 flex-wrap min-w-0">
                          <span
                            className={`k-sayi ${getUnitBadgeStyle(
                              unit.status
                            )}`}
                          >
                            #{unit.number} • {unit.status}
                          </span>
                          {unit.is_goalkeeper && (
                            <span className="k-etiket k-etiket--bilgi !py-0 !text-[11px]">
                              Kaleci
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          key={`${unit.id}-${unit.number}`}
                          defaultValue={unit.number}
                          onBlur={(e) => {
                            const nextNum = parseInt(e.target.value, 10);
                            if (
                              !Number.isNaN(nextNum) &&
                              nextNum > 0 &&
                              nextNum !== unit.number
                            ) {
                              void handleUpdateJerseyUnit(unit.id, {
                                number: nextNum,
                              });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.currentTarget.blur();
                            }
                          }}
                          aria-label={`Forma numarası ${unit.number}`}
                          className="k-alan k-sayi !bg-[var(--bg-surface)] w-16 !px-1.5 !py-0.5 !text-[11px] text-center font-black min-h-[34px]"
                        />
                      </div>

                      {sahip ? (
                        <div
                          className="text-[11px] font-bold text-[var(--status-warning-text)] truncate"
                          title={`Kimde: ${sahip}`}
                        >
                          Kimde: {sahip}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={unit.size}
                          aria-label={`Forma bedeni ${unit.number}`}
                          onChange={(e) =>
                            void handleUpdateJerseyUnit(unit.id, {
                              size: e.target.value,
                            })
                          }
                          className="k-alan !bg-[var(--bg-surface)] !px-2 !py-1 !text-[11px] min-h-[36px]"
                        >
                          {SIZE_OPTIONS.map((sz) => (
                            <option key={sz} value={sz}>
                              {sz}
                            </option>
                          ))}
                        </select>

                        <select
                          value={unit.status}
                          aria-label={`Forma durumu ${unit.number}`}
                          onChange={(e) =>
                            void handleUpdateJerseyUnit(unit.id, {
                              status: e.target.value as UnitDetail["status"],
                            })
                          }
                          className="k-alan !bg-[var(--bg-surface)] !px-2 !py-1 !text-[11px] min-h-[36px]"
                        >
                          {UNIT_SELECTABLE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                          {unit.status === "Teslim Edildi" && (
                            <option value="Teslim Edildi" disabled>
                              Teslim Edildi (zimmetle gelir)
                            </option>
                          )}
                        </select>
                      </div>

                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          aria-pressed={Boolean(unit.is_goalkeeper)}
                          title={
                            unit.is_goalkeeper
                              ? "Kaleci forması özelliğini kaldır"
                              : "Kaleci forması olarak işaretle"
                          }
                          onClick={() => void handleToggleGoalkeeperForUnit(unit)}
                          className={`flex-1 inline-flex items-center justify-center gap-1 min-h-[30px] py-1 px-2 rounded-lg border text-[11px] font-extrabold cursor-pointer transition-colors duration-150 ${
                            unit.is_goalkeeper
                              ? "bg-[var(--status-info-bg)] border-[var(--status-info-text)]/45 text-[var(--status-info-text)]"
                              : "bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--brand-navy)]"
                          }`}
                        >
                          <span className="inline-flex gap-1 items-center">
                            Kaleci {unit.is_goalkeeper ? <IkonOnay /> : null}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Forma birimi #${unit.number} sil`}
                          title="Bu formayı panelden sil"
                          onClick={() => void handleDeleteJerseyUnit(unit)}
                          className="inline-flex items-center gap-1 min-h-[30px] py-1 px-2.5 rounded-lg bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-[11px] font-extrabold cursor-pointer transition-colors duration-150 hover:border hover:border-[var(--status-danger-text)]/40"
                        >
                          Sil <IkonKapat />
                        </button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="k-artik p-4 sm:p-5 space-y-4 min-w-0">
          <div>
            <span className="k-koz !text-[11px]">ENVENTER</span>
            <h3 className="text-base font-black tracking-tight">
              Diğer Malzemeler &amp; Beden / Numara / Durum Paneli
            </h3>
          </div>

          {stockItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-6 text-center space-y-3">
              <p className="text-xs font-bold text-[var(--text-secondary)]">
                Henüz malzeme kaydı yok. Eşofman, yağmurluk, top ya da çantayı
                aşağıdaki &quot;Yeni Malzeme Ekle&quot; formundan envantere ekle.
              </p>
              <button
                type="button"
                onClick={() => gitVeOdaklan("yeni-malzeme-formu")}
                className="k-buton k-buton--kirmizi min-h-[38px] !py-2 !px-4 !text-xs"
              >
                Malzeme Ekle
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {stockItems.map((s) => {
                const secili = activeOtherItem?.id === s.id;
                const say = birimSayilari(stokBirimleri(s));
                return (
                  <div
                    key={s.id}
                    className={`k-artik k-kart relative p-2.5 flex flex-col gap-2 min-w-0 ${
                      secili
                        ? "!border-[var(--brand-red)] bg-[var(--brand-red-soft)]"
                        : ""
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={secili}
                      aria-label={`${s.product_name} malzemesini aç`}
                      onClick={() => {
                        setSelectedStockId(s.id);
                        if (s.category === "Top") {
                          setSizeLabel("Standart");
                        }
                      }}
                      className="block text-left cursor-pointer min-w-0"
                    >
                      <span className="relative block">
                        <KapakGorsel
                          src={s.photo_url}
                          alt={s.product_name}
                          className="w-full h-28 sm:h-32 object-contain rounded-xl bg-white border border-[var(--border-subtle)] p-1.5"
                        />
                        <span className="absolute top-1.5 right-1.5 k-etiket k-sayi bg-white/95 text-[var(--brand-red)] border-[var(--border-subtle)]">
                          {say.musait}/{say.toplam}
                        </span>
                      </span>
                      <span className="mt-2 block text-xs font-black truncate">
                        {s.product_name}
                      </span>
                      <span className="block text-[11px] k-sayi text-[var(--text-secondary)] truncate">
                        {s.category} • Beden: {s.size_label || "M"}
                      </span>
                    </button>
                    <div className="mt-auto flex items-center justify-between gap-2 min-w-0">
                      <span className="flex items-center gap-1 min-w-0">
                        {say.teslim > 0 ? (
                          <span className="k-etiket k-etiket--uyari k-sayi truncate">
                            {say.teslim} zimmetli
                          </span>
                        ) : (
                          <span className="k-etiket k-etiket--basari">Müsait</span>
                        )}
                        {say.kayip > 0 ? (
                          <span
                            className="k-etiket k-etiket--tehlike k-sayi shrink-0"
                            title={`${say.kayip} birim kayıp/hasarlı — stoktan düşüktür, zimmetli değildir`}
                          >
                            {say.kayip} kayıp
                          </span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        aria-label={`${s.product_name} malzemesini sil`}
                        disabled={deletingStockId === s.id}
                        onClick={() => void handleDeleteStockItem(s)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-[11px] font-extrabold cursor-pointer shrink-0 disabled:opacity-50 transition-colors duration-150 hover:border hover:border-[var(--status-danger-text)]/40"
                      >
                        {deletingStockId === s.id ? "..." : "Sil"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {activeOtherItem && (
            <div className="rounded-2xl bg-[var(--bg-subtle)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black">
                  {activeOtherItem.product_name}{" "}
                  <span className="k-sayi text-[var(--text-secondary)]">
                    ({currentStockUnits.length} adet)
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={customStockNumber}
                    onChange={(e) => setCustomStockNumber(e.target.value)}
                    placeholder="No"
                    aria-label="Eklenecek malzeme numarası"
                    className="k-alan k-sayi !bg-[var(--bg-surface)] w-20 !px-2 !py-1 !text-xs min-h-[36px]"
                  />
                  <select
                    value={customStockSize}
                    onChange={(e) => setCustomStockSize(e.target.value)}
                    aria-label="Eklenecek malzeme bedeni"
                    className="k-alan !bg-[var(--bg-surface)] !px-2 !py-1 !text-xs min-h-[36px] !w-auto"
                  >
                    {SIZE_OPTIONS.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddCustomStockUnit}
                    className="k-buton k-buton--kirmizi min-h-[36px] !py-1 !px-2.5 !text-xs"
                  >
                    + Numara
                  </button>
                </div>
              </div>

              {currentStockUnits.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-4 text-center text-[11px] font-bold text-[var(--text-secondary)]">
                  Bu malzemede tanımlı birim yok — yukarıdan numara ekleyerek
                  başlayabilirsin.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {currentStockUnits.map((unit) => {
                    const sahip = kartSahibi(
                      activeOtherItem?.product_name || "",
                      unit
                    );
                    return (
                    <div
                      key={unit.id}
                      className={`rounded-xl border p-2.5 space-y-1.5 text-xs transition-colors duration-150 ${getUnitCardStyle(
                        unit.status
                      )}`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`k-sayi ${getUnitBadgeStyle(
                            unit.status
                          )}`}
                        >
                          #{unit.number} • {unit.status}
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          key={`${unit.id}-${unit.number}`}
                          defaultValue={unit.number}
                          onBlur={(e) => {
                            const nextNum = parseInt(e.target.value, 10);
                            if (
                              !Number.isNaN(nextNum) &&
                              nextNum > 0 &&
                              nextNum !== unit.number
                            ) {
                              void handleUpdateStockUnit(unit.id, {
                                number: nextNum,
                              });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.currentTarget.blur();
                            }
                          }}
                          aria-label={`Malzeme numarası ${unit.number}`}
                          className="k-alan k-sayi !bg-[var(--bg-surface)] w-16 !px-1.5 !py-0.5 !text-[11px] text-center min-h-[34px]"
                        />
                      </div>

                      {sahip ? (
                        <div
                          className="text-[11px] font-bold text-[var(--status-warning-text)] truncate"
                          title={`Kimde: ${sahip}`}
                        >
                          Kimde: {sahip}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-2 gap-1">
                        <select
                          value={unit.size}
                          aria-label={`Malzeme bedeni ${unit.number}`}
                          onChange={(e) =>
                            void handleUpdateStockUnit(unit.id, {
                              size: e.target.value,
                            })
                          }
                          className="k-alan !bg-[var(--bg-surface)] !px-1.5 !py-1 !text-[11px] min-h-[36px]"
                        >
                          {SIZE_OPTIONS.map((sz) => (
                            <option key={sz} value={sz}>
                              {sz}
                            </option>
                          ))}
                        </select>

                        <select
                          value={unit.status}
                          aria-label={`Malzeme durumu ${unit.number}`}
                          onChange={(e) =>
                            void handleUpdateStockUnit(unit.id, {
                              status: e.target.value as UnitDetail["status"],
                            })
                          }
                          className="k-alan !bg-[var(--bg-surface)] !px-1.5 !py-1 !text-[11px] min-h-[36px]"
                        >
                          {UNIT_SELECTABLE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                          {unit.status === "Teslim Edildi" && (
                            <option value="Teslim Edildi" disabled>
                              Teslim Edildi (zimmetle gelir)
                            </option>
                          )}
                        </select>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {panelTab === "forma" ? (
        <form
          id="yeni-forma-formu"
          onSubmit={handleCreateJersey}
          className="k-artik p-4 sm:p-5 space-y-3.5 min-w-0 scroll-mt-24"
        >
          <h3 className="text-base font-black tracking-tight">
            Yeni Forma Ekle{" "}
            <span className="font-bold text-[var(--text-secondary)]">
              (Otomatik 1&apos;den Numaralandır • #1 ve #12 Ön Tanımlı Kaleci)
            </span>
          </h3>

          <div>
            <label
              htmlFor="forma-adi"
              className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
            >
              Forma Seti Adı
            </label>
            <input
              id="forma-adi"
              type="text"
              value={jerseyName}
              onChange={(e) => setJerseyName(e.target.value)}
              placeholder="Örn: U11 İç Saha Çubuklu"
              className="k-alan !font-bold min-h-[40px] !text-xs"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label
                htmlFor="forma-tur"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Tür
              </label>
              <select
                id="forma-tur"
                value={kitType}
                onChange={(e) => setKitType(e.target.value)}
                className="k-alan min-h-[40px] !text-xs"
              >
                <option value="İç Saha">İç Saha</option>
                <option value="Deplasman">Deplasman</option>
                <option value="Alternatif">Alternatif</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="forma-adet"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Adet *
              </label>
              <input
                id="forma-adet"
                type="number"
                min={1}
                max={200}
                required
                value={jerseyQty}
                onChange={(e) => setJerseyQty(e.target.value)}
                className="k-alan k-sayi min-h-[40px] !text-xs font-black"
              />
            </div>

            <div>
              <label
                htmlFor="forma-beden"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Beden
              </label>
              <select
                id="forma-beden"
                value={jerseyDefaultSize}
                onChange={(e) => setJerseyDefaultSize(e.target.value)}
                className="k-alan min-h-[40px] !text-xs"
              >
                {SIZE_OPTIONS.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-koz font-extrabold uppercase text-[var(--text-muted)]">
                Kapak Fotoğrafı
              </span>
              <label className="k-buton k-buton--lacivert min-h-[32px] !py-1 !px-2.5 !text-[11px] cursor-pointer">
                Görsel Yükle
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadCover(f, setJerseyPhotoUrl);
                  }}
                />
              </label>
            </div>
            <div className="flex items-center gap-2.5">
              <KapakGorsel
                src={jerseyPhotoUrl}
                alt="Forma kapak önizleme"
                raw
                className="w-11 h-11 rounded-xl object-contain bg-white p-1 border border-[var(--border-subtle)] shrink-0"
              />
              <input
                type="text"
                value={jerseyPhotoUrl}
                onChange={(e) => setJerseyPhotoUrl(e.target.value)}
                placeholder="/icon.png veya görsel URL"
                aria-label="Forma kapak görseli URL'si"
                className="k-alan !font-semibold min-h-[40px] !text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={creatingJersey}
            className="k-buton k-buton--lacivert w-full min-h-[42px]"
          >
            {creatingJersey
              ? "Ekleniyor..."
              : "Formayı Adetle Ekle (1'den Numaralandır)"}
          </button>
        </form>
      ) : (
        <form
          id="yeni-malzeme-formu"
          onSubmit={handleCreateOtherItem}
          className="k-artik p-4 sm:p-5 space-y-3.5 min-w-0 scroll-mt-24"
        >
          <h3 className="text-base font-black tracking-tight">Yeni Malzeme Ekle</h3>

          <div>
            <label
              htmlFor="malzeme-adi"
              className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
            >
              Malzeme Adı *
            </label>
            <input
              id="malzeme-adi"
              type="text"
              required
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder="Örn: Kulüp Yağmurluğu veya Eşofman Takımı"
              className="k-alan !font-bold min-h-[40px] !text-xs"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label
                htmlFor="malzeme-kategori"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Kategori
              </label>
              <select
                id="malzeme-kategori"
                value={category}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setCategory(nextCat);
                  if (nextCat === "Top") {
                    setOtherSize("Standart");
                  }
                }}
                className="k-alan min-h-[40px] !text-xs"
              >
                <option value="Eşofman Takımı">Eşofman Takımı</option>
                <option value="Yağmurluk">Yağmurluk</option>
                <option value="Antrenman Yeleği">Antrenman Yeleği</option>
                <option value="Top">Top</option>
                <option value="Çanta">Çanta</option>
                <option value="Diğer">Diğer</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="malzeme-adet"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Adet
              </label>
              <input
                id="malzeme-adet"
                type="number"
                min={1}
                max={500}
                value={otherQty}
                onChange={(e) => setOtherQty(e.target.value)}
                className="k-alan k-sayi min-h-[40px] !text-xs font-black"
              />
            </div>

            <div>
              <label
                htmlFor="malzeme-beden"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Beden
              </label>
              <select
                id="malzeme-beden"
                value={otherSize}
                onChange={(e) => setOtherSize(e.target.value)}
                className="k-alan min-h-[40px] !text-xs"
              >
                {SIZE_OPTIONS.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="malzeme-no"
                className="block text-koz font-extrabold uppercase text-[var(--text-muted)] mb-1"
              >
                Numara (Ops.)
              </label>
              <input
                id="malzeme-no"
                type="number"
                min={1}
                max={999}
                value={otherNumber}
                onChange={(e) => setOtherNumber(e.target.value)}
                placeholder="No"
                className="k-alan k-sayi min-h-[40px] !text-xs"
              />
            </div>
          </div>

          {/* Mobil katalog kartlarıyla uyum: ekipman için de kapak fotoğrafı */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-koz font-extrabold uppercase text-[var(--text-muted)]">
                Kapak Fotoğrafı
              </span>
              <label className="k-buton k-buton--kirmizi min-h-[32px] !py-1 !px-2.5 !text-[11px] cursor-pointer">
                Görsel Yükle
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadCover(f, setOtherPhotoUrl);
                  }}
                />
              </label>
            </div>
            <div className="flex items-center gap-2.5">
              <KapakGorsel
                src={otherPhotoUrl}
                alt="Malzeme kapak önizleme"
                raw
                className="w-11 h-11 rounded-xl object-contain bg-white p-1 border border-[var(--border-subtle)] shrink-0"
              />
              <input
                type="text"
                value={otherPhotoUrl}
                onChange={(e) => setOtherPhotoUrl(e.target.value)}
                placeholder="/icon.png veya görsel URL"
                aria-label="Malzeme kapak görseli URL'si"
                className="k-alan !font-semibold min-h-[40px] !text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={creatingOther}
            className="k-buton k-buton--kirmizi w-full min-h-[42px]"
          >
            {creatingOther ? "Ekleniyor..." : "Malzemeyi Envantere Ekle"}
          </button>
        </form>
      )}

      <section className="k-artik p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <span className="k-koz !text-[11px]">GEÇMİŞ</span>
            <h3 className="text-base font-black text-[var(--text-primary)] tracking-tight">
              Sporcu Malzeme Geçmişi{" "}
              <span className="k-sayi text-[var(--text-secondary)]">
                ({filteredLogs.length})
              </span>
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="gecmis-sporcu" className="sr-only">
              Geçmiş filtre: sporcu
            </label>
            <select
              id="gecmis-sporcu"
              value={historyFilterPlayerId}
              onChange={(e) => setHistoryFilterPlayerId(e.target.value)}
              className="k-alan !w-auto min-h-[38px] !py-1.5 !px-3 !text-xs"
            >
              <option value="all">Tüm Sporcular</option>
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name}
                </option>
              ))}
            </select>

            {filteredLogs.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="k-buton k-buton--hayalet min-h-[38px] !py-1.5 !px-3 !text-xs"
              >
                {filteredLogs.every((l) => selectedLogIds.includes(l.id))
                  ? "Seçimi Kaldır"
                  : "Tümünü Seç"}
              </button>
            )}

            {selectedLogIds.length > 0 && (
              <button
                type="button"
                disabled={clearingHistory}
                onClick={() =>
                  void handleDeleteLogsBatch(selectedLogIds, "Seçili Kayıtlar")
                }
                className="k-buton k-buton--lacivert min-h-[38px] !py-1.5 !px-3.5 !text-xs"
              >
                Seçilenleri Sil{" "}
                <span className="k-sayi">({selectedLogIds.length})</span>
              </button>
            )}

            <button
              type="button"
              disabled={clearingHistory || filteredLogs.length === 0}
              onClick={() =>
                void handleDeleteLogsBatch(
                  filteredLogs.map((l) => l.id),
                  historyFilterPlayerId === "all"
                    ? "Tüm Geçmiş"
                    : "Seçili Sporcu"
                )
              }
              className="k-buton k-buton--kirmizi min-h-[38px] !py-1.5 !px-3.5 !text-xs"
            >
              {clearingHistory ? "Temizleniyor..." : "Geçmişi Temizle"}
            </button>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-6 text-center space-y-3">
            <p className="text-xs font-bold text-[var(--text-secondary)]">
              {historyFilterPlayerId === "all"
                ? "Henüz zimmet kaydı yok — yukarıdaki zimmet panelinden ilk teslimi yap."
                : "Bu sporcu için henüz malzeme hareketi görünmüyor."}
            </p>
            {historyFilterPlayerId !== "all" && (
              <button
                type="button"
                onClick={() => setHistoryFilterPlayerId("all")}
                className="k-buton k-buton--hayalet min-h-[38px] !py-2 !px-4 !text-xs"
              >
                Filtreyi Temizle
              </button>
            )}
          </div>
        ) : (
          <div className="-mx-1">
            {filteredLogs.map((item) => {
              const pName =
                playerMap.get(item.player_id)?.full_name || "Sporcu";
              const isChecked = selectedLogIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  className="k-kilcik grid-cols-[auto_minmax(0,1fr)_auto] items-start text-xs sm:text-sm min-w-0"
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleSelectLog(item.id)}
                    aria-label={`${pName} — ${item.item_name} kaydını seç`}
                    className="mt-1.5 accent-[var(--brand-red)] cursor-pointer"
                  />
                  <div className="min-w-0">
                    <div className="font-extrabold text-[var(--text-primary)] truncate">
                      {pName} • {item.item_name}
                      {item.jersey_number ? (
                        <span className="k-sayi"> #{item.jersey_number}</span>
                      ) : null}
                      {item.size_label ? ` • Beden: ${item.size_label}` : ""}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] k-sayi text-[var(--text-secondary)]">
                      <span className={logEtiketSinifi(item.status)}>
                        {item.status}
                      </span>
                      <span>Durum: {item.condition_status || item.status}</span>
                      {item.notes ? <span className="truncate">Not: {item.notes}</span> : null}
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label="Kaydı sil"
                    disabled={deletingId === item.id}
                    onClick={() => void handleDeleteSingleLog(item.id)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer disabled:opacity-50 shrink-0 transition-colors duration-150 hover:border hover:border-[var(--status-danger-text)]/40"
                  >
                    {deletingId === item.id ? "Siliniyor..." : "Sil"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export default InventoryManager;