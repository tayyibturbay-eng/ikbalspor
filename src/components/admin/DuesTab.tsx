"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { AGE_GROUPS, Due, Player } from "@/types/club";
import { EASE, SPRING } from "@/lib/motion";
import { aidatDonemEtiketi, simdininDonemi } from "@/lib/aidat";

const supabase = createClient();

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
  onAddPayment,
  onSendReminder,
  onFeedback,
  onLogActivity,
  onRefreshDues,
}: DuesTabProps) {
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

  const [reminderGroup, setReminderGroup] = useState<string>("Tümü");
  const [reminderText, setReminderText] = useState<string>(
    "Değerli velimiz/sporcunun bilgisine; aylık aidat ödemelerinizi en kısa sürede güncelleyebilirsiniz."
  );
  const [sendingReminder, setSendingReminder] = useState<boolean>(false);

  useEffect(() => {
    if (monthlyFee && Number(monthlyFee) > 0) {
      setAmount(String(monthlyFee));
    }
  }, [monthlyFee]);

  useEffect(() => {
    if (!selectedPlayerId && players[0]?.id) {
      setSelectedPlayerId(players[0].id);
    }
  }, [players, selectedPlayerId]);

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
      if (!pid || !numAmount || numAmount <= 0 || savingPayment) return;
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
        return;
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
          const { data, error } = await supabase
            .from("dues")
            .insert({
              player_id: pid,
              amount: numAmount,
              payment_date: effectiveDate,
              due_month: targetMonth,
              status: "Ödendi",
              note: cleanNote,
              created_by: adminName || "Yönetici",
            })
            .select("*")
            .single();

          if (error) {
            // 23505 = unique ihlali (dues_tek_aidat_odeyen): iki panel aynı
            // anda davrandığında uygulama katmanı kontrolü atlanabilir.
            onFeedback?.(
              error.code === "23505"
                ? ciftUyari
                : "Ödeme kaydedilemedi: " + error.message
            );
            return;
          }
          if (data && setDues) {
            setDues((prev) => [data as Due, ...prev]);
          }
          await onLogActivity?.(
            "Aidat Ödemesi",
            `${hedefEtiket} dönemi için ${numAmount} TL ödeme kaydedildi (${effectiveDate}).`
          );
          onFeedback?.(`${hedefEtiket} dönemi aidat ödemesi kaydedildi.`);
        }

        setNote("");
        await onRefreshDues?.();
      } finally {
        setSavingPayment(false);
      }
    },
    [
      adminName,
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

    setDeletingMonth(true);
    try {
      const ids = targetRecords
        .map((r) => r.id)
        .filter((id): id is string => Boolean(id));

      if (ids.length > 0) {
        const { error } = await supabase.from("dues").delete().in("id", ids);
        if (error) {
          onFeedback?.("Ay kayıtları silinemedi: " + error.message);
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

    await recordPaymentForPlayer(pid, numAmount, effectiveDate, note);
  }

  async function handleReminderSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reminderText.trim() || sendingReminder) return;

    const unpaidTargets = players.filter((p) => {
      const groupOk =
        reminderGroup === "Tümü" || p.age_group === reminderGroup;
      return groupOk && !isPlayerPaidForSelectedMonth(p);
    });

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
        await supabase.from("club_messages").insert({
          body: `AİDAT HATIRLATMA (${targetSummary})\n${reminderText.trim()}`,
          message_text: `AİDAT HATIRLATMA (${targetSummary})\n${reminderText.trim()}`,
          age_group: reminderGroup,
          sender_name: adminName || "Yönetici",
          created_at: new Date().toISOString(),
        });
        await onLogActivity?.(
          "Aidat Hatırlatması",
          `${targetSummary} için yalnızca ödemeyen ${unpaidTargets.length} sporcuya hatırlatma gönderildi (ödeyenlere gönderilmedi).`
        );
        onFeedback?.(
          `${seciliEtiket} dönemi için yalnızca ödemeyen ${unpaidTargets.length} sporcuya hatırlatma gönderildi.`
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
      tone: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    },
    {
      label: `${seciliEtiket} Bekleyen Aidat`,
      value: `${summaryStats.pendingCount} Sporcu`,
      tone: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    },
    {
      label: `${seciliEtiket} Tahsilat`,
      value: `${summaryStats.monthCollected.toLocaleString("tr-TR")} TL`,
      tone: "border-[var(--brand-navy)]/30 bg-[var(--brand-navy-soft)] text-[var(--brand-ink)]",
    },
  ];

  const defaultPayAmount = Math.max(1, Number(amount || monthlyFee || 500) || 500);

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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            value={selectedPlayerId || players[0]?.id || ""}
            onChange={(e) => setSelectedPlayerId(e.target.value)}
            className="k-alan font-bold min-h-[42px]"
          >
            {players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name} ({p.age_group})
              </option>
            ))}
          </select>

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

        {groupedPlayers.map(([groupName, groupList]) => (
          <section
            key={groupName}
            className="k-artik p-4 sm:p-5 space-y-3 min-w-0"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="k-posta text-base sm:text-lg text-[var(--text-primary)]">
                {groupName} ({seciliEtiket})
              </h3>
              <span className="k-etiket k-etiket--lacivert shrink-0">
                {groupList.length} Sporcu
              </span>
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
                      {!isPaid && (
                        <button
                          type="button"
                          disabled={savingPayment}
                          onClick={() => {
                            setSelectedPlayerId(p.id);
                            void recordPaymentForPlayer(
                              p.id,
                              defaultPayAmount,
                              paymentDate || `${selectedMonth}-01`
                            );
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[var(--brand-navy)] hover:opacity-90 text-white text-[11px] font-extrabold cursor-pointer transition disabled:opacity-50"
                        >
                          Ödendi Yap ({defaultPayAmount} TL)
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
        ))}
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
            bildirim gitmez.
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