"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { Iskelet, Vitrin } from "@/components/ikbal/Motion";
import { SponsorsStrip } from "@/components/ikbal/SponsorsStrip";
import { createClient } from "@/lib/supabase/client";
import { EASE } from "@/lib/motion";
import SmartImage from "@/components/ui/SmartImage";

const supabase = createClient();

export interface SponsorRow {
  id: string;
  title: string;
  company_name?: string | null;
  logo_url?: string | null;
  description?: string | null;
  link_url?: string | null;
  display_order?: number | null;
}

const BOS_KUTULAR = [
  {
    rol: "ANA SPONSOR",
    ikon: "🏟️",
    ipucu: "Forma göğüs reklamı ve stat kimliği",
  },
  {
    rol: "FORMA SPONSORU",
    ikon: "👕",
    ipucu: "Mağaza ve deplasman forma setleri",
  },
  {
    rol: "ANTRENMAN MALZEMELERİ",
    ikon: "⚽",
    ipucu: "Top, yelek, koni ve antrenman ekipmanları",
  },
  {
    rol: "TESİS & LOJİSTİK DESTEK",
    ikon: "🚌",
    ipucu: "Saha bakımı, deplasman ulaştırımı",
  },
  {
    rol: "GENÇ TAKIMLAR DESTEK PAKETİ",
    ikon: "⭐",
    ipucu: "Minikler–U17 altyapı malzeme fonu",
  },
] as const;

function SponsorCard({
  sponsor,
  index,
  onevend,
}: {
  sponsor: SponsorRow;
  index: number;
  onevend: boolean;
}) {
  return (
    <motion.div
      initial={onevend ? false : { opacity: 0, y: 14 }}
      whileInView={onevend ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{
        duration: 0.38,
        ease: EASE.yumusak,
        delay: Math.min(index, 6) * 0.06,
      }}
      whileHover={onevend ? undefined : { y: -4 }}
      className="k-artik p-5 sm:p-6 space-y-3 flex flex-col border-t-4 border-t-[var(--brand-red)]"
    >
      <span className="k-koz text-[10px] block">{sponsor.title}</span>

      <div className="h-20 rounded-2xl bg-white border border-[var(--border-subtle)] flex items-center justify-center p-3 overflow-hidden">
        {sponsor.logo_url ? (
          <SmartImage
            src={sponsor.logo_url}
            alt={sponsor.company_name || sponsor.title}
            width={320}
            height={80}
            sizes="(min-width: 1024px) 320px, 45vw"
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="text-[11px] font-bold text-[var(--text-muted)]">
            Logo bekleniyor
          </span>
        )}
      </div>

      <h3 className="k-posta text-base sm:text-lg text-[var(--text-primary)] leading-tight">
        {sponsor.company_name || "—"}
      </h3>
      {sponsor.description && (
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          {sponsor.description}
        </p>
      )}

      {sponsor.link_url && (
        <a
          href={sponsor.link_url}
          target="_blank"
          rel="noreferrer"
          className="mt-auto inline-flex items-center gap-1 text-xs font-extrabold text-[var(--brand-ink)] hover:underline w-fit"
        >
          Web sitesini ziyaret et →
        </a>
      )}
    </motion.div>
  );
}

function BosSponsorKutusu({
  kutu,
  index,
  onevend,
}: {
  kutu: (typeof BOS_KUTULAR)[number];
  index: number;
  onevend: boolean;
}) {
  return (
    <motion.div
      initial={onevend ? false : { opacity: 0, y: 14 }}
      whileInView={onevend ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{
        duration: 0.38,
        ease: EASE.yumusak,
        delay: Math.min(index, 6) * 0.06,
      }}
      whileHover={onevend ? undefined : { y: -4 }}
      className="k-artik p-5 sm:p-6 space-y-3 flex flex-col border border-dashed border-[var(--border-strong)] bg-transparent"
    >
      <span className="k-koz text-[10px] block">{kutu.rol}</span>

      <div className="h-20 rounded-2xl border-2 border-dashed border-[var(--border-strong)] flex flex-col items-center justify-center gap-1 bg-[var(--bg-subtle)]">
        <span className="text-2xl leading-none" aria-hidden="true">
          {kutu.ikon}
        </span>
        <span className="text-[10px] font-bold text-[var(--text-muted)]">
          Sponsor logosu buraya gelecek
        </span>
      </div>

      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
        {kutu.ipucu}
      </p>
    </motion.div>
  );
}

/**
 * SPONSORLUK GÖRÜNÜMÜ. Sponsor listesi sunucudan gelir (page.tsx →
 * unstable_cache + revalidate); istemci yalnız sunucu çekimi başarısızsa
 * kendi başına çeker (eski yol).
 */
export default function SponsorlukView({
  initial,
}: {
  initial?: SponsorRow[] | null;
}) {
  const azaltilmis = useReducedMotion();
  const [sponsors, setSponsors] = useState<SponsorRow[]>(
    () => initial ?? []
  );
  const [loading, setLoading] = useState<boolean>(!initial);

  const fetchSponsors = useCallback(async () => {
    const { data } = await supabase
      .from("sponsors")
      .select(
        "id, title, company_name, logo_url, description, link_url, display_order"
      )
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (data) setSponsors(data as SponsorRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!initial) void fetchSponsors();
  }, [initial, fetchSponsors]);

  const doluKutular = BOS_KUTULAR.slice(
    Math.min(sponsors.length, BOS_KUTULAR.length)
  );

  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors space-y-8">
      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü • Büyük Aile"
        baslik="Sponsorluk & Destek"
        aciklama="Altyapısından A takımına kadar yeşil sahalarda Çorum'u temsil eden sporcularımızın güç aldığı değerli iş birlikleri. Forma göğüs reklamından malzeme desteğine kadar her katkı bu ailenin bir parçasıdır."
        sagIcerik={
          <Link
            href="/iletisim"
            className="k-buton k-buton--kirmizi !py-2.5 !px-4 !text-xs"
          >
            Sponsor Olmak İstiyorum →
          </Link>
        }
      />

      <div className="max-w-6xl w-full mx-auto space-y-8">
        <div>
          <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
            <div className="space-y-0.5">
              <span className="k-koz text-[10px] block">İŞ BİRLİĞİ KUTULARI</span>
              <h2 className="k-posta text-xl sm:text-2xl text-[var(--text-primary)]">
                Sponsorlarımız
              </h2>
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5].map((n) => (
                <Iskelet key={n} className="h-48 w-full" radius={20} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {sponsors.map((s, i) => (
                <SponsorCard
                  key={s.id}
                  sponsor={s}
                  index={i}
                  onevend={azaltilmis ?? false}
                />
              ))}
              {doluKutular.map((k, i) => (
                <BosSponsorKutusu
                  key={k.rol}
                  kutu={k}
                  index={sponsors.length + i}
                  onevend={azaltilmis ?? false}
                />
              ))}
            </div>
          )}

          {sponsors.length === 0 && (
            <p className="mt-4 text-[11px] font-semibold text-[var(--text-muted)]">
              Kutular yönetim panelindeki <strong>Sponsorlar</strong> bölümünden
              eklenen logolarla otomatik dolar.
            </p>
          )}
        </div>

        <Vitrin>
          <SponsorsStrip />
        </Vitrin>
      </div>
    </div>
  );
}