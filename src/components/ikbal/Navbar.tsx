"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeSwitch } from "@/components/ikbal/ThemeSwitch";

const THEME_STORAGE_KEY = "ikbalspor_theme";

const CLUB_DROPDOWN_ITEMS = [
  {
    href: "/kulubumuz",
    label: "Kulübümüz",
    hint: "Tarihçe, vizyon ve künye",
  },
  {
    href: "/widget",
    label: "Widget",
    hint: "Ana ekran araç kurulumu",
  },
  {
    href: "/sponsorluk",
    label: "Sponsorluk",
    hint: "Kulüp sponsorları ve destek",
  },
] as const;

const MAIN_NAV_ITEMS = [
  { href: "/mac-merkezi", label: "Maç Merkezi" },
  { href: "/kadro-kur", label: "Kadro Kur" },
  { href: "/medya", label: "Medya" },
  { href: "/kayit", label: "Başvuru" },
  { href: "/iletisim", label: "İletişim" },
] as const;

function ChevronDownIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
        open ? "rotate-180" : ""
      }`}
    >
      <path d="M5 7.5L10 12.5L15 7.5" />
    </svg>
  );
}

export function Navbar() {
  const pathname = usePathname();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [clubMenuOpen, setClubMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileClubOpen, setMobileClubOpen] = useState(false);
  const [playerLoggedIn, setPlayerLoggedIn] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [kucuk, setKucuk] = useState(false);

  useEffect(() => {
    try {
      const attr = document.documentElement.getAttribute("data-theme");
      if (attr === "dark" || attr === "light") {
        setTheme(attr);
        return;
      }
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light") {
        setTheme(saved);
      }
    } catch {
      // yoksay
    }
  }, []);

  useEffect(() => {
    const senkronKucuk = () => setKucuk(window.scrollY > 10);
    senkronKucuk();
    window.addEventListener("scroll", senkronKucuk, { passive: true });
    return () => window.removeEventListener("scroll", senkronKucuk);
  }, []);

  useEffect(() => {
    const syncPlayerStatus = () => {
      try {
        const id = localStorage.getItem("ikbal_logged_player_id");
        setPlayerLoggedIn(Boolean(id && id.trim()));
      } catch {
        setPlayerLoggedIn(false);
      }
    };

    syncPlayerStatus();
    window.addEventListener("ikbal-auth-changed", syncPlayerStatus);
    window.addEventListener("storage", syncPlayerStatus);
    return () => {
      window.removeEventListener("ikbal-auth-changed", syncPlayerStatus);
      window.removeEventListener("storage", syncPlayerStatus);
    };
  }, [pathname]);

  useEffect(() => {
    setClubMenuOpen(false);
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!clubMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setClubMenuOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setClubMenuOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [clubMenuOpen]);

  function handleToggleTheme() {
    setTheme((prev) => {
      const next: "light" | "dark" = prev === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // yoksay
      }
      document.documentElement.setAttribute("data-theme", next);
      document.documentElement.classList.toggle("dark", next === "dark");
      return next;
    });
  }

  // /kayit artık ana menüdeki "Başvuru" çipiyle temsil ediliyor (18.12);
  // burada kalınca iki menü öğesi aynı anda kızarıyordu.
  const isClubRouteActive =
    pathname?.startsWith("/kulubumuz") || pathname?.startsWith("/sponsorluk");

  return (
    <header
      className={`sticky top-0 z-40 w-full text-white transition-shadow duration-300 ${
        kucuk ? "shadow-[0_16px_40px_-24px_rgba(1,24,48,0.85)]" : ""
      }`}
    >
      {/* Cam zemin: üstte hafif saydam, kaydırınca koyulaşır */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 -z-10 bg-[var(--brand-navy)] backdrop-blur-xl transition-opacity duration-300 ${
          kucuk ? "opacity-[0.94]" : "opacity-[0.74]"
        }`}
      />
      {/* Üst kılcal: yalnızca kaydırınca belirir */}
      <span
        aria-hidden="true"
        className={`absolute inset-x-0 bottom-0.5 h-px bg-gradient-to-r from-transparent via-white/50 to-transparent transition-opacity duration-500 ${
          kucuk ? "opacity-100" : "opacity-0"
        }`}
      />
      {/* Marka kırmızısı alt şerit */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-[2.5px] bg-[var(--brand-red)]"
      />

      <div
        className={`max-w-7xl mx-auto px-3 sm:px-4 flex items-center justify-between gap-2 transition-[min-height,padding] duration-300 ${
          kucuk ? "min-h-[56px] py-1" : "min-h-16 py-2"
        }`}
      >
        <Link
          href="/"
          onClick={() => {
            setClubMenuOpen(false);
            setMobileMenuOpen(false);
          }}
          className="group flex items-center gap-2.5 shrink min-w-0"
        >
          <Image
            src="/logo-square.png"
            alt="Çorum İkbal Spor Kulübü Logosu"
            width={40}
            height={40}
            sizes="(min-width: 640px) 40px, 36px"
            priority
            className={`object-contain bg-white p-0.5 border border-white/25 shrink-0 shadow-2xs rounded-xl transition-transform duration-200 group-hover:scale-[1.06] group-hover:-rotate-2 ${
              kucuk ? "w-9 h-9" : "w-9 h-9 sm:w-10 sm:h-10"
            }`}
          />
          <div className="leading-tight min-w-0">
            <div className="text-xs sm:text-sm font-black tracking-tight truncate">
              ÇORUM İKBAL SPOR
            </div>
            <div
              className={`hidden sm:block text-[10px] font-bold text-white/60 tracking-wider uppercase whitespace-nowrap transition-opacity duration-300 ${
                kucuk ? "opacity-0" : "opacity-100"
              }`}
            >
              2026–2027 Kulüp Platformu
            </div>
          </div>
        </Link>

        <nav aria-label="Ana Menü" className="hidden lg:flex items-center gap-1">
          <div
            ref={menuRef}
            className="relative"
            onMouseEnter={() => setClubMenuOpen(true)}
            onMouseLeave={() => setClubMenuOpen(false)}
          >
            <button
              type="button"
              aria-label="Kulüp Menüsü"
              aria-expanded={clubMenuOpen}
              onClick={() => setClubMenuOpen((prev) => !prev)}
              className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap cursor-pointer select-none transition-colors ${
                isClubRouteActive
                  ? "bg-[var(--brand-red)] text-white"
                  : clubMenuOpen
                    ? "bg-white/10 text-white"
                    : "text-slate-100 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span>Kulüp</span>
              <ChevronDownIcon open={clubMenuOpen} />
            </button>

            {clubMenuOpen && (
              <div className="absolute left-0 pt-2 w-60 z-50">
                {/* 28.12: !bg-[#02274c]/95 yerine token — navbar zemini her iki
                    temada da --brand-navy (sabit #02274c), beyaz metinli cam
                    menü lacivertin üstünde yüzer; utility artık k-cam'ı
                    !important'sız kendi katmanından yener (birebir aynı boya). */}
                <div className="rounded-2xl k-cam bg-[var(--brand-navy)]/95 border-2 border-[var(--brand-red)] shadow-2xl p-2 space-y-1">
                  {/* 29.12: hover'da sol kenar şeridi (border-l-2) kalktı —
                      yuvarlak satırda tek kenar ihlali; zemin + kayma zaten
                      yeterli işaret (DESIGN.md §3). */}
                  {CLUB_DROPDOWN_ITEMS.map((item) => (
                    <Link
                      key={item.label}
                      href={item.href}
                      onClick={() => setClubMenuOpen(false)}
                      className="group flex items-center justify-between px-3.5 py-2.5 rounded-xl text-white hover:bg-[var(--brand-red)] transition-colors"
                    >
                      <div className="transition-transform duration-200 group-hover:translate-x-1.5">
                        <div className="text-sm font-extrabold text-white">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-slate-200/80 group-hover:text-white">
                          {item.hint}
                        </div>
                      </div>
                      <span className="text-xs font-black text-white/75 opacity-80 transition-transform duration-200 group-hover:translate-x-1 group-hover:opacity-100">
                        →
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>

          {MAIN_NAV_ITEMS.map((item) => {
            const active = pathname?.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition-colors ${
                  active
                    ? "bg-[var(--brand-red)] text-white"
                    : "text-slate-100 hover:bg-white/10 hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden md:flex items-center gap-2 shrink-0">
          <ThemeSwitch theme={theme} onToggle={handleToggleTheme} />
          <Link
            href="/admin"
            className="inline-flex px-3.5 py-2 rounded-xl bg-white/12 hover:bg-white/25 border border-white/25 text-white text-xs font-extrabold whitespace-nowrap transition"
          >
            Yönetim
          </Link>
          <Link
            href="/sporcu"
            className="inline-flex px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black whitespace-nowrap shadow-xs transition"
          >
            {playerLoggedIn ? "Sporcu Paneli" : "Sporcu Girişi"}
          </Link>
        </div>

        <div className="flex md:hidden items-center gap-1.5 shrink-0">
          <ThemeSwitch theme={theme} onToggle={handleToggleTheme} compact />
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Menüyü Aç/Kapat"
            aria-expanded={mobileMenuOpen}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/12 border border-white/20 text-xs font-black cursor-pointer transition hover:bg-white/20 active:bg-white/25 shrink-0 inline-flex items-center gap-1"
          >
            <span>{mobileMenuOpen ? "Kapat" : "Menü"}</span>
            <ChevronDownIcon open={mobileMenuOpen} />
          </button>
        </div>
      </div>

      {/* Mobil menü: grid-rows hilesiyle saf CSS aç/kapa (framer yok) */}
      <div
        aria-hidden={!mobileMenuOpen || undefined}
        className={`md:hidden grid transition-[grid-template-rows,visibility] duration-300 ease-out ${
          mobileMenuOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr] invisible"
        }`}
      >
        <div className="overflow-hidden">
          <div className="px-3 sm:px-4 py-3 space-y-2 bg-[var(--brand-navy)]/95 backdrop-blur-xl border-b border-[var(--brand-red)]">
            <div>
              <button
                type="button"
                onClick={() => setMobileClubOpen((prev) => !prev)}
                aria-expanded={mobileClubOpen}
                className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 active:bg-white/20 text-xs font-extrabold text-white flex items-center justify-between cursor-pointer transition-colors"
              >
                <span>Kulüp</span>
                <ChevronDownIcon open={mobileClubOpen} />
              </button>
              <div
                aria-hidden={!mobileClubOpen || undefined}
                className={`grid transition-[grid-template-rows,visibility] duration-300 ease-out ${
                  mobileClubOpen
                    ? "grid-rows-[1fr]"
                    : "grid-rows-[0fr] invisible"
                }`}
              >
                <div className="overflow-hidden">
                  <div className="pl-2 pt-1 space-y-1">
                    {CLUB_DROPDOWN_ITEMS.map((item) => (
                      <Link
                        key={item.label}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className="group flex items-center justify-between px-3.5 py-2 rounded-xl text-xs font-extrabold text-white hover:bg-[var(--brand-red)] transition-colors"
                      >
                        <span className="transition-transform duration-200 group-hover:translate-x-1.5">
                          {item.label}
                        </span>
                        <span className="text-white/75">→</span>
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-1 border-t border-white/15 grid grid-cols-2 gap-1.5">
              {MAIN_NAV_ITEMS.map((item) => {
                const active = pathname?.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={`relative min-h-[40px] flex items-center justify-center px-3 py-2 rounded-xl text-xs font-extrabold transition ${
                      active
                        ? "bg-[var(--brand-red)] text-white"
                        : "bg-white/10 text-slate-100 hover:bg-white/15"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </div>

            <div className="pt-2 border-t border-white/15 grid grid-cols-2 gap-2">
              <Link
                href="/admin"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[42px] flex items-center justify-center py-2.5 px-3 rounded-xl bg-white/12 border border-white/20 text-white text-center text-xs font-extrabold"
              >
                Yönetim Paneli
              </Link>
              <Link
                href="/sporcu"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[42px] flex items-center justify-center py-2.5 px-3 rounded-xl bg-amber-400 text-slate-950 text-center text-xs font-black"
              >
                {playerLoggedIn ? "Sporcu Paneli" : "Sporcu Girişi"}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
