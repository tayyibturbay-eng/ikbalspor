"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { Sira, SiraOgesi, Vitrin } from "@/components/ikbal/Motion";
import { SPRING } from "@/lib/motion";

/* Token'ların VİTRİN değerleri — buradaki hex'ler bilinçli sabit:
   --brand-navy / --brand-red değişirse BURASI da güncellenmeli
   (getComputedStyle pahalılığına girilmedi, tek yorumlu sözleşme yeterli). */
const CLUB_COLORS = [
  { name: "İkbal Mavisi", hex: "#02274c" },
  { name: "İkbal Kırmızısı", hex: "#a60514" },
] as const;

const CARBON_WEAVE_STYLE: React.CSSProperties = {
  backgroundColor: "var(--stage-weave-bg)",
  backgroundImage: [
    "radial-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 0)",
    "radial-gradient(rgba(255, 255, 255, 0.06) 1px, transparent 0)",
    "linear-gradient(45deg, rgba(166, 5, 20, 0.14) 25%, transparent 25%)",
    "linear-gradient(-45deg, rgba(2, 39, 76, 0.45) 25%, transparent 25%)",
  ].join(", "),
  backgroundSize: "12px 12px, 12px 12px, 24px 24px, 24px 24px",
  backgroundPosition: "0 0, 6px 6px, 0 0, 12px 12px",
};

export default function ClubAboutPage() {
  const azaltilmis = useReducedMotion();

  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors space-y-8">
      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü • Kurumsal Kimlik"
        baslik="Kulübümüz"
        aciklama="Altyapıdan A takıma uzanan disiplinli futbol eğitimi, spor ahlakı ve modern kulüp yönetimiyle Çorum'da genç sporcular yetiştiren kulübümüzün tarihçesi, vizyonu ve künyesi."
      />

      <div className="max-w-6xl w-full mx-auto space-y-8">
        <Vitrin>
          <section className="k-artik p-6 sm:p-8 space-y-4">
            <span className="k-koz text-[10px] !text-[var(--brand-red-text)] block">
              KULÜP TARİHÇESİ
            </span>
            <h2 className="k-posta text-2xl text-[var(--text-primary)]">
              Sahadaki Mücadele ve Altyapı Kültürü
            </h2>
            <p className="k-govde text-xs sm:text-sm">
              Çorum İkbal Spor Kulübü, genç yeteneklerin güvenli, planlı ve
              gelişim odaklı bir ortamda spor yapabilmesi amacıyla kurulmuştur.
              Minikler ve alt yaş gruplarından Süper Amatör Lig seviyesine kadar
              uzanan yapımızda her sporcunun teknik, taktik ve fiziksel
              gelişimi bireysel takip ile desteklenir.
            </p>
            <p className="k-govde text-xs sm:text-sm">
              Mavi ve kırmızı renklerimiz; kurumsal kararlılığı,
              saha tutkusunu ve gelişim ışığını temsil eder. Sitemiz üzerinden
              fikstür, duyuru, kadro planlama ve
              iletişim süreçlerini şeffaf ve erişilebilir biçimde yönetiriz.
            </p>
          </section>
        </Vitrin>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <Vitrin className="h-full">
            <motion.div
              whileHover={azaltilmis ? undefined : { y: -3, scale: 1.01 }}
              transition={SPRING.yumusak}
              className="k-artik border-t-4 border-t-[var(--brand-navy)] p-6 sm:p-7 h-full flex flex-col justify-between space-y-3"
            >
              <div className="space-y-3">
                <span className="k-koz text-[10px] !text-[var(--brand-ink)] block">
                  VİZYONUMUZ
                </span>
                <h3 className="k-posta text-xl sm:text-2xl text-[var(--text-primary)]">
                  Sürdürülebilir Altyapı &amp; Örnek Kulüp Yapısı
                </h3>
                <p className="k-govde text-xs sm:text-sm">
                  Bölgesel ve ulusal düzeyde kendi oyuncusunu yetiştiren, spor
                  bilimi ve güncel dijital araçları saha kültürüyle birleştiren,
                  ailelerin güvenle tercih ettiği örnek bir spor kulübü olmak.
                </p>
              </div>
            </motion.div>
          </Vitrin>

          <Vitrin className="h-full" delay={0.05}>
            <motion.div
              whileHover={azaltilmis ? undefined : { y: -3, scale: 1.01 }}
              transition={SPRING.yumusak}
              className="k-artik border-t-4 border-t-[var(--brand-red)] p-6 sm:p-7 h-full flex flex-col justify-between space-y-3"
            >
              <div className="space-y-3">
                <span className="k-koz text-[10px] !text-[var(--brand-red-text)] block">
                  MİSYONUMUZ
                </span>
                <h3 className="k-posta text-xl sm:text-2xl text-[var(--text-primary)]">
                  Disiplinli Eğitim, Fair-Play ve Bireysel Gelişim
                </h3>
                <p className="k-govde text-xs sm:text-sm">
                  Her yaştan sporcuya yaş grubuna uygun antrenman programları,
                  sportmenlik bilinci, takım çalışması ve sağlıklı yaşam
                  alışkanlıkları kazandırarak hem sahada hem hayatta güçlü bireyler
                  yetiştirmek.
                </p>
              </div>
            </motion.div>
          </Vitrin>
        </div>

        <Vitrin>
          <section className="k-artik p-6 sm:p-8 space-y-5">
            <div className="space-y-1">
              <span className="k-koz text-[10px] !text-[var(--brand-red-text)] block">
                RESMİ BİLGİLER
              </span>
              <h2 className="k-posta text-2xl text-[var(--text-primary)]">
                Kulüp Künyesi
              </h2>
            </div>

            <Sira className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 items-stretch">
              <SiraOgesi className="h-full">
                <motion.div
                  whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                  transition={SPRING.yumusak}
                  className="k-artik--yumusuk rounded-2xl border p-4 space-y-1 h-full"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Kulübün Adı
                  </div>
                  <div className="text-sm font-black text-[var(--text-primary)]">
                    Çorum İkbal Spor Kulübü
                  </div>
                </motion.div>
              </SiraOgesi>

              <SiraOgesi className="h-full">
                <motion.div
                  whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                  transition={SPRING.yumusak}
                  className="k-artik--yumusuk rounded-2xl border p-4 space-y-1 h-full"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Kuruluş Yılı
                  </div>
                  <div className="text-sm font-black text-[var(--text-primary)]">
                    2024
                  </div>
                </motion.div>
              </SiraOgesi>

              <SiraOgesi className="lg:row-span-2 h-full">
                <motion.div
                  whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                  transition={SPRING.yumusak}
                  className="k-artik--yumusuk rounded-2xl border p-4 h-full flex flex-col justify-between gap-3"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Renkler
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 flex-1 items-stretch">
                    {CLUB_COLORS.map((clr) => (
                      <div
                        key={clr.hex}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 flex flex-col justify-between gap-2"
                      >
                        <div
                          style={{ backgroundColor: clr.hex }}
                          className="h-12 w-full rounded-lg border border-black/15 shadow-2xs"
                        />
                        <div>
                          <div className="text-xs font-black text-[var(--text-primary)]">
                            {clr.hex}
                          </div>
                          <div className="text-[10px] font-bold text-[var(--text-secondary)]">
                            {clr.name}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.div>
              </SiraOgesi>

              <SiraOgesi className="h-full">
                <motion.div
                  whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                  transition={SPRING.yumusak}
                  className="k-artik--yumusuk rounded-2xl border p-4 space-y-1 h-full"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Başkan
                  </div>
                  <div className="text-sm font-black text-[var(--text-primary)]">
                    Kulüp Yönetimi
                  </div>
                </motion.div>
              </SiraOgesi>

              <SiraOgesi className="h-full">
                <motion.div
                  whileHover={azaltilmis ? undefined : { y: -2, scale: 1.01 }}
                  transition={SPRING.yumusak}
                  className="k-artik--yumusuk rounded-2xl border p-4 space-y-1 h-full"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Stadı
                  </div>
                  <div className="text-sm font-black text-[var(--text-primary)]">
                    Nazmi Avluca Spor Tesisi / Çorum
                  </div>
                </motion.div>
              </SiraOgesi>
            </Sira>
          </section>
        </Vitrin>

        <Vitrin>
          <figure
            style={CARBON_WEAVE_STYLE}
            className="relative overflow-hidden mx-auto m-0 max-w-4xl rounded-3xl px-6 py-12 sm:px-10 sm:py-16 text-center text-white border border-white/15 border-t-4 border-t-[var(--brand-red)] shadow-xl"
          >
            <div className="relative z-10">
              <span
                className="mx-auto mb-3 block font-sans text-7xl leading-[0.6] text-amber-300 select-none"
                aria-hidden="true"
              >
                “
              </span>
              <blockquote className="m-0">
                <p className="k-posta m-0 text-balance text-xl sm:text-3xl leading-[1.25] tracking-tight text-white">
                  Bizler sadece başarılı değil, örnek birer sporcu yetiştirmeyi
                  hedefliyoruz.
                </p>
              </blockquote>
              <figcaption className="mt-7 flex flex-col items-center gap-1">
                <span
                  className="h-0.5 w-12 rounded-full bg-amber-300"
                  aria-hidden="true"
                />
                <span className="mt-3 block text-sm sm:text-base font-black text-amber-200">
                  Çorum İkbal Spor Kulübü
                </span>
                <span className="block font-mono text-[11px] uppercase tracking-wider text-slate-300">
                  Kulüp Yönetimi &amp; Altyapı Vizyonu
                </span>
              </figcaption>
            </div>
          </figure>
        </Vitrin>
      </div>
    </div>
  );
}