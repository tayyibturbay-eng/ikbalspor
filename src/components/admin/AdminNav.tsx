"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { EASE } from "@/lib/motion";
import { createClient } from "@/lib/supabase/client";
import { useOnay } from "@/components/ui/OnayDialog";

/**
 * Yönetim paneli navigasyonu — geniş ekranda SOL DIKEY SIDEBAR (küçük koz
 * grup etiketleri + ikonlu satırlar + sağda sayaç rozeti + aktif satırda
 * yumuşak dolgu ve sol şerit), dar ekranda İKONLU IZGARA (iki satıra varan,
 * kaydırma şeridi yok, "daha" gizlemesi yok). Sekme İD'leri, rol süzgeci ve
 * seçim geri çağrısı dışarıdan gelir; bu bileşen yalnızca görünüm + Corumfit
 * veri yenileme aksiyonunu taşır.
 */

export type AdminNavOge = {
  id: string;
  label: string;
  kisaLabel?: string;
  count?: number;
  highlight?: boolean;
};

export type AdminNavGrup = { baslik: string; items: AdminNavOge[] };

/* ------------------------------------------------------------------ */
/*  İKON SETİ — elde çizilmiş, 24px tel (stroke) ikonlar; projede ikon  */
/*  kütüphanesi yok, tel dil globals.css'in k-* sözlüğüyle aynı ince-   */
/*  çizgi karakteri taşır. Her sekme + veri yenileme için bir ikon.     */
/* ------------------------------------------------------------------ */

const IKONLAR: Record<string, ReactNode> = {
  oyuncular: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  talepler: (
    <>
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="m9 14 2 2 4-4" />
    </>
  ),
  antrenmanlar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4" />
      <path d="M8 2v4" />
      <path d="M3 10h18" />
      <path d="m9 16 2 2 4-4" />
    </>
  ),
  gorevler: (
    <>
      <path d="m3 17 2 2 4-4" />
      <path d="m3 7 2 2 4-4" />
      <path d="M13 6h8" />
      <path d="M13 12h8" />
      <path d="M13 18h8" />
    </>
  ),
  mac_sonucu: (
    <>
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </>
  ),
  aidat: (
    <>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 12h.01" />
      <path d="M18 12h.01" />
    </>
  ),
  envanter: (
    <path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z" />
  ),
  namaz: (
    <>
      <rect width="5" height="5" x="3" y="3" rx="1" />
      <rect width="5" height="5" x="16" y="3" rx="1" />
      <rect width="5" height="5" x="3" y="16" rx="1" />
      <path d="M21 16h-3a2 2 0 0 0-2 2v3" />
      <path d="M21 21v.01" />
      <path d="M12 7v3a2 2 0 0 1-2 2H7" />
      <path d="M3 12h.01" />
      <path d="M12 3h.01" />
      <path d="M12 16v.01" />
      <path d="M16 12h1" />
      <path d="M21 12v.01" />
      <path d="M12 21v-1" />
    </>
  ),
  bildirim: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </>
  ),
  medya: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
    </>
  ),
  antrenorler: (
    <>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  sponsors: (
    <>
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M12 8v13" />
      <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
      <path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5" />
    </>
  ),
  belgeler: (
    <>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" />
      <path d="M14 2v5h5" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
      <path d="M10 9H8" />
    </>
  ),
  islemler: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </>
  ),
  yenile: (
    <>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M3 21v-5h5" />
    </>
  ),
};

function Ikon({
  ad,
  className,
}: {
  ad: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ?? "h-4 w-4"}
    >
      {IKONLAR[ad] ?? IKONLAR.belgeler}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/*  Sayaç rozeti — satır (sidebar) ve hücre (mobil ızgara) varyantları  */
/* ------------------------------------------------------------------ */

function NavRozet({
  count,
  highlight,
  active,
  varyant,
  className,
}: {
  count: number;
  highlight?: boolean;
  active: boolean;
  varyant: "satir" | "hucre";
  className?: string;
}) {
  const temel =
    "shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none tabular-nums";
  if (varyant === "hucre") {
    return (
      <span
        className={`${temel} ${
          active
            ? "bg-white/25 text-white"
            : highlight
            ? "bg-[var(--brand-red)] text-white"
            : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
        }`}
      >
        {count}
      </span>
    );
  }
  return (
    <span
      className={`${temel} ${
        highlight
          ? "bg-[var(--brand-red)] text-white"
          : active
          ? "bg-[var(--brand-ink)]/10 text-[var(--brand-ink)]"
          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
      }${className ? ` ${className}` : ""}`}
    >
      {count}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Corumfit veri yenileme — admin-only, navigasyonun en altında        */
/* ------------------------------------------------------------------ */

const supabase = createClient();

type YenileSonuc = { tip: "ok" | "hata"; mesaj: string };

function CorumfitYenile() {
  const { onay, bildirim } = useOnay();
  const azaltilmis = useReducedMotion();
  const [yeniliyor, setYeniliyor] = useState(false);
  const [sonuc, setSonuc] = useState<YenileSonuc | null>(null);
  const kilitleRef = useRef(false); // çift tıklama kilidi (state'ten bağımsız)

  useEffect(() => {
    if (!sonuc) return;
    const t = window.setTimeout(() => setSonuc(null), 12000);
    return () => window.clearTimeout(t);
  }, [sonuc]);

  const calis = useCallback(async () => {
    if (kilitleRef.current) return;
    const onaylandi = await onay(
      "Tüm maç kayıtları silinip Corumfit'ten yeniden çekilecek. Emin misin?",
      {
        baslik: "Corumfit Verisini Yenile",
        olumluMetin: "Evet, Yenile",
        olumsuzMetin: "Vazgeç",
        tehlikeli: true,
      }
    );
    if (!onaylandi || kilitleRef.current) return;

    kilitleRef.current = true;
    setYeniliyor(true);
    setSonuc(null);
    try {
      // DocumentsTab'daki istem deseni: Supabase Bearer + ikbal_coach kökenli
      // x-staff-session; endpoint her iki kimliği de kabul eder.
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // oturum yok; çerez yine de gider (credentials: "include")
      }
      try {
        const rawCoach = localStorage.getItem("ikbal_coach");
        if (rawCoach) {
          const parsed = JSON.parse(rawCoach) as {
            staffSession?: string;
            staffToken?: string;
          };
          const st = parsed.staffSession || parsed.staffToken;
          if (st) headers["x-staff-session"] = st;
        }
      } catch {
        // yoksay
      }

      const res = await fetch("/api/admin/mac-yenile", {
        method: "POST",
        headers,
        credentials: "include",
      });
      const json = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            error?: string;
            silinen?: number;
            eklenen?: number;
            // /api/admin/mac-yenile yeni sözleşme: [{etiket, gruplar}]
            ligler?: (string | { etiket?: string })[] | number;
          }
        | null;

      if (res.status === 401) {
        setSonuc({
          tip: "hata",
          mesaj:
            "Oturum süresi dolmuş. Sayfayı yenileyip tekrar giriş yaptıktan sonra deneyin.",
        });
        return;
      }
      if (!res.ok || (json && json.ok === false)) {
        setSonuc({
          tip: "hata",
          mesaj:
            json?.error ||
            `Sunucu yanıt vermedi (HTTP ${res.status}). Lütfen tekrar deneyin.`,
        });
        return;
      }

      const silinen = typeof json?.silinen === "number" ? json.silinen : 0;
      const eklenen = typeof json?.eklenen === "number" ? json.eklenen : 0;
      const liglerDeger = json?.ligler;
      const ligIsimleri = Array.isArray(liglerDeger)
        ? liglerDeger.map((l) => (typeof l === "string" ? l : l?.etiket ?? ""))
        : [];
      const ligSayisi =
        typeof liglerDeger === "number" ? liglerDeger : ligIsimleri.length;
      const ligEki = ligSayisi
        ? ligIsimleri.length > 0 && ligIsimleri.length <= 4
          ? ` (${ligIsimleri.join(", ")})`
          : ` (${ligSayisi} lig)`
        : "";
      const ozet = `${silinen} eski kayıt silindi, ${eklenen} yeni kayıt eklendi${ligEki}.`;
      setSonuc({ tip: "ok", mesaj: ozet });
      bildirim(`Corumfit verisi yenilendi — ${ozet}`);
    } catch {
      setSonuc({
        tip: "hata",
        mesaj:
          "Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.",
      });
    } finally {
      setYeniliyor(false);
      kilitleRef.current = false;
    }
  }, [onay, bildirim]);

  return (
    <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
      <div className="k-koz px-1 pb-2 text-[10px]">Sistem</div>
      <motion.button
        whileTap={azaltilmis ? undefined : { scale: 0.98 }}
        type="button"
        onClick={() => void calis()}
        disabled={yeniliyor}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-dashed border-[var(--border-strong)] bg-transparent px-3 py-2.5 text-left text-xs font-extrabold text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {yeniliyor && !azaltilmis ? (
          <motion.span
            aria-hidden="true"
            animate={{ rotate: 360 }}
            transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
            className="shrink-0 text-[var(--brand-red)]"
          >
            <Ikon ad="yenile" />
          </motion.span>
        ) : (
          <span
            aria-hidden="true"
            className={`shrink-0 ${yeniliyor ? "text-[var(--text-muted)]" : "text-[var(--brand-red)]"}`}
          >
            <Ikon ad="yenile" />
          </span>
        )}
        <span className="truncate">
          {yeniliyor ? "Veriler yenileniyor…" : "Corumfit Verisini Yenile"}
        </span>
      </motion.button>
      {sonuc && (
        <div
          role="status"
          className={`mt-2 rounded-xl border px-3 py-2 text-[11px] font-bold leading-relaxed ${
            sonuc.tip === "ok"
              ? "border-[var(--status-success-text)]/25 bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
              : "border-[var(--status-danger-text)]/25 bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]"
          }`}
        >
          {sonuc.mesaj}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Navigasyon — sidebar (lg+) ve ızgara (<lg)                         */
/* ------------------------------------------------------------------ */

type AdminNavProps = {
  gruplar: AdminNavGrup[];
  aktif: string;
  onSec: (id: string) => void;
  adminMi: boolean;
};

/** Geniş ekran: sol dikey sidebar. Dar ekran için AdminNavIzgara kullanılır. */
export function AdminNavSidebar({
  gruplar,
  aktif,
  onSec,
  adminMi,
}: AdminNavProps) {
  const azaltilmis = useReducedMotion();
  return (
    <nav
      aria-label="Yönetim sekmeleri"
      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-xs"
    >
      <div className="space-y-5">
        {gruplar.map((g) => (
          <div key={g.baslik}>
            <div className="k-koz px-2 pb-2 text-[10px]">{g.baslik}</div>
            <div className="space-y-1">
              {g.items.map((item) => {
                const active = aktif === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSec(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={`group relative flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl pl-4 pr-2.5 text-left text-xs font-extrabold transition-colors duration-150 ${
                      active
                        ? "text-[var(--brand-ink)] shadow-xs"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 rounded-xl bg-gradient-to-r from-[var(--brand-navy-soft)] via-[var(--brand-navy-soft)] to-transparent"
                      />
                    )}
                    {active &&
                      (azaltilmis ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-1.5 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-[var(--brand-red)]"
                        />
                      ) : (
                        <motion.span
                          layoutId="ikbal-admin-nav-isaret-masaustu"
                          aria-hidden="true"
                          transition={{ duration: 0.18, ease: EASE.yumusak }}
                          className="absolute left-1.5 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-[var(--brand-red)]"
                        />
                      ))}
                    <span
                      aria-hidden="true"
                      className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 ${
                        active
                          ? "bg-[var(--brand-ink)]/10 text-[var(--brand-ink)]"
                          : "text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]"
                      }`}
                    >
                      <Ikon ad={item.id} />
                    </span>
                    <span className="relative z-10 truncate">{item.label}</span>
                    {typeof item.count === "number" && (
                      <NavRozet
                        count={item.count}
                        highlight={item.highlight}
                        active={active}
                        varyant="satir"
                        className="ml-auto relative z-10"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {adminMi && <CorumfitYenile />}
    </nav>
  );
}

/** Dar ekran: ikonlu ızgara — kaydırma şeridi yok, hiçbir sekme gizli değil. */
export function AdminNavIzgara({
  gruplar,
  aktif,
  onSec,
  adminMi,
}: AdminNavProps) {
  const azaltilmis = useReducedMotion();
  const sekmeler = gruplar.flatMap((g) => g.items);
  return (
    <nav
      aria-label="Yönetim sekmeleri"
      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 shadow-xs"
    >
      <div className="grid grid-cols-5 gap-1.5 tabular-nums sm:grid-cols-7">
        {sekmeler.map((item) => {
          const active = aktif === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSec(item.id)}
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-[64px] cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2 transition-colors duration-150 ${
                active
                  ? "text-white shadow-sm"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              }`}
            >
              {active &&
                (azaltilmis ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-2xl bg-gradient-to-br from-[var(--brand-navy)] to-[var(--brand-red)]"
                  />
                ) : (
                  <motion.span
                    layoutId="ikbal-admin-nav-pil-mobil"
                    aria-hidden="true"
                    transition={{ duration: 0.18, ease: EASE.yumusak }}
                    className="absolute inset-0 rounded-2xl bg-gradient-to-br from-[var(--brand-navy)] to-[var(--brand-red)] shadow-sm"
                  />
                ))}
              {typeof item.count === "number" && (
                <span className="absolute right-1 top-1 z-10">
                  <NavRozet
                    count={item.count}
                    highlight={item.highlight}
                    active={active}
                    varyant="hucre"
                  />
                </span>
              )}
              <span className="relative z-10">
                <Ikon ad={item.id} className="h-[18px] w-[18px]" />
              </span>
              <span className="relative z-10 line-clamp-2 px-0.5 text-center text-[10px] font-extrabold leading-tight">
                {item.kisaLabel ?? item.label}
              </span>
            </button>
          );
        })}
      </div>
      {adminMi && (
        <div className="px-1 pb-1">
          <CorumfitYenile />
        </div>
      )}
    </nav>
  );
}
