"use client";

import { useMemo, useState } from "react";
import { aidatDonemEtiketi } from "@/lib/aidat";
import { kayitAyiniBul } from "@/lib/aidat-yukumlugu";

export type DueDisplayItem = {
  monthLabel: string;
  monthKey?: string;
  amount: number;
  state: "paid" | "overdue" | "unpaid" | "upcoming";
};

interface PlayerDuesTabProps {
  dueItems: DueDisplayItem[];
  overdueCount: number;
  defaultAmount?: number;
  /**
   * players.created_at — sporcunun kulübe kayıt anı. Takvim bu aydan
   * öncesine uzanmaz: "aidatlar kayıt olduğu ay itibarıyla ödenmeli"
   * (28.12 — kayıt öncesi dönem "Gecikti" olarak UYDURULMAZ; gerçekten
   * yazılmış dues satırları aşağıda yine listelenir, veri silinmez).
   */
  memberSince?: string | null;
}

const TR_MONTH_NAMES = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
];

const AIDAT_BASLANGIC = { yil: 2026, ay: 12 };

function formatLocalYearMonth(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function buildScheduleMonths(
  memberSince?: string | null
): Array<{ key: string; label: string }> {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthIdx = now.getMonth();

  let startTotalMonths = AIDAT_BASLANGIC.yil * 12 + (AIDAT_BASLANGIC.ay - 1);
  // Üyelik başlangıcı takvim başlangıcını GERİYE çekmez; kayıt sonrası
  // sporcu için öne çeker — kayıt ayından önceki dönem borç sayılmaz
  // (lib/aidat-yukumlugu.ts). Kayıt çözümlenemezse eski davranış sürer.
  const kayitDonemi = kayitAyiniBul(memberSince);
  if (kayitDonemi) {
    const kayitTotal =
      Number(kayitDonemi.slice(0, 4)) * 12 + (Number(kayitDonemi.slice(5, 7)) - 1);
    if (kayitTotal > startTotalMonths) startTotalMonths = kayitTotal;
  }
  const endTotalMonths = currentYear * 12 + currentMonthIdx + 3;

  const list: Array<{ key: string; label: string }> = [];
  for (let m = startTotalMonths; m <= endTotalMonths; m++) {
    const yr = Math.floor(m / 12);
    const mo = m % 12;
    const key = `${yr}-${String(mo + 1).padStart(2, "0")}`;
    const label = `${TR_MONTH_NAMES[mo]} ${yr}`;
    list.push({ key, label });
  }
  return list;
}

export function PlayerDuesTab({
  dueItems,
  overdueCount,
  defaultAmount = 500,
  memberSince,
}: PlayerDuesTabProps) {
  const [selectedMonth, setSelectedMonth] = useState<string>("all");

  const mergedItems = useMemo<DueDisplayItem[]>(() => {
    const schedule = buildScheduleMonths(memberSince);
    const byKey = new Map<string, DueDisplayItem>();
    const byLabel = new Map<string, DueDisplayItem>();

    for (const d of dueItems) {
      if (d.monthKey) {
        byKey.set(d.monthKey.slice(0, 7), d);
      }
      byLabel.set(d.monthLabel.trim().toLocaleLowerCase("tr-TR"), d);
    }

    const currentKey = formatLocalYearMonth();

    const result: DueDisplayItem[] = schedule.map((slot) => {
      const existing =
        byKey.get(slot.key) ||
        byLabel.get(slot.label.toLocaleLowerCase("tr-TR"));
      if (existing) {
        return {
          ...existing,
          monthKey: existing.monthKey || slot.key,
          amount: Number(existing.amount || defaultAmount),
        };
      }
      const inferredState: DueDisplayItem["state"] =
        slot.key > currentKey
          ? "upcoming"
          : slot.key === currentKey
          ? "unpaid"
          : "overdue";

      return {
        monthLabel: slot.label,
        monthKey: slot.key,
        amount: defaultAmount,
        state: inferredState,
      };
    });

    for (const d of dueItems) {
      const existsInSchedule = result.some(
        (r) =>
          (d.monthKey && r.monthKey === d.monthKey.slice(0, 7)) ||
          r.monthLabel.toLocaleLowerCase("tr-TR") ===
            d.monthLabel.trim().toLocaleLowerCase("tr-TR")
      );
      if (!existsInSchedule) {
        result.push(d);
      }
    }

    return result;
  }, [dueItems, defaultAmount, memberSince]);

  const monthOptions = useMemo(() => {
    return mergedItems.map((x) => x.monthLabel).filter(Boolean);
  }, [mergedItems]);

  const visibleItems = useMemo(() => {
    if (selectedMonth === "all") return mergedItems;
    return mergedItems.filter((x) => x.monthLabel === selectedMonth);
  }, [mergedItems, selectedMonth]);

  const summary = useMemo(() => {
    const paidCount = visibleItems.filter((x) => x.state === "paid").length;
    const unpaidCount = visibleItems.filter((x) => x.state === "unpaid").length;
    const visibleOverdue = visibleItems.filter(
      (x) => x.state === "overdue"
    ).length;
    return { paidCount, unpaidCount, visibleOverdue };
  }, [visibleItems]);

  const displayedOverdueCount =
    selectedMonth === "all"
      ? Math.max(overdueCount, summary.visibleOverdue)
      : summary.visibleOverdue;

  return (
    <div className="k-artik p-6 space-y-4 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">ÖDEME TAKİBİ</span>
          <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
            Aidat Durumum
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="k-etiket k-etiket--basari">
            Ödendi: {summary.paidCount}
          </span>
          <span className="k-etiket k-etiket--uyari">
            Güncel: {summary.unpaidCount}
          </span>
          <span className="k-etiket k-etiket--tehlike">
            Gecikmiş: {displayedOverdueCount}
          </span>
        </div>
      </div>

      {monthOptions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedMonth("all")}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                selectedMonth === "all"
                  ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"
                  : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
              }`}
            >
              Tüm Aylar ({mergedItems.length})
            </button>
            {monthOptions.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSelectedMonth(m)}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                  selectedMonth === m
                    ? "bg-[var(--brand-red)] text-white border-[var(--brand-red)]"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {aidatDonemEtiketi(m)}
              </button>
            ))}
          </div>

          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="Ay seç"
            className="k-alan !w-auto !py-1.5 text-xs font-bold"
          >
            <option value="all">Tüm Aylar</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {aidatDonemEtiketi(m)}
              </option>
            ))}
          </select>
        </div>
      )}

      {displayedOverdueCount > 0 && (
        <div className="p-3.5 rounded-2xl bg-[var(--status-danger-bg)] border border-[var(--status-danger-text)]/25 text-[var(--status-danger-text)] text-xs font-extrabold">
          Geçmiş dönemden gecikmiş {displayedOverdueCount} adet aidat ödemeniz
          bulunmaktadır. Lütfen yöneticinizle iletişime geçin.
        </div>
      )}

      <div className="space-y-2.5">
        {visibleItems.map((item) => (
          <div
            key={item.monthKey || item.monthLabel}
            className={`flex items-center justify-between p-4 rounded-2xl border ${
              item.state === "overdue"
                ? "bg-[var(--status-danger-bg)]/55 border-[var(--status-danger-text)]/25"
                : item.state === "unpaid"
                ? "bg-[var(--status-warning-bg)]/55 border-[var(--status-warning-text)]/25"
                : "bg-[var(--bg-subtle)] border-[var(--border-subtle)]"
            }`}
          >
            <div>
              <div className="font-extrabold text-[var(--text-primary)]">
                {aidatDonemEtiketi(item.monthLabel)}
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                {Number(item.amount || defaultAmount).toLocaleString("tr-TR")}{" "}
                TL
                {item.state === "overdue" && " • Ödeme süresi geçti"}
                {item.state === "unpaid" && " • Güncel dönem ödemesi"}
                {item.state === "upcoming" && " • Gelecek dönem takvimi"}
              </div>
            </div>

            {item.state === "paid" && (
              <span className="k-etiket k-etiket--basari">✓ Ödendi</span>
            )}
            {item.state === "unpaid" && (
              <span className="k-etiket k-etiket--uyari">Ödenmedi</span>
            )}
            {item.state === "overdue" && (
              <span className="k-etiket k-etiket--tehlike">Gecikti</span>
            )}
            {item.state === "upcoming" && (
              <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-[var(--bg-canvas)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                Bekleniyor
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}