"use client";

import Link from "next/link";
import Image from "next/image";
import { KayitBandi } from "@/components/ikbal/KayitBandi";

const KULUP_LINKS = [
  { href: "/kulubumuz", label: "Kulübümüz" },
  { href: "/sponsorluk", label: "Sponsorluk" },
  { href: "/kayit", label: "Ön Kayıt" },
  { href: "/iletisim", label: "İletişim" },
] as const;

const SITE_LINKS = [
  { href: "/mac-merkezi", label: "Maç Merkezi" },
  { href: "/kadro-kur", label: "Kadro Kur" },
  { href: "/medya", label: "Medya" },
  { href: "/gizlilik-politikasi", label: "Gizlilik Politikası" },
  { href: "/hesap-silme", label: "Hesap Silme" },
] as const;

const PANEL_LINKS = [
  { href: "/sporcu", label: "Sporcu Girişi" },
  { href: "/admin", label: "Yönetim & Antrenör" },
] as const;

const SLOGAN_SERIDI = [
  "ALT YAPI",
  "DİSİPLİN",
  "SPOR AHLAKI",
  "TEK YÜREK",
  "ÇORUM İKBAL SPOR",
  "2026–2027 SEZONU",
] as const;

function FooterKolonu({
  baslik,
  linkler,
}: {
  baslik: string;
  linkler: ReadonlyArray<{ href: string; label: string }>;
}) {
  return (
    <div className="space-y-2.5">
      <div className="k-koz text-[10px] !text-amber-200/80">{baslik}</div>
      <ul className="space-y-1.5">
        {linkler.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className="k-altcizgi font-bold text-white/75 hover:text-amber-200 transition-colors"
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ClubFooter() {
  function enUsteCik() {
    // framer kullanılmıyor (layout bundle'ı temiz kalsın); reduced-motion
    // doğrudan sistem tercihinden okunur.
    const azaltilmis = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    window.scrollTo({
      top: 0,
      behavior: azaltilmis ? "auto" : "smooth",
    });
  }

  return (
    <footer className="k-sahne mt-8 text-white">
      <div className="border-b border-white/10 py-3 overflow-hidden">
        <KayitBandi
          ogeler={SLOGAN_SERIDI}
          sure={34}
          ariaLabel="Kulüp slogan şeridi"
          className="text-[11px] sm:text-xs font-black uppercase tracking-[0.3em] text-amber-200/80"
        />
      </div>

      {/* overflow-hidden: -right-8 filigran 390px genişlikte taşma yapmasın (18.12 ölçümü) */}
      <div className="relative overflow-hidden max-w-7xl mx-auto px-4 sm:px-6 pt-8 sm:pt-10 pb-6 space-y-6 sm:space-y-7">
        <Image
          src="/logo-square.png"
          alt=""
          aria-hidden="true"
          width={288}
          height={288}
          sizes="(min-width: 640px) 288px, 224px"
          className="pointer-events-none absolute -right-8 -bottom-10 w-56 sm:w-72 h-auto opacity-[0.06] select-none rotate-[-6deg]"
        />

        {/* Editoryal büyük logotip + azıcık daha yukarı alınmış gri konturlu alt katman */}
        <div className="relative overflow-hidden">
          <div className="relative grid">
            <div
              aria-hidden="true"
              className="col-start-1 row-start-1 k-buyukyazi leading-none whitespace-nowrap text-[clamp(2.25rem,9.5vw,8.5rem)] text-transparent select-none"
              style={{
                WebkitTextStroke: "1px rgba(255,255,255,0.32)",
              }}
            >
              İKBAL SPOR
            </div>
            <div
              aria-hidden="true"
              className="col-start-1 row-start-1 k-buyukyazi leading-none whitespace-nowrap text-[clamp(2.25rem,9.5vw,8.5rem)] select-none"
              style={{
                background:
                  "linear-gradient(100deg, #ffffff 30%, rgba(251,191,36,0.9) 55%, rgba(255,255,255,0.06) 80%)",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
                color: "transparent",
              }}
            >
              İKBAL SPOR
            </div>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none -mt-[0.68em] k-buyukyazi leading-none whitespace-nowrap text-[clamp(2.25rem,9.5vw,8.5rem)] text-transparent select-none"
            style={{
              WebkitTextStroke: "1px rgba(148, 163, 184, 0.55)",
            }}
          >
            İKBAL SPOR
          </div>

          <p className="sr-only">Çorum İkbal Spor Kulübü</p>
        </div>

        <div className="relative grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-6 lg:gap-8">
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center gap-3">
              <Image
                src="/logo.png"
                alt="Çorum İkbal Spor Kulübü"
                width={44}
                height={44}
                sizes="44px"
                className="w-11 h-11 rounded-xl bg-white p-1 object-contain border border-amber-300/40 shadow-lg"
              />
              <div>
                <div className="font-black text-sm tracking-tight text-white">
                  Çorum İkbal Spor Kulübü
                </div>
                <div className="text-[11px] font-bold text-amber-200">
                  Resmi Dijital Kulüp Portalı
                </div>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-white/70 max-w-sm">
              Altyapıdan A takıma disiplinli spor eğitimi ve modern kulüp
              yönetimi. 2026–2027 sezonu resmî dijital platformu.
            </p>
            <p className="text-[11px] text-white/50">
              Nazmi Avluca Spor Tesisi • Çorum
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-6">
            <FooterKolonu baslik="Kulüp" linkler={KULUP_LINKS} />
            <FooterKolonu baslik="Platform" linkler={SITE_LINKS} />
            <FooterKolonu baslik="Paneller" linkler={PANEL_LINKS} />
          </div>
        </div>

        <div className="relative pt-5 border-t border-white/12 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-white/60">
            <span>© 2026 Çorum İkbal Spor Kulübü — Tüm hakları saklıdır.</span>
            <span aria-hidden="true" className="text-white/25">
              |
            </span>
            <span className="font-mono text-[10px] uppercase tracking-wider">
              Mavi • Kırmızı
            </span>
          </div>

          <button
            type="button"
            onClick={enUsteCik}
            aria-label="Sayfanın en üstüne dön"
            className="group inline-flex items-center gap-2.5 px-4 py-2 rounded-full border border-white/25 bg-white/10 hover:bg-white/20 text-[11px] font-black uppercase tracking-wider text-white cursor-pointer transition-[transform,background-color] duration-200 hover:-translate-y-[3px] active:scale-95 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
          >
            En Üste
            <span
              aria-hidden="true"
              className="inline-flex w-5 h-5 items-center justify-center rounded-full bg-amber-300 text-slate-950 text-[11px] font-black transition-transform duration-300 group-hover:-translate-y-0.5"
            >
              ↑
            </span>
          </button>
        </div>
      </div>
    </footer>
  );
}