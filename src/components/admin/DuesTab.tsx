"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { AGE_GROUPS, Due, Player } from "@/types/club";
import { EASE, SPRING } from "@/lib/motion";
import { aidatDonemEtiketi, simdininDonemi } from "@/lib/aidat";
import { ayKayitAyindanSonraMi } from "@/lib/aidat-yukumlugu";
import { sendPushViaApi } from "@/lib/club-utils";
import { useOnay } from "@/components/ui/OnayDialog";
import { PlayerPicker } from "@/components/admin/PlayerPicker";

const supabase = createClient();

/**
 * K1 (SIRA 3, 20.12): tarayıcıdan doğrudan PostgREST yazmaları kapandı —
 * insert/update/delete artık /api/admin/record üzerinden (personel yetkisi
 * sunucuda doğrulanır; anon anahtar herkese açıktır). Okumalar bilinçli olarak
 * anon kaldı (RLS SELECT politikaları sürüyor). Desen AttendanceReport.tsx ile
 * birebir aynıdır; dues ve club_settings için ek dallar: "sil-toplu" (≤500 id)
 * ve club_settings'in anahtarlı güncellemesi (PK = key, uuid id yok).
 */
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
}): Promise<{ ok: boolean; error?: string; kod?: string }> {
  try {
    const res = await fetch("/api/admin/record", {
      method: "POST",
      headers: await personelBasliklari(),
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      kod?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).`,
        kod: data?.kod,
      };
    }
    return { ok: true, kod: data?.kod };
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin." };
  }
}

/** sil-toplu kapağı 500 id — uzun listeler parçalanarak gönderilir. */
async function adminSilToplu(
  table: string,
  ids: string[]
): Promise<{ ok: boolean; error?: string }> {
  for (let i = 0; i < ids.length; i += 500) {
    const parca = ids.slice(i, i + 500);
    const r = await adminYaz({ table, islem: "sil-toplu", filtre: { ids: parca } });
    if (!r.ok) return { ok: false, error: r.error };
  }
  return { ok: true };
}

interface DuesTabProps {
  adminName?: string;
  players: Player[];
  dues?: Due[];
  setDues?: React.Dispatch<React.SetStateAction<Due[]>>;
  monthlyFee?: string;
  setMonthlyFee?: React.Dispatch<React.SetStateAction<string>>;
  onAddPayment?: (payload: {
    player_id: string;
    amount: number;
    payment_date: string;
    note?: string;
  }) => Promise<void> | void;
  onSendReminder?: (
    targetGroup: string,
    message: string
  ) => Promise<void> | void;
  onFeedback?: (msg: string) => void;
  onLogActivity?: (action: string, details: string) => Promise<void> | void;
  onRefreshDues?: () => Promise<void> | void;
  /** URL'deki ?sporcu=<id> derin bağlantısı: ödeme hedefini ön-seçer. */
  initialPlayerId?: string;
}

type DueRecordExt = Due & {
  id?: string;
  player_id?: string;
  status?: string;
  payment_date?: string;
  due_month?: string;
  month?: string;
  created_at?: string | null;
};

function formatLocalYearMonth(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatLocalDate(d: Date = new Date()): string {
  return `${formatLocalYearMonth(d)}-${String(d.getDate()).padStart(2, "0")}`;
}

function addMonthsToYearMonth(ym: string, deltaMonths: number): string {
  const parts = ym.split("-");
  const yr = Number(parts[0]) || new Date().getFullYear();
  const mo = (Number(parts[1]) || 1) - 1 + deltaMonths;
  const dt = new Date(yr, mo, 1);
  return formatLocalYearMonth(dt);
}

function getRecordMonth(rec: DueRecordExt): string {
  if (rec.due_month && /^\d{4}-\d{2}/.test(rec.due_month)) {
    return rec.due_month.slice(0, 7);
  }
  if (rec.month && /^\d{4}-\d{2}/.test(rec.month)) {
    return rec.month.slice(0, 7);
  }
  if (rec.payment_date && /^\d{4}-\d{2}/.test(rec.payment_date)) {
    return rec.payment_date.slice(0, 7);
  }
  if (rec.created_at && /^\d{4}-\d{2}/.test(rec.created_at)) {
    return rec.created_at.slice(0, 7);
  }
  return formatLocalYearMonth();
}

function isPaidStatus(status?: string | null): boolean {
  const s = String(status || "").toLocaleLowerCase("tr-TR").trim();
  return s === "ödendi" || s === "paid" || s === "güncel";
}

export function DuesTab({
  adminName,
  players,
  dues = [],
  setDues,
  monthlyFee,
  setMonthlyFee,
  onAddPayment,
  onSendReminder,
  onFeedback,
  onLogActivity,
  onRefreshDues,
  initialPlayerId,
}: DuesTabProps) {
  const { onay } = useOnay();
  const azaltilmis = useReducedMotion();

  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    simdininDonemi()
  );
  const [sortOrder, setSortOrder] = useState<
    "unpaid_first" | "paid_first" | "name"
  >("unpaid_first");

  const [selectedPlayerId, setSelectedPlayerId] = useState<string>(
    players[0]?.id || ""
  );
  const [amount, setAmount] = useState<string>(monthlyFee || "500");
  const [paymentDate, setPaymentDate] = useState<string>(() =>
    formatLocalDate()
  );
  const [note, setNote] = useState<string>("");
  const [savingPayment, setSavingPayment] = useState<boolean>(false);
  const [deletingMonth, setDeletingMonth] = useState<boolean>(false);
  const [bulkMarking, setBulkMarking] = useState<boolean>(false);
  // 19.12: keep-alive'lı sekmede ?sporcu= değişince yeniden uygulanabilmesi
  // için "bir kez" bayrağı yerine son uygulanan ID tutulur (bkz. PlayersTab).
  const derinBaglantiUygulananId = useRef<string | null>(null);

  const [reminderGroup, setReminderGroup] = useState<string>("Tümü");
  const [reminderText, setReminderText] = useState<string>(
    "Değerli velimiz/sporcunun bilgisine; aylık aidat ödemelerinizi en kısa sürede güncelleyebilirsiniz."
  );
  const [sendingReminder, setSendingReminder] = useState<boolean>(false);

  // Aylık aidat tutarı ayarı (club_settings."monthly_fee"): köşedeki küçük
  // alandan değiştirilir; tutar değişince velilere duyuru seçeneği sorulur.
  const [feeInput, setFeeInput] = useState<string>(monthlyFee || "500");
  const [feeSaving, setFeeSaving] = useState<boolean>(false);
  // Tek kayıt iptali (yanlışlıkla eklenen ödeme) sırasında çift tıklama kilidi.
  const [cancelingDueId, setCancelingDueId] = useState<string | null>(null);

  useEffect(() => {
    if (monthlyFee && Number(monthlyFee) > 0) {
      setAmount(String(monthlyFee));
      setFeeInput(String(monthlyFee));
    }
  }, [monthlyFee]);

  useEffect(() => {
    if (!selectedPlayerId && players[0]?.id) {
      setSelectedPlayerId(players[0].id);
    }
  }, [players, selectedPlayerId]);

  // ?sporcu=<id> derin bağlantısı: ödeme hedefini ön-seçer (kadro yüklemesi
  // gecikebileceği için players geldikçe denenir). Aynı ID ikinci kez denenmez;
  // param BAŞKA bir sporcuya değişirse (sekme mounted haldeyken bile) yeniden
  // uygulanır — keep-alive ile gelen bilinçli davranış değişikliği, 19.12.
  useEffect(() => {
    if (!initialPlayerId) return;
    if (derinBaglantiUygulananId.current === initialPlayerId) return;
    if (players.some((p) => p.id === initialPlayerId)) {
      setSelectedPlayerId(initialPlayerId);
      derinBaglantiUygulananId.current = initialPlayerId;
    }
  }, [initialPlayerId, players]);

  const availableMonths = useMemo(() => {
    const nowYm = simdininDonemi();
    const set = new Set<string>();

    const startYm = `${
      Number(nowYm.slice(0, 4)) - (Number(nowYm.slice(5, 7)) === 12 ? 0 : 1)
    }-12`;
    const plus3Ym = addMonthsToYearMonth(nowYm, 3);

    let cursor = startYm;
    let guard = 0;
    while (cursor <= plus3Ym && guard < 36) {
      set.add(cursor);
      cursor = addMonthsToYearMonth(cursor, 1);
      guard += 1;
    }

    if (selectedMonth) set.add(selectedMonth);
    for (const d of dues) {
      set.add(getRecordMonth(d as DueRecordExt));
    }

    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [dues, selectedMonth]);

  const monthDues = useMemo(() => {
    return dues.filter(
      (d) => !selectedMonth || getRecordMonth(d as DueRecordExt) === selectedMonth
    );
  }, [dues, selectedMonth]);

  const paidPlayerIdsInMonth = useMemo(() => {
    const set = new Set<string>();
    for (const d of monthDues) {
      const rec = d as DueRecordExt;
      if (rec.player_id && isPaidStatus(rec.status)) {
        set.add(rec.player_id);
      }
    }
    return set;
  }, [monthDues]);

  const isPlayerPaidForSelectedMonth = useCallback(
    (p: Player) => {
      if (paidPlayerIdsInMonth.has(p.id)) return true;
      const pDue = p as Player & { due_status?: string | null };
      return (
        selectedMonth === formatLocalYearMonth() && isPaidStatus(pDue.due_status)
      );
    },
    [paidPlayerIdsInMonth, selectedMonth]
  );

  const groupedPlayers = useMemo(() => {
    const map = new Map<string, Player[]>();
    for (const g of AGE_GROUPS) map.set(g, []);
    for (const p of players) {
      const grp = p.age_group || "Diğer";
      const list = map.get(grp) || [];
      list.push(p);
      map.set(grp, list);
    }

    return Array.from(map.entries())
      .filter(([, list]) => list.length > 0)
      .map(([groupName, list]) => {
        const sorted = [...list].sort((a, b) => {
          const aPaid = isPlayerPaidForSelectedMonth(a) ? 1 : 0;
          const bPaid = isPlayerPaidForSelectedMonth(b) ? 1 : 0;
          if (sortOrder === "unpaid_first" && aPaid !== bPaid) {
            return aPaid - bPaid;
          }
          if (sortOrder === "paid_first" && aPaid !== bPaid) {
            return bPaid - aPaid;
          }
          return a.full_name.localeCompare(b.full_name, "tr-TR");
        });
        return [groupName, sorted] as const;
      });
  }, [players, isPlayerPaidForSelectedMonth, sortOrder]);

  const summaryStats = useMemo(() => {
    const totalCount = players.length;
    const paidCount = players.filter((p) =>
      isPlayerPaidForSelectedMonth(p)
    ).length;
    const pendingCount = Math.max(0, totalCount - paidCount);
    const monthCollected = monthDues.reduce(
      (sum, d) => sum + Number((d as DueRecordExt).amount || 0),
      0
    );
    return { totalCount, paidCount, pendingCount, monthCollected };
  }, [players, monthDues, isPlayerPaidForSelectedMonth]);

  const recordPaymentForPlayer = useCallback(
    async (
      pid: string,
      numAmount: number,
      effectiveDate: string,
      customNote?: string
    ) => {
      // true = ödeme kaydı oluştu (toplu işaretleme sayacı bunu kullanır).
      if (!pid || !numAmount || numAmount <= 0 || savingPayment) return false;
      const targetMonth = effectiveDate.slice(0, 7) || selectedMonth;
      const hedefEtiket = aidatDonemEtiketi(targetMonth);
      const ciftUyari = `Bu sporcunun ${hedefEtiket} döneminde zaten ödenmiş aidatı var.`;

      // ÇİFT ÖDEME KORUMASI (uygulama katmanı): aynı sporcu + aynı dönem için
      // ikinci "ödenmiş" kayıt açılmaz. İade/red/beklemede statülü satırlar
      // ödenmiş sayılmaz (bkz. isPaidStatus). Veritabanı güvenlik ağı:
      // dues_tek_aidat_odeyen partial unique indeksi (23505 → ciftUyari).
      const mevcutOdeme = (dues as DueRecordExt[]).find(
        (d) =>
          d.player_id === pid &&
          getRecordMonth(d) === targetMonth &&
          isPaidStatus(d.status)
      );
      if (mevcutOdeme) {
        onFeedback?.(ciftUyari);
        return false;
      }

      const cleanNote = (customNote || "").trim() || `${hedefEtiket} aidatı`;

      setSavingPayment(true);
      try {
        if (onAddPayment) {
          await onAddPayment({
            player_id: pid,
            amount: numAmount,
            payment_date: effectiveDate,
            note: cleanNote,
          });
        } else {
          // K1 → /api/admin/record: `created_by` KANIT kolonudur, uçtan
          // yazılamaz (hiçbir okuyucusu yok; kayıt izi activity_logs'ta zaten
          // tutuluyor). 23505 race yakalaması uçta: aynı dönem ikinci ödenmiş
          // aidat → HTTP 409 + kod "cift_aidat" (uyarı metni sunucuda üretilir).
          const kayit = await adminYaz({
            table: "dues",
            islem: "insert",
            veri: {
              player_id: pid,
              amount: numAmount,
              payment_date: effectiveDate,
              due_month: targetMonth,
              status: "Ödendi",
              note: cleanNote,
            },
          });

          if (!kayit.ok) {
            onFeedback?.(
              kayit.kod === "cift_aidat"
                ? ciftUyari
                : "Ödeme kaydedilemedi: " + (kayit.error || "bilinmeyen hata")
            );
            return false;
          }
          // K1: uç insert satırı DÖNDÜRMEZ → iş anahtarıyla yeniden oku:
          // sporcu + dönem + "Ödendi" kombinasyonu dues_tek_aidat_odeyen
          // partial unique indeksi sayesinde en fazla 1 satırdır.
          const { data: yeniSatir } = await supabase
            .from("dues")
            .select("*")
            .eq("player_id", pid)
            .eq("due_month", targetMonth)
            .eq("status", "Ödendi")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (yeniSatir && setDues) {
            setDues((prev) => [yeniSatir as Due, ...prev]);
          }
          await onLogActivity?.(
            "Aidat Ödemesi",
            `${hedefEtiket} dönemi için ${numAmount} TL ödeme kaydedildi (${effectiveDate}).`
          );
          onFeedback?.(`${hedefEtiket} dönemi aidat ödemesi kaydedildi.`);
        }

        setNote("");
        await onRefreshDues?.();
        return true;
      } finally {
        setSavingPayment(false);
      }
    },
    [
      onAddPayment,
      onFeedback,
      onLogActivity,
      onRefreshDues,
      savingPayment,
      selectedMonth,
      setDues,
      dues,
    ]
  );

  async function handleDeleteMonthRecords() {
    if (!selectedMonth || deletingMonth) return;
    const targetRecords = monthDues as DueRecordExt[];
    const seciliEtiket = aidatDonemEtiketi(selectedMonth);
    if (targetRecords.length === 0) {
      onFeedback?.(`${seciliEtiket} ayına ait silinecek aidat kaydı bulunamadı.`);
      return;
    }

    // Yıkıcı işlem: tahsilat geçmişi silinmeden önce onay sorulur (useOnay).
    const tamam = await onay(
      `${seciliEtiket} dönemine ait ${targetRecords.length} aidat kaydı kalıcı olarak silinecek. Ödeme geçmişi kaybolur. Onaylıyor musunuz?`,
      { baslik: "Dönem Kayıtlarını Sil", olumluMetin: "Evet, Tümünü Sil" }
    );
    if (!tamam) return;

    setDeletingMonth(true);
    try {
      const ids = targetRecords
        .map((r) => r.id)
        .filter((id): id is string => Boolean(id));

      if (ids.length > 0) {
        const silme = await adminSilToplu("dues", ids);
        if (!silme.ok) {
          onFeedback?.("Ay kayıtları silinemedi: " + (silme.error || "bilinmeyen hata"));
          return;
        }
      }

      if (setDues) {
        const idSet = new Set(ids);
        setDues((prev) =>
          prev.filter((d) => {
            const rec = d as DueRecordExt;
            if (rec.id && idSet.has(rec.id)) return false;
            return getRecordMonth(rec) !== selectedMonth;
          })
        );
      }

      await onLogActivity?.(
        "Ay Bazlı Aidat Silme",
        `${seciliEtiket} ayına ait ${targetRecords.length} aidat kaydı silindi.`
      );
      onFeedback?.(
        `${seciliEtiket} ayına ait ${targetRecords.length} aidat kaydı silindi.`
      );
      await onRefreshDues?.();
    } finally {
      setDeletingMonth(false);
    }
  }

  async function handlePaymentSubmit(e: React.FormEvent) {
    e.preventDefault();
    const pid = selectedPlayerId || players[0]?.id;
    const numAmount = Number(amount);
    if (!pid || !numAmount || numAmount <= 0) return;

    const effectiveDate =
      paymentDate ||
      (selectedMonth ? `${selectedMonth}-01` : formatLocalDate());

    // KRİTİK EYLEM ÖNCESİ ONAY: yanlış sporcu/dönem/tutar ile tek tıkla
    // ödeme kaydı açılmasın (panelin yıkıcı işlemlerdeki useOnay deseni).
    const hedef = players.find((p) => p.id === pid);
    const tamam = await onay(
      `${hedef?.full_name || "Seçili sporcu"} için ${aidatDonemEtiketi(
        effectiveDate.slice(0, 7) || selectedMonth
      )} dönemi ${numAmount.toLocaleString("tr-TR")} TL ödeme kaydedilecek. Bilgiler doğru mu?`,
      { baslik: "Ödeme Kaydını Onayla", olumluMetin: "Evet, Kaydet" }
    );
    if (!tamam) return;

    await recordPaymentForPlayer(pid, numAmount, effectiveDate, note);
  }

  /** Satır üstündeki hızlı "Ödendi Yap" — form gönderimiyle aynı onay kapısından geçer. */
  async function handleRowMarkPaid(p: Player) {
    if (bulkMarking || savingPayment) return;
    const tutar = defaultPayAmount;
    const tamam = await onay(
      `${p.full_name} sporcusunun ${seciliEtiket} aidatı ${tutar.toLocaleString(
        "tr-TR"
      )} TL olarak "Ödendi" işaretlenecek. Doğru mu?`,
      { baslik: "Ödendi İşaretle", olumluMetin: "Evet, İşaretle" }
    );
    if (!tamam) return;
    await recordPaymentForPlayer(
      p.id,
      tutar,
      paymentDate || `${selectedMonth}-01`
    );
  }

  /**
   * Yanlışlıkla eklenen ödemeyi iptal et: sporcunun seçili dönemdeki
   * ÖDENMİŞ dues satır(lar)ını siler. Mevcut silme şemasıyla aynı — panelde
   * doğrudan client DELETE (bkz. "Ay Kayıtlarını Sil") ve onLogActivity izi.
   */
  async function handleCancelPlayerDue(p: Player) {
    if (cancelingDueId) return;
    const kayitlar = (dues as DueRecordExt[]).filter(
      (d) =>
        d.player_id === p.id &&
        getRecordMonth(d) === selectedMonth &&
        isPaidStatus(d.status)
    );
    if (kayitlar.length === 0) {
      onFeedback?.(
        `${p.full_name} için ${seciliEtiket} döneminde silinecek aidat kaydı bulunamadı (sporcu "Güncel" görünüyor olabilir; ödeme kaydı yok).`
      );
      return;
    }
    const tamam = await onay(
      `${p.full_name} sporcusunun ${seciliEtiket} ödemesi (${kayitlar
        .reduce((t, k) => t + Number(k.amount || 0), 0)
        .toLocaleString("tr-TR")} TL) iptal edilip kaydı kalıcı olarak silinecek. Onaylıyor musunuz?`,
      { baslik: "Aidat Ödemesini İptal Et", olumluMetin: "Evet, İptal Et ve Sil" }
    );
    if (!tamam) return;

    const ids = kayitlar
      .map((k) => k.id)
      .filter((id): id is string => Boolean(id));
    if (ids.length === 0) {
      onFeedback?.("Silinecek kaydın kimliği çözülemedi — sayfayı yenileyip tekrar deneyin.");
      return;
    }

    setCancelingDueId(p.id);
    try {
      // K1 → /api/admin/record "sil-toplu" (dues izinli; id'ler yerelde
      // biliniyor, >500 olursa adminSilToplu parçalara böler).
      const silme = await adminSilToplu("dues", ids);
      if (!silme.ok) {
        onFeedback?.("Ödeme iptal edilemedi: " + (silme.error || "bilinmeyen hata"));
        return;
      }
      if (setDues) {
        const idSet = new Set(ids);
        setDues((prev) => prev.filter((d) => !idSet.has((d as DueRecordExt).id ?? "")));
      }
      await onLogActivity?.(
        "Aidat İptali",
        `${seciliEtiket} döneminde ${p.full_name} sporcusunun ${ids.length} aidat ödeme kaydı iptal edilip silindi.`
      );
      onFeedback?.(`${p.full_name} — ${seciliEtiket} ödemesi iptal edildi.`);
      await onRefreshDues?.();
    } finally {
      setCancelingDueId(null);
    }
  }

  /**
   * Aylık aidat tutarını club_settings."monthly_fee" anahtarına yazar —
   * admin panelinin tutarı okuduğu AYNI anahtar (admin/page.tsx). Yazım
   * /api/admin/record club_settings anahtarlı yolundan (sunucu upsert key).
   * Kaydedince velilere push duyurusu
   * seçenek olarak sorulur; WhatsApp için otomatik gönderim YAPILMAZ, hazır
   * metin wa.me ile açılır (TasksTab/TrainingsTab'daki mevcut wa.me deseni).
   */
  async function handleSaveFee() {
    const sayi = Number(feeInput);
    const yeni = Math.round(sayi);
    const eski = Math.round(Number(monthlyFee)) || 0;
    if (!Number.isFinite(sayi) || yeni <= 0 || yeni > 1_000_000) {
      onFeedback?.("Geçerli bir aidat tutarı girin (1 – 1.000.000 TL).");
      return;
    }
    if (yeni === eski) {
      onFeedback?.(`Aidat tutarı zaten ${yeni.toLocaleString("tr-TR")} TL.`);
      return;
    }
    const tamam = await onay(
      `Aylık aidat tutarı ${eski.toLocaleString("tr-TR")} TL → ${yeni.toLocaleString(
        "tr-TR"
      )} TL olarak değiştirilecek. Devam edilsin mi?`,
      { baslik: "Aidat Tutarını Değiştir", olumluMetin: "Evet, Değiştir" }
    );
    if (!tamam) return;

    setFeeSaving(true);
    try {
      // K1 → /api/admin/record club_settings ANAHTARLI yolu: tabloda uuid id
      // YOK (PK = key) → hedef filtre.key'den, değer veri.value'dan; sunucu
      // onConflict:"key" ile upsert eder (eski istemci upsert'iyle aynı sonuç).
      const kayit = await adminYaz({
        table: "club_settings",
        islem: "update",
        veri: { value: String(yeni) },
        filtre: { key: "monthly_fee" },
      });
      if (!kayit.ok) {
        onFeedback?.("Tutar kaydedilemedi: " + (kayit.error || "bilinmeyen hata"));
        return;
      }
      setMonthlyFee?.(String(yeni));
      await onLogActivity?.(
        "Aidat Tutarı Değişikliği",
        `Aylık aidat tutarı ${eski.toLocaleString("tr-TR")} TL → ${yeni.toLocaleString("tr-TR")} TL olarak değiştirildi.`
      );
      onFeedback?.(`Aidat tutarı ${yeni.toLocaleString("tr-TR")} TL olarak kaydedildi.`);

      // Tutar değişti → tüm velilere duyuru seçenekleri (push / WhatsApp hazırla).
      const duyur = await onay(
        `Yeni tutar (${yeni.toLocaleString("tr-TR")} TL) için tüm velilere/sporalara push bildirim gönderilsin mi? WhatsApp duyurusu için karttaki "WhatsApp Metni Hazırla" düğmesini kullanabilirsiniz.`,
        { baslik: "Velilere Duyuru", olumluMetin: "Evet, Push Gönder" }
      );
      if (duyur) {
        const sonuc = await sendPushViaApi(
          ["Tümü"],
          "📢 Aidat Tutarı Güncellendi",
          `Aylık aidat tutarımız ${yeni.toLocaleString("tr-TR")} TL olmuştur. Ödemelerinizi güncel tutar üzerinden yapabilirsiniz.`,
          { announce: false, senderName: adminName || "Yönetici" }
        );
        await onLogActivity?.(
          "Aidat Tutarı Duyurusu",
          `Yeni aidat tutarı (${yeni.toLocaleString("tr-TR")} TL) için tüm velilere push duyuru gönderildi.`
        );
        onFeedback?.(
          sonuc.error
            ? `Duyuru gönderilemedi: ${sonuc.error}`
            : `Yeni aidat tutarı (${yeni.toLocaleString("tr-TR")} TL) velilere bildirildi.`
        );
      }
    } finally {
      setFeeSaving(false);
    }
  }

  // WhatsApp duyurusu: panonun her yerinde kullanılan wa.me/?text= deseni —
  // WhatsApp'ı hazır metinle açar, kimseye otomatik mesaj gitmez.
  const feeGorunenTutar =
    Math.round(Number(monthlyFee)) || Math.round(Number(feeInput)) || 500;
  const waFeeHref = `https://wa.me/?text=${encodeURIComponent(
    `Çorum İkbal Spor — Aidat Bilgilendirmesi\nAylık aidat tutarı: ${feeGorunenTutar.toLocaleString("tr-TR")} TL. Ödemelerinizi bu tutar üzerinden yapabilirsiniz.`
  )}`;

  async function handleReminderSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reminderText.trim() || sendingReminder) return;

    // Tek kaynak odemeyenSporcular (kayıt ayı süzgeci dahil — 28.12: Aralık
    // kaydı Ekim/Kasım hatırlatması almaz). Eskiden burada bağımsız
    // sayılıyordu ve kayıt öncesi dönemler "ödenmemiş" sayılıyordu.
    const unpaidTargets = odemeyenSporcular.filter(
      (p) => reminderGroup === "Tümü" || p.age_group === reminderGroup
    );

    const seciliEtiket = aidatDonemEtiketi(selectedMonth);
    if (unpaidTargets.length === 0) {
      onFeedback?.(
        `${seciliEtiket} dönemi için seçili grupta ödenmemiş aidatı bulunan sporcu yok; ödeyenlere bildirim gönderilmedi.`
      );
      return;
    }

    setSendingReminder(true);
    try {
      const targetSummary = `${reminderGroup} (${seciliEtiket} - Ödemeyen ${unpaidTargets.length} Sporcu)`;
      if (onSendReminder) {
        await onSendReminder(targetSummary, reminderText.trim());
      } else {
        // Aidat hatırlatması DUYURU PANOSUNA düşmez; yalnız ödemeyen
        // sporcuların cihazına hedefli push gider (ödeyenler rahatsız edilmez).
        const sonuc = await sendPushViaApi(
          [reminderGroup],
          `Aidat Hatırlatması (${seciliEtiket})`,
          reminderText.trim(),
          {
            playerIds: unpaidTargets.map((p) => p.id),
            announce: false,
            senderName: adminName || "Yönetici",
          }
        );
        await onLogActivity?.(
          "Aidat Hatırlatması",
          `${targetSummary} için yalnızca ödemeyen ${unpaidTargets.length} sporcuya hatırlatma gönderildi (ödeyenlere gönderilmedi).`
        );
        onFeedback?.(
          sonuc.error
            ? `Hatırlatma gönderilemedi: ${sonuc.error}`
            : `${seciliEtiket} dönemi için yalnızca ödemeyen ${unpaidTargets.length} sporcuya hatırlatma gönderildi.`
        );
      }
    } finally {
      setSendingReminder(false);
    }
  }

  const seciliEtiket = aidatDonemEtiketi(selectedMonth);

  const statCards = [
    {
      label: `${seciliEtiket} Güncel / Ödeyen`,
      value: `${summaryStats.paidCount} Sporcu`,
      tone: "border-[var(--status-success-text)]/35 bg-[var(--status-success-bg)] text-[var(--status-success-text)]",
    },
    {
      label: `${seciliEtiket} Bekleyen Aidat`,
      value: `${summaryStats.pendingCount} Sporcu`,
      tone: "border-[var(--status-warning-text)]/35 bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]",
    },
    {
      label: `${seciliEtiket} Tahsilat`,
      value: `${summaryStats.monthCollected.toLocaleString("tr-TR")} TL`,
      tone: "border-[var(--brand-navy)]/30 bg-[var(--brand-navy-soft)] text-[var(--brand-ink)]",
    },
  ];

  const defaultPayAmount = Math.max(1, Number(amount || monthlyFee || 500) || 500);

  /**
   * Kadro/grup bazlı TOPLU "Ödendi" işaretleme: her sporcu için mevcut
   * recordPaymentForPlayer döngüyle çağrılır — çift-ödeme kilidi (:235-250)
   * ve sunucudaki dues_tek_aidat_odeyen indeksi aynen korunur.
   */
  async function handleBulkMarkGroupPaid(
    groupName: string,
    groupList: Player[]
  ) {
    if (bulkMarking || savingPayment) return;
    const hedefler = groupList.filter((p) => !isPlayerPaidForSelectedMonth(p));
    const etiket = aidatDonemEtiketi(selectedMonth);
    if (hedefler.length === 0) {
      onFeedback?.(`${groupName} grubunda ${etiket} dönemi için bekleyen aidat yok.`);
      return;
    }

    const tamam = await onay(
      `${groupName} grubundaki ${hedefler.length} sporcunun ${etiket} aidatı varsayılan tutar (${defaultPayAmount} TL) üzerinden "Ödendi" olarak işaretlenecek. Ödemesi zaten olanlar atlanır. Devam edilsin mi?`,
      {
        baslik: "Toplu Ödeme İşaretleme",
        olumluMetin: `Evet, ${hedefler.length} kişiyi işaretle`,
      }
    );
    if (!tamam) return;

    setBulkMarking(true);
    let kaydedilen = 0;
    try {
      for (const p of hedefler) {
        // Sıra beklenir: tek tek kayıt, onay + tekilleştirme güvenliği için.
        // eslint-disable-next-line no-await-in-loop
        const ok = await recordPaymentForPlayer(
          p.id,
          defaultPayAmount,
          paymentDate || `${selectedMonth}-01`
        );
        if (ok) kaydedilen += 1;
      }
    } finally {
      setBulkMarking(false);
    }
    onFeedback?.(
      kaydedilen === hedefler.length
        ? `${groupName}: ${kaydedilen} sporcunun ${etiket} aidatı ödendi olarak işaretlendi.`
        : `${groupName}: ${kaydedilen}/${hedefler.length} kayıt oluştu (ödenmişleri atlandı).`
    );
  }

  /**
   * Seçili dönemin "ödeme bekleyen" TEK KAYNAĞI: hatırlatma hedefleri,
   * ödemeyenler CSV'si ve WhatsApp metni buradan beslenir.
   * 28.12 DÜZELTME (ürün kuralı: "aidatlar kayıt olduğu ay itibarıyla
   * ödenmeli"): kayıt ayından önceki dönemler yükümlülük DEĞİL — Aralık'ta
   * kaydedilen sporcu Ekim/Kasım listesine (ve hatırlatma push'una) artık
   * girmez. Ödenmiş SAYIMI (isPlayerPaidForSelectedMonth) değişmedi.
   */
  const odemeyenSporcular = useMemo(
    () =>
      players.filter(
        (p) =>
          ayKayitAyindanSonraMi(p.created_at, selectedMonth) &&
          !isPlayerPaidForSelectedMonth(p)
      ),
    [players, isPlayerPaidForSelectedMonth, selectedMonth]
  );

  function csvAlan(v: unknown): string {
    return `"${String(v ?? "").replace(/"/g, '""')}"`;
  }

  /** Ödemeyenler listesi → CSV indirme (BOM: Excel Türkçe karakter düzgün açsın). */
  function handleExportUnpaidCsv() {
    if (odemeyenSporcular.length === 0) {
      onFeedback?.(`${seciliEtiket} döneminde ödemesi bekleyen sporcu yok.`);
      return;
    }
    const satirlar = [
      ["Ad Soyad", "Yaş Grubu", "Sporcu Kodu", "Veli Telefonu", "Dönem"]
        .map(csvAlan)
        .join(";"),
      ...odemeyenSporcular.map((p) =>
        [
          p.full_name,
          p.age_group || "",
          p.player_code || "",
          p.parent_phone || "",
          seciliEtiket,
        ]
          .map(csvAlan)
          .join(";")
      ),
    ];
    // U+FEFF BOM: Excel Türkçe karakterleri doğru açsın.
    const bom = String.fromCharCode(0xfeff);
    const blob = new Blob([bom + satirlar.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ikbal-aidat-odemeyenler-${selectedMonth}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onFeedback?.(
      `${seciliEtiket}: ${odemeyenSporcular.length} ödemeyen sporcunun listesi CSV olarak indirildi.`
    );
  }

  /** Ödemeyenler listesi → WhatsApp'a yapıştırılacak metni panoya kopyala. */
  async function handleCopyUnpaidWhatsappText() {
    if (odemeyenSporcular.length === 0) {
      onFeedback?.(`${seciliEtiket} döneminde ödemesi bekleyen sporcu yok.`);
      return;
    }
    const metin = [
      `Çorum İkbal Spor — ${seciliEtiket} Aidat Takibi`,
      `Ödemesi bekleyen sporcular (${odemeyenSporcular.length}):`,
      ...odemeyenSporcular.map(
        (p, i) => `${i + 1}. ${p.full_name}${p.age_group ? ` (${p.age_group})` : ""}`
      ),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(metin);
      onFeedback?.(
        `${odemeyenSporcular.length} kişilik ödemeyenler listesi kopyalandı — WhatsApp'a yapıştırabilirsiniz.`
      );
    } catch {
      onFeedback?.("Panoya kopyalanamadı (tarayıcı izni gerekli).");
    }
  }

  return (
    <div className="flex flex-col space-y-6 text-[var(--text-primary)] tabular-nums min-w-0">
      <div className="order-1 k-artik p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">AY BAZLI AİDAT TAKİBİ</span>
          <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
            Dönem, Sıralama &amp; Ay Silme
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Köşe ayar: aylık aidat tutarı (club_settings."monthly_fee") +
              WhatsApp duyuru hazırlayıcı (otomatik gönderim yok). */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <label
              htmlFor="aidat-tutar-alani"
              className="text-[10px] font-extrabold text-[var(--text-secondary)]"
            >
              Aylık Aidat (TL)
            </label>
            <input
              id="aidat-tutar-alani"
              type="number"
              min={1}
              value={feeInput}
              onChange={(e) => setFeeInput(e.target.value)}
              className="k-alan !w-24 font-bold min-h-[34px] text-xs"
              aria-label="Aylık aidat tutarı (TL)"
            />
            <button
              type="button"
              disabled={feeSaving}
              onClick={() => void handleSaveFee()}
              className="k-buton k-buton--lacivert !min-h-[34px] !py-1 !px-2.5 !text-[11px]"
            >
              {feeSaving ? "Kaydediliyor..." : "Kaydet"}
            </button>
            <a
              href={waFeeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 rounded-lg bg-[var(--brand-success)] hover:bg-[var(--brand-success-hover)] text-white text-[11px] font-extrabold transition"
            >
              WhatsApp Metni Hazırla
            </a>
          </div>

          <select
            value={selectedMonth}
            onChange={(e) => {
              const m = e.target.value || formatLocalYearMonth();
              setSelectedMonth(m);
              setPaymentDate(`${m}-01`);
            }}
            aria-label="Aidat Dönemi Seç"
            className="k-alan !w-auto font-bold min-h-[40px] text-xs sm:text-sm"
          >
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {aidatDonemEtiketi(m)}
              </option>
            ))}
          </select>

          <select
            value={sortOrder}
            onChange={(e) =>
              setSortOrder(
                e.target.value as "unpaid_first" | "paid_first" | "name"
              )
            }
            aria-label="Aidat Sıralama"
            className="k-alan !w-auto font-bold min-h-[40px] text-xs sm:text-sm"
          >
            <option value="unpaid_first">Ödemeyenler Üstte</option>
            <option value="paid_first">Ödeyenler Üstte</option>
            <option value="name">İsme Göre (A-Z)</option>
          </select>

          <button
            type="button"
            disabled={deletingMonth || monthDues.length === 0}
            onClick={() => void handleDeleteMonthRecords()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--brand-red)] hover:bg-[var(--brand-red-hover)] text-white text-xs font-extrabold cursor-pointer transition disabled:opacity-45"
          >
            {deletingMonth
              ? "Siliniyor..."
              : `${seciliEtiket} Kayıtlarını Sil (${monthDues.length})`}
          </button>
        </div>
      </div>

      <form
        onSubmit={handlePaymentSubmit}
        className="order-2 k-artik p-4 sm:p-6 space-y-4 min-w-0"
      >
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">AİDAT TAHSİLATI</span>
          <h3 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
            Ödeme Ekle ({seciliEtiket})
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 items-start gap-3">
          {/* ORTAK PlayerPicker (eski: tüm kadroyu listeleyen <select>) */}
          <PlayerPicker
            players={players}
            value={selectedPlayerId}
            onChange={setSelectedPlayerId}
            placeholder="Ödeme hedefi sporcu ara..."
            className="w-full"
          />

          <input
            type="number"
            min={1}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Tutar (TL)"
            className="k-alan font-black min-h-[42px]"
          />

          <div className="min-w-0">
            <div className="flex items-center justify-between text-[10px] font-extrabold text-[var(--text-secondary)] mb-1">
              <span>Ödeme Tarihi</span>
              <span className="font-mono text-[var(--brand-ink)]">
                gg.aa.yyyy
              </span>
            </div>
            <input
              type="date"
              required
              value={paymentDate}
              onChange={(e) => {
                setPaymentDate(e.target.value);
                if (e.target.value && /^\d{4}-\d{2}/.test(e.target.value)) {
                  setSelectedMonth(e.target.value.slice(0, 7));
                }
              }}
              className="k-alan font-bold min-h-[42px]"
            />
          </div>

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Açıklama / Ay (Ops.)"
            className="k-alan font-semibold min-h-[42px]"
          />
        </div>

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={savingPayment}
          className="k-buton k-buton--lacivert w-full sm:w-auto min-h-[42px] !px-6 !py-2.5 text-xs sm:text-sm"
        >
          {savingPayment ? "Kaydediliyor..." : "+ Ödeme Ekle"}
        </motion.button>
      </form>

      <div className="order-4 md:order-3 grid grid-cols-1 sm:grid-cols-3 gap-3 min-w-0">
        {statCards.map((card, i) => (
          <motion.div
            key={card.label}
            initial={azaltilmis ? false : { opacity: 0.9, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              ...SPRING.yumusak,
              delay: azaltilmis ? 0 : i * 0.05,
              ease: EASE.yumusak,
            }}
            className={`k-artik p-4 border rounded-2xl space-y-1 transition ${card.tone}`}
          >
            <div className="k-koz text-[10px] opacity-90">{card.label}</div>
            <div className="k-posta text-lg sm:text-xl font-black">
              {card.value}
            </div>
          </motion.div>
        ))}
      </div>

      <div className="order-3 md:order-4 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {availableMonths.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSelectedMonth(m)}
              className={`px-3 py-1 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                selectedMonth === m
                  ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
              }`}
            >
              {aidatDonemEtiketi(m)}
            </button>
          ))}
        </div>

        {groupedPlayers.map(([groupName, groupList]) => {
          const bekleyenInGroup = groupList.filter(
            (p) => !isPlayerPaidForSelectedMonth(p)
          ).length;
          return (
          <section
            key={groupName}
            className="k-artik p-4 sm:p-5 space-y-3 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="k-posta text-base sm:text-lg text-[var(--text-primary)]">
                {groupName} ({seciliEtiket})
              </h3>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="k-etiket k-etiket--lacivert">
                  {groupList.length} Sporcu
                </span>
                {/* TOPLU İŞARETLEME: tek tek kayıt yerine grup bazlı "Ödendi" */}
                {bekleyenInGroup > 0 && (
                  <button
                    type="button"
                    disabled={bulkMarking || savingPayment}
                    onClick={() => void handleBulkMarkGroupPaid(groupName, groupList)}
                    className="px-3 py-1.5 rounded-xl bg-[var(--brand-success)] hover:bg-[var(--brand-success-hover)] text-white text-[11px] font-extrabold cursor-pointer transition disabled:opacity-50"
                  >
                    {bulkMarking
                      ? "İşleniyor..."
                      : `Toplu Ödendi Yap (${bekleyenInGroup})`}
                  </button>
                )}
              </div>
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              {groupList.map((p) => {
                const isPaid = isPlayerPaidForSelectedMonth(p);

                return (
                  <div
                    key={p.id}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs sm:text-sm min-w-0"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedPlayerId(p.id)}
                      className="font-bold text-left text-[var(--text-primary)] truncate cursor-pointer hover:underline"
                    >
                      {p.full_name}
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      {!isPaid ? (
                        <button
                          type="button"
                          disabled={savingPayment || bulkMarking}
                          onClick={() => {
                            setSelectedPlayerId(p.id);
                            // Onay kapısından geçer: tek tıkla yanlış ödeme
                            // kaydı açılamaz (handlePaymentSubmit ile aynı).
                            void handleRowMarkPaid(p);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[var(--brand-navy)] hover:opacity-90 text-white text-[11px] font-extrabold cursor-pointer transition disabled:opacity-50"
                        >
                          Ödendi Yap ({defaultPayAmount} TL)
                        </button>
                      ) : (
                        // Yanlışlıkla eklenen ödeme: bu sporcunun seçili
                        // dönemdeki ödemiş satırlarını iptal edip siler.
                        <button
                          type="button"
                          disabled={cancelingDueId !== null || deletingMonth}
                          onClick={() => void handleCancelPlayerDue(p)}
                          title="Yanlışlıkla eklenen ödemeyi sil"
                          className="px-2.5 py-1 rounded-lg border border-[var(--brand-red)] text-[var(--brand-red)] hover:bg-[var(--brand-red)] hover:text-white text-[11px] font-extrabold cursor-pointer transition disabled:opacity-50"
                        >
                          {cancelingDueId === p.id
                            ? "İptal ediliyor..."
                            : "Ödemeyi İptal"}
                        </button>
                      )}
                      <span
                        className={`k-etiket shrink-0 ${
                          isPaid ? "k-etiket--lacivert" : "k-etiket--uyari"
                        }`}
                      >
                        {isPaid ? "Güncel" : "Beklemede"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
          );
        })}

        {/* Ödemeyenler dışa aktarma: CSV indirme + WhatsApp metni kopyalama */}
        <div className="k-artik px-4 py-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
          <span className="text-xs font-bold text-[var(--text-secondary)]">
            {seciliEtiket} döneminde ödemesi bekleyen{" "}
            <span className="font-black text-[var(--text-primary)]">
              {odemeyenSporcular.length}
            </span>{" "}
            sporcu var.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportUnpaidCsv}
              className="k-buton k-buton--lacivert !py-1.5 !px-3.5 !text-xs"
            >
              Ödemeyenler CSV İndir
            </button>
            <button
              type="button"
              onClick={() => void handleCopyUnpaidWhatsappText()}
              className="k-buton k-buton--yesil !py-1.5 !px-3.5 !text-xs"
            >
              WhatsApp Metni Kopyala
            </button>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleReminderSubmit}
        className="order-5 k-artik p-4 sm:p-6 space-y-3.5 min-w-0"
      >
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">
            BİLDİRİM &amp; UYARI (ÖDEYENLERE GİTMEZ)
          </span>
          <h3 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
            Hatırlatma Merkezi ({seciliEtiket})
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Hatırlatma mesajları yalnızca {seciliEtiket} dönemi aidatını
            ödememiş sporculara gönderilir; ödemesini yapmış sporculara
            bildirim gitmez. Kulübe {seciliEtiket} döneminden sonra kayıt
            olan sporcular bu dönemin aidatından sorumlu sayılmaz ve
            listeye dahil edilmez.
          </p>
        </div>

        <select
          value={reminderGroup}
          onChange={(e) => setReminderGroup(e.target.value)}
          className="k-alan font-bold min-h-[42px]"
        >
          <option value="Tümü">Tüm Yaş Grupları</option>
          {AGE_GROUPS.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>

        <textarea
          rows={3}
          value={reminderText}
          onChange={(e) => setReminderText(e.target.value)}
          className="k-alan text-xs sm:text-sm font-medium"
          placeholder="Aidat hatırlatma mesajını yazın..."
        />

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={sendingReminder}
          className="k-buton k-buton--kirmizi w-full sm:w-auto min-h-[42px] !px-6 !py-2.5 text-xs sm:text-sm"
        >
          {sendingReminder ? "Gönderiliyor..." : "Hatırlatma Gönder"}
        </motion.button>
      </form>
    </div>
  );
}