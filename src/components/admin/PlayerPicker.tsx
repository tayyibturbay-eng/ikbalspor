"use client";

// src/components/admin/PlayerPicker.tsx
//
// Yönetim paneli için ORTAK sporcu seçici. PlayersTab'daki "ara + çip"
// deseninden (PlayersTab.tsx arama kutusu + grup çipleri) türetildi:
//   - varsayılan: Arama + TEKİL seçim (odağınca açılan sonuç çipleri + seçili pill),
//   - multiple: arama + çoklu seçim (TrainingsTab'ın eski fazladan-oyuncu çipleri).
// ESKİ DESEN: her sekme kendi <select> / arama-listesini yazıyordu
// (DuesTab, InventoryManager, TrainingsTab, MatchResultsTab, DocumentsTab).
//
// PlayerSearchInput: aynı dosyada standart "ara..." kutusu; liste filtresi
// gerektiren yerler (QR yoklama listesi, üyelik talepleri) da bunu kullanır.

import React, {
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

export type SecilebilirSporcu = {
  id: string;
  full_name: string;
  age_group?: string | null;
  player_code?: string | null;
  license_no?: string | null;
};

const kucuk = (s: string) => (s || "").toLocaleLowerCase("tr-TR");

/** Standart "ara..." kutusu — PlayerPicker içi ve liste filtreleri kullanır. */
export function PlayerSearchInput({
  value,
  onChange,
  placeholder = "İsim ara...",
  className,
  disabled,
  autoFocus,
  onKeyDown,
  onFocus,
  onBlur,
}: {
  value: string;
  onChange: (deger: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      disabled={disabled}
      autoFocus={autoFocus}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      aria-label={placeholder}
      className={`k-alan font-bold ${className || ""}`}
    />
  );
}

function useSuzulmusSonuclar(
  players: SecilebilirSporcu[],
  sorgu: string,
  dislananlar: Set<string>,
  maxResults: number
): SecilebilirSporcu[] {
  return useMemo(() => {
    const q = sorgu.trim() ? kucuk(sorgu.trim()) : "";
    return players
      .filter((p) => {
        if (dislananlar.has(p.id)) return false;
        if (!q) return true;
        return (
          kucuk(p.full_name).includes(q) ||
          kucuk(p.age_group || "").includes(q) ||
          kucuk(p.player_code || "").includes(q) ||
          kucuk(p.license_no || "").includes(q)
        );
      })
      .slice(0, maxResults);
  }, [players, sorgu, dislananlar, maxResults]);
}

type OrtakProps = {
  players: SecilebilirSporcu[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  excludeIds?: string[];
  maxResults?: number;
  autoFocus?: boolean;
};

type TekliProps = OrtakProps & {
  multiple?: false;
  value: string;
  onChange: (id: string) => void;
};

type CokluProps = OrtakProps & {
  multiple: true;
  value: string[];
  onChange: (ids: string[]) => void;
};

export type PlayerPickerProps = TekliProps | CokluProps;

const CHIP_BOS =
  "px-3 py-1 rounded-full text-xs font-bold border cursor-pointer transition bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)] hover:text-[var(--text-primary)]";
const CHIP_SECILI_LACIVERT =
  "px-3 py-1 rounded-full text-xs font-bold border cursor-pointer transition bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]";

export function PlayerPicker(props: PlayerPickerProps) {
  return props.multiple === true ? (
    <CokluSecici {...props} />
  ) : (
    <TekliSecici {...props} />
  );
}

function TekliSecici({
  players,
  value,
  onChange,
  placeholder = "İsim, ID veya yaş grubu ara...",
  disabled,
  className,
  excludeIds,
  maxResults = 30,
  autoFocus,
}: TekliProps) {
  const [sorgu, setSorgu] = useState("");
  const [odakta, setOdakta] = useState(false);
  const dislananlar = useMemo(() => new Set(excludeIds || []), [excludeIds]);
  const sonuclar = useSuzulmusSonuclar(players, sorgu, dislananlar, maxResults);

  const secili = players.find((p) => p.id === value) || null;
  const sonucGoster = odakta || sorgu.trim().length > 0;

  function tuslaTuza(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    // Form içinde Enter, butona basmadan submit tetiklemesin; ilk sonucu seç.
    e.preventDefault();
    if (sonuclar[0]) onChange(sonuclar[0].id);
  }

  return (
    <div className={`relative min-w-0 ${className || ""}`}>
      {secili && (
        <div className="mb-1.5 flex min-w-0">
          <span className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-full bg-[var(--brand-navy)] px-3 py-1.5 text-xs font-extrabold text-white">
            <span className="truncate">
              ✓ {secili.full_name} ({secili.age_group || "-"})
            </span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange("")}
              aria-label="Seçimi temizle"
              className="shrink-0 cursor-pointer font-black text-white/80 hover:text-white disabled:opacity-50"
            >
              ✕
            </button>
          </span>
        </div>
      )}
      <PlayerSearchInput
        value={sorgu}
        onChange={setSorgu}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        onKeyDown={tuslaTuza}
        onFocus={() => setOdakta(true)}
        onBlur={() => setOdakta(false)}
        className={`w-full ${
          secili
            ? "!min-h-[40px] !py-1.5 text-xs"
            : "!min-h-[42px] text-xs sm:text-sm"
        }`}
      />
      {sonucGoster && (
        <div
          // blur olmadan çipe tıklanabilsin (bileşik bileşen combobox kalıbı)
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 right-0 top-full z-30 mt-1.5 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 shadow-xl"
        >
          {sonuclar.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                onChange(p.id);
                setSorgu("");
              }}
              className={p.id === value ? CHIP_SECILI_LACIVERT : CHIP_BOS}
            >
              {p.full_name} ({p.age_group || "-"})
            </button>
          ))}
          {sonuclar.length === 0 && (
            <span className="px-1.5 py-1 text-[11px] font-bold text-[var(--text-muted)]">
              Eşleşen sporcu yok.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function CokluSecici({
  players,
  value,
  onChange,
  placeholder = "İsim, ID veya yaş grubu ara...",
  disabled,
  className,
  excludeIds,
  maxResults = 30,
  autoFocus,
}: CokluProps) {
  const [sorgu, setSorgu] = useState("");
  const dislananlar = useMemo(() => new Set(excludeIds || []), [excludeIds]);
  const sonuclar = useSuzulmusSonuclar(players, sorgu, dislananlar, maxResults);
  const seciliKumesi = useMemo(() => new Set(value), [value]);

  function cevrir(p: SecilebilirSporcu) {
    onChange(
      seciliKumesi.has(p.id)
        ? value.filter((id) => id !== p.id)
        : [...value, p.id]
    );
  }

  function tuslaTuza(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const hedef =
      sonuclar.find((p) => !seciliKumesi.has(p.id)) || sonuclar[0];
    if (hedef) cevrir(hedef);
  }

  return (
    <div className={`min-w-0 space-y-2 ${className || ""}`}>
      <PlayerSearchInput
        value={sorgu}
        onChange={setSorgu}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        onKeyDown={tuslaTuza}
        className="w-full !py-1.5 text-xs"
      />
      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
        {sonuclar.map((p) => {
          const isSecili = seciliKumesi.has(p.id);
          return (
            <button
              key={p.id}
              type="button"
              disabled={disabled}
              onClick={() => cevrir(p)}
              className={`px-3 py-1 rounded-full text-xs font-bold border cursor-pointer transition ${
                isSecili
                  ? "bg-[var(--brand-success)] text-white border-[var(--brand-success)] shadow-2xs"
                  : CHIP_BOS
              }`}
            >
              {isSecili ? "✓ " : "+ "}
              {p.full_name} ({p.age_group || "-"})
            </button>
          );
        })}
        {sonuclar.length === 0 && (
          <span className="text-[11px] font-bold text-[var(--text-muted)]">
            Eşleşen sporcu yok.
          </span>
        )}
      </div>
    </div>
  );
}
