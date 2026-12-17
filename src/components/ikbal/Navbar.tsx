"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Variants,
} from "framer-motion";
import { ThemeSwitch } from "@/components/ikbal/ThemeSwitch";
import { EASE, SPRING } from "@/lib/motion";

const THEME_STORAGE_KEY = "ikbalspor_theme";

const CLUB_DROPDOWN_ITEMS = [
  {
    href: "/kulubumuz",
    label: "Kulübümüz",
    hint: "Tarihçe, vizyon ve künye",
  },
  {
    href: "/sponsorluk",
    label: "Sponsorluk",
    hint: "Kulüp sponsorları ve destek",
  },
] as const;

const MAIN_NAV_ITEMS = [
  { href: "/fikstur", label: "Fikstür" },
  { href: "/kadro-kur", label: "Kadro Kur" },
  { href: "/medya", label: "Medya" },
  { href: "/kayit", label: "Başvuru" },
  { href: "/iletisim", label: "İletişim" },
] as const;

const MOBIL_KAP: Variants = {
  kapali: {},
  acik: { transition: { staggerChildren: 0.045, delayChildren: 0.04 } },
};

const MOBIL_SATIR: Variants = {
  kapali: { opacity: 0, y: -8 },
  acik: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.3, ease: EASE.posta },
  },
};

function ChevronDownIcon({ open }: { open: boolean }) {
  return (
    <motion.svg
      width="14"
      height="14"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      animate={{ rotate: open ? 180 : 0 }}
      transition={SPRING.keskin}
      className="w-3.5 h-3.5 shrink-0"
    >
      <path d="M5 7.5L10 12.5L15 7.5" />
    </motion.svg>
  );
}

export function Navbar() {
  const pathname = usePathname();
  const azaltilmis = useReducedMotion();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [clubMenuOpen, setClubMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileClubOpen, setMobileClubOpen] = useState(false);
  const [playerLoggedIn, setPlayerLoggedIn] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [logoSrc, setLogoSrc] = useState("/logo.png");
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

  const isClubRouteActive =
    pathname?.startsWith("/kulubumuz") ||
    pathname?.startsWith("/kayit") ||
    pathname?.startsWith("/sponsorluk");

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
        className={`absolute inset-x-0 bottom-0.5 h-px bg-gradient-to-r from-transparent via-amber-200/70 to-transparent transition-opacity duration-500 ${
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
          <motion.img
            whileHover={azaltilmis ? undefined : { scale: 1.06, rotate: -2 }}
            transition={SPRING.keskin}
            src={logoSrc}
            alt="Çorum İkbal Spor Kulübü Logosu"
            decoding="sync"
            loading="eager"
            onError={() => {
              if (logoSrc !== "/logo-square.png") setLogoSrc("/logo-square.png");
            }}
            className={`object-contain bg-white p-0.5 border border-amber-300/40 shrink-0 shadow-2xs rounded-xl transition-[width,height] duration-300 ${
              kucuk ? "w-9 h-9 sm:w-9 sm:h-9" : "w-9 h-9 sm:w-10 sm:h-10"
            }`}
          />
          <div className="leading-tight min-w-0">
            <div className="text-xs sm:text-sm font-black tracking-tight truncate group-hover:text-amber-200 transition-colors">
              ÇORUM İKBAL SPOR
            </div>
            <div
              className={`hidden sm:block text-[10px] font-bold text-amber-200 tracking-wider uppercase whitespace-nowrap transition-opacity duration-300 ${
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
              className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap cursor-pointer select-none ${
                clubMenuOpen && !isClubRouteActive
                  ? "bg-white/10 text-amber-200"
                  : "text-slate-100 hover:bg-white/10 hover:text-amber-200"
              } transition-colors`}
            >
              {isClubRouteActive && (
                <motion.span
                  layoutId="nav-pil"
                  transition={SPRING.yumusak}
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-xl bg-[var(--brand-red)] border border-amber-300/40"
                />
              )}
              <span>Kulüp</span>
              <ChevronDownIcon open={clubMenuOpen} />
            </button>

            <AnimatePresence>
              {clubMenuOpen && (
                <motion.div
                  initial={azaltilmis ? false : { opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={azaltilmis ? undefined : { opacity: 0, y: 6, scale: 0.98 }}
                  transition={SPRING.yumusak}
                  className="absolute left-0 pt-2 w-60 z-50"
                >
                  <div className="rounded-2xl k-cam !bg-[#0b2545]/95 border-2 border-[var(--brand-red)] shadow-2xl p-2 space-y-1">
                    {CLUB_DROPDOWN_ITEMS.map((item) => (
                      <Link
                        key={item.label}
                        href={item.href}
                        onClick={() => setClubMenuOpen(false)}
                        className="group flex items-center justify-between px-3.5 py-2.5 rounded-xl text-white border-l-2 border-transparent hover:border-amber-300 hover:bg-[var(--brand-red)] transition-colors"
                      >
                        <div className="transition-transform duration-200 group-hover:translate-x-1.5">
                          <div className="text-sm font-extrabold text-white group-hover:text-amber-100">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-slate-200/80 group-hover:text-white">
                            {item.hint}
                          </div>
                        </div>
                        <span className="text-xs font-black text-amber-300 opacity-80 transition-transform duration-200 group-hover:translate-x-1 group-hover:opacity-100">
                          →
                        </span>
                      </Link>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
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
                    ? "text-amber-100"
                    : "text-slate-100 hover:bg-white/10 hover:text-amber-200"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="nav-pil"
                    transition={SPRING.yumusak}
                    aria-hidden="true"
                    className="absolute inset-0 -z-10 rounded-xl bg-[var(--brand-red)] border border-amber-300/40"
                  />
                )}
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
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/12 border border-white/20 text-xs font-black cursor-pointer transition hover:bg-white/20 shrink-0 inline-flex items-center gap-1"
          >
            <span>{mobileMenuOpen ? "Kapat" : "Menü"}</span>
            <ChevronDownIcon open={mobileMenuOpen} />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {mobileMenuOpen && (
          <motion.div
            initial={azaltilmis ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={azaltilmis ? undefined : { opacity: 0, height: 0 }}
            transition={{ duration: 0.28, ease: EASE.yumusak }}
            className="md:hidden overflow-hidden border-b border-[var(--brand-red)]"
          >
            <motion.div
              variants={MOBIL_KAP}
              initial={azaltilmis ? false : "kapali"}
              animate="acik"
              className="px-3 sm:px-4 py-3 space-y-2 bg-[var(--brand-navy)]/95 backdrop-blur-xl"
            >
              <motion.div variants={MOBIL_SATIR}>
                <button
                  type="button"
                  onClick={() => setMobileClubOpen((prev) => !prev)}
                  aria-expanded={mobileClubOpen}
                  className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 text-xs font-extrabold text-white flex items-center justify-between cursor-pointer"
                >
                  <span>Kulüp</span>
                  <ChevronDownIcon open={mobileClubOpen} />
                </button>
                <AnimatePresence initial={false}>
                  {mobileClubOpen && (
                    <motion.div
                      initial={azaltilmis ? false : { opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={azaltilmis ? undefined : { opacity: 0, height: 0 }}
                      className="overflow-hidden pl-2 pt-1 space-y-1"
                    >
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
                          <span className="text-amber-300">→</span>
                        </Link>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>

              <motion.div
                variants={MOBIL_SATIR}
                className="pt-1 border-t border-white/15 grid grid-cols-2 gap-1.5"
              >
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
                          ? "bg-[var(--brand-red)] text-amber-100"
                          : "bg-white/10 text-slate-100 hover:bg-white/15"
                      }`}
                    >
                      {item.label}
                    </Link>
                  );
                })}
              </motion.div>

              <motion.div
                variants={MOBIL_SATIR}
                className="pt-2 border-t border-white/15 grid grid-cols-2 gap-2"
              >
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
              </motion.div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
