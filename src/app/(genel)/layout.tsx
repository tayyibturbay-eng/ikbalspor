import React from "react";
import { Anton } from "next/font/google";
import { Navbar } from "@/components/ikbal/Navbar";
import { ClubFooter } from "@/components/ikbal/ClubFooter";
import { KulupGenelKapsayici } from "@/components/ikbal/KulupGenelKapsayici";

const anton = Anton({
  weight: "400",
  subsets: ["latin", "latin-ext"],
  variable: "--font-club-display",
  display: "swap",
});

/**
 * Tema erken okunur: koyu tercih, sayfa boyamadan önce html üzerine
 * yazılır — açılışta açık tema parlaması (FOUC) olmaz. Navbar ile
 * aynı anahtar/sınıf sözleşmesini kullanır (data-theme + .dark).
 */
const TEMA_HAZIRLIK_SCRIPTI = `(function(){try{var t=localStorage.getItem('ikbalspor_theme');if(t==='dark'){var d=document.documentElement;d.setAttribute('data-theme','dark');d.classList.add('dark');}}catch(e){}})();`;

export default function GenelLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className={`${anton.variable} flex min-h-screen flex-col`}>
      <script dangerouslySetInnerHTML={{ __html: TEMA_HAZIRLIK_SCRIPTI }} />
      <a
        href="#icerik"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-xl focus:bg-[var(--brand-navy)] focus:px-4 focus:py-2.5 focus:text-xs focus:font-black focus:text-white focus:shadow-xl"
      >
        İçeriğe geç
      </a>
      {/* Scroll ilerleme çubuğu — saf CSS (animation-timeline: scroll()).
          Desteklemeyen tarayıcıda görünmez; JS maliyeti sıfır. */}
      <span aria-hidden="true" className="k-scroll-ilerleme" />
      <Navbar />
      <main id="icerik" className="w-full flex-1">
        <KulupGenelKapsayici>{children}</KulupGenelKapsayici>
      </main>
      <ClubFooter />
    </div>
  );
}
