"use client";

import Image from "next/image";
import { Suspense, useCallback, useEffect, use, useMemo, useState } from "react";
import { Iskelet, Vitrin } from "@/components/ikbal/Motion";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { sbAsync } from "@/lib/supabase/lazy";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
import {
  fetchFixtureData,
  type FixtureData,
  type FixtureRow,
  type MatchScoreRow,
} from "@/lib/fixture-data";
import { resolveTeamLogoUrl } from "@/lib/team-logo-matcher";
import { yasGrubuKumesi } from "@/lib/club-sync";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import {
  puanDurumuGruplari,
  puanLigEtiketi,
  type PuanMaaci,
} from "@/lib/puan-durumu";

function formatDateTR(raw?: string | null, timeStr?: string | null): string {
  if (!raw) return "Tarih belirtilmedi";
  const dateOnly = raw.slice(0, 10);
  const parts = dateOnly.split("-");
  const formatted =
    parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : dateOnly;
  const cleanTime = (timeStr || "").slice(0, 5);
  return cleanTime ? `${formatted} • ${cleanTime}` : formatted;
}

/** Tek kaynak: puan-durumu kütüphanesindeki lig kovası etiketi. */
function normalizeGroupLabel(raw?: string | null): string {
  return puanLigEtiketi(raw);
}

/**
 * Satır MAÇ satırı mı? Etkinlik/görev satırları fikstür listesinde ve puan
 * durumunda yeri yok. Boş task_type eski kayıt → maç sayılır (web'in
 * AnaSayfaFikstur.isMatchTask / mobil club-utils.maçGöreviMi kararıyla birebir).
 */
function macSatiriMi(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

function parseMatchSides(row: FixtureRow): { home: string; away: string } {
  const explicitHome = (row.home_team || "").trim();
  const explicitAway = (row.away_team || "").trim();
  if (explicitHome && explicitAway) {
    return { home: explicitHome, away: explicitAway };
  }

  const rawTitle = (row.title || row.opponent || "").trim();
  if (rawTitle) {
    const parts = rawTitle
      .split(/\s*(?:\bvs\.?\b|[-–—])\s*/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      return {
        home: explicitHome || parts[0],
        away: explicitAway || parts[1],
      };
    }
  }

  return {
    home: explicitHome || "Çorum İkbal Spor",
    away: explicitAway || rawTitle || "Rakip Takım",
  };
}

function makeTeamCode(name: string): string {
  const cleaned = name
    .replace(/\b(Çorum|Spor|Kulübü|SK|FK|Gençlik|Belediye|Bld\.?|U\d+)\b/gi, "")
    .trim();
  const base = cleaned || name;
  const words = base.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1].slice(0, 2)).toUpperCase();
  }
  return base.slice(0, 3).toUpperCase();
}

function TeamLogoBadge({
  teamName,
  logoUrl,
  boyut = 28,
}: {
  teamName: string;
  logoUrl: string | null;
  /** Piksel boyutu — maç kartları 38 kullanır (Maç Merkezi, 18.12). */
  boyut?: number;
}) {
  if (logoUrl) {
    return (
      <Image
        src={logoUrl}
        alt={teamName}
        width={boyut}
        height={boyut}
        sizes={`${boyut}px`}
        style={{ width: boyut, height: boyut }}
        className="rounded-lg object-contain bg-white border border-[var(--border-subtle)] p-0.5 shrink-0"
      />
    );
  }
  return (
    <span
      aria-label={teamName}
      title={teamName}
      style={{ width: boyut, height: boyut }}
      className={`rounded-lg bg-[var(--brand-navy-soft)] border border-[var(--border-subtle)] text-[var(--brand-ink)] font-black inline-flex items-center justify-center shrink-0 ${
        boyut >= 36 ? "text-xs" : "text-[10px]"
      }`}
    >
      {makeTeamCode(teamName)}
    </span>
  );
}

/** event_date + match_time metinlerini Date'e çevirir. TRT sabit +03:00 ile
 *  eklenir: Vercel UTC'de çalışıyor; "yerel" parse sunucuyu 3 saat kaydırırdı.
 *  Geçersizse null. */
function parseMatchDate(date?: string | null, time?: string | null): Date | null {
  if (!date) return null;
  const d = String(date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = (time || "").slice(0, 5);
  const hh = /^\d{1,2}:\d{2}$/.test(t) ? t.padStart(5, "0") : "00:00";
  const dt = new Date(`${d}T${hh}:00+03:00`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Geri sayım (GÜN/SA/DK/SN) — TS ana sayfa kartının İkbal uyarlaması.
 * Yalnız en yakın maç kartına mount olur; 1 sn'lik interval bileşenle birlikte
 * sökülür, kartın geri kalanı (ör. skorlu satırlar) tick'ten etkilenmez.
 */
function GeriSayim({ hedef }: { hedef: Date }) {
  const hedefMs = hedef.getTime();
  // null = henüz mount olmadı. Date.now() İLK renderda basılırsa SSR (UTC
  // sunucu) ile hidrasyon (kullanıcı saati) farklı sayılar üretir → React
  // hydration hatası. İki taraf da önce aynı "--" iskeletini basar (18.12).
  const [kalan, setKalan] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setKalan(hedefMs - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [hedefMs]);
  const sablon = (degerler: string[]) => (
    <div className="flex items-center gap-1.5 sm:gap-2.5" aria-hidden={kalan === null}>
      {[
        [degerler[0], "GÜN"],
        [degerler[1], "SA"],
        [degerler[2], "DK"],
        [degerler[3], "SN"],
      ].map(([deger, etiket]) => (
        <span key={etiket} className="flex flex-col items-center leading-none">
          <span className="k-sayi text-lg sm:text-2xl font-black text-[var(--brand-ink)]">
            {deger}
          </span>
          <span className="mt-1 text-[8px] font-black uppercase tracking-wider text-[var(--text-muted)]">
            {etiket}
          </span>
        </span>
      ))}
    </div>
  );
  if (kalan === null) return sablon(["--", "--", "--", "--"]);
  if (kalan <= 0) {
    return (
      <span className="text-xs font-black text-[var(--brand-red-text)]">MAÇ BAŞLADI</span>
    );
  }
  const totalSn = Math.floor(kalan / 1000);
  return sablon([
    String(Math.floor(totalSn / 86400)),
    String(Math.floor((totalSn % 86400) / 3600)).padStart(2, "0"),
    String(Math.floor((totalSn % 3600) / 60)).padStart(2, "0"),
    String(totalSn % 60).padStart(2, "0"),
  ]);
}

/**
 * Fikstür/Sonuçlar kartı (TS satır düzeni): solda turnuva+hafta+tarih+saha,
 * ortada logolar; merkezde seçili maç gelecekteyse geri sayım, skor varsa
 * skor, yoksa maç saati. `countdown` = TS'deki "seçili satır" bayrağı: kartı
 * boyar VE tarihi gelecekteyse geri sayımı başlatır (geçmiş tarihli seçili
 * kart saymaz — skor/saat görünür). `onClick` dokunma-veya-klavye seçimi.
 */
function MacKarti({
  m,
  skorSatiri,
  logosu,
  countdown,
  onClick,
}: {
  m: FixtureRow;
  skorSatiri?: MatchScoreRow | null;
  logosu: Map<string, string | null>;
  countdown: boolean;
  onClick?: () => void;
}) {
  const { home, away } = parseMatchSides(m);
  const evGol = skorSatiri?.home_goals ?? m.home_goals;
  const depGol = skorSatiri?.away_goals ?? m.away_goals;
  const skorVar =
    evGol !== null && evGol !== undefined && depGol !== null && depGol !== undefined;
  const skorMetni = skorVar ? `${evGol} - ${depGol}` : (m.score || "").trim();
  const hedef = countdown ? parseMatchDate(m.event_date, m.match_time) : null;
  const sayilir = hedef !== null && hedef.getTime() > Date.now();
  const saat = (m.match_time || "").slice(0, 5);
  const haftaNum = (() => {
    const w = Number(m.week);
    return Number.isFinite(w) && w > 0 ? w : null;
  })();
  const evLogo = logosu.get(home) ?? null;
  const deplasmanLogo = logosu.get(away) ?? null;

  return (
    <article
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      /* 29.12: tıklanabilir maç kartı düz "renk değişimi"nden ortak
         etkileşimli yüzey diline (k-kart: 3px kalkış + gölge + çerçeve
         koyulaşması) taşındı — yüzeyin tıklanabilir olduğu artık hareketle
         de söyleniyor. */
      className={`k-kart k-artik rounded-2xl p-4 sm:p-5 ${
        countdown ? "border-[var(--brand-navy)] bg-[var(--brand-navy-soft)]" : ""
      }${onClick ? " cursor-pointer" : ""}`}
    >
      <div className="flex flex-col xl:flex-row xl:items-center gap-4">
        <div className="xl:w-52 shrink-0 min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex px-2 py-0.5 rounded-md bg-[var(--brand-red)] text-white text-[10px] font-black">
              {normalizeGroupLabel(m.age_group)}
            </span>
            {haftaNum !== null ? (
              <span className="k-koz text-[9px] !text-[var(--text-muted)]">
                Hafta {haftaNum}
              </span>
            ) : null}
          </div>
          <div className="text-[11px] font-bold text-[var(--text-secondary)]">
            {formatDateTR(m.event_date, null)}
          </div>
          <div className="flex items-center gap-1 text-[11px] font-bold text-[var(--text-muted)] min-w-0">
            <svg
              className="w-3 h-3 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              aria-hidden="true"
            >
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0Z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            <span className="truncate">{m.location || "Saha belirtilmedi"}</span>
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center gap-3 sm:gap-8 min-w-0">
          <div className="flex-1 min-w-0 sm:flex-none sm:w-36 flex flex-col items-center gap-1.5">
            <TeamLogoBadge teamName={home} logoUrl={evLogo} boyut={38} />
            <span
              title={home}
              className="text-[11px] font-extrabold text-[var(--text-primary)] text-center truncate w-full"
            >
              {home}
            </span>
          </div>
          <div className="shrink-0 flex flex-col items-center min-w-[6.5rem] sm:min-w-[7.5rem]">
            {hedef && sayilir ? (
              <GeriSayim hedef={hedef} />
            ) : skorMetni ? (
              <>
                <span className="k-sayi text-xl sm:text-2xl font-black text-[var(--text-primary)]">
                  {skorMetni}
                </span>
                <span className="k-koz text-[8px] !text-[var(--text-muted)] mt-1">
                  MAÇ SONUCU
                </span>
              </>
            ) : (
              <>
                <span className="k-sayi text-xl sm:text-2xl font-black text-[var(--brand-ink)]">
                  {saat || "--:--"}
                </span>
                <span className="k-koz text-[8px] !text-[var(--text-muted)] mt-1">
                  {saat ? "MAÇ SAATİ" : "SAAT AÇIKLANMADI"}
                </span>
              </>
            )}
          </div>
          <div className="flex-1 min-w-0 sm:flex-none sm:w-36 flex flex-col items-center gap-1.5">
            <TeamLogoBadge teamName={away} logoUrl={deplasmanLogo} boyut={38} />
            <span
              title={away}
              className="text-[11px] font-extrabold text-[var(--text-primary)] text-center truncate w-full"
            >
              {away}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

/**
 * MAÇ MERKEZİ KABUĞU (28.12 streaming). Sayfa artık Supabase'i BEKLEMİYOR:
 * page.tsx promise'i RSC'den geçirir, hero (SayfaBasligi) anında akar;
 * fikstür/sonuçlar/puan durumu ağacı Suspense sınırının içinde use() ile
 * çözülür (HomeView ile aynı desen). initial=null (sunucu çekimi patladı)
 * FiksturVerileri içindeki eski istemci yolunu çalıştırır.
 */
export default function FiksturView({
  initialPromise,
}: {
  initialPromise: Promise<FixtureData | null>;
}) {
  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors tabular-nums">
      {/* MAÇ MERKEZİ hero (18.12): özel lacivert gradyan bandı KALDIRILDI —
          kullanıcı "bu kutucuk diğer sayfalardan farklı bir temada, aynı hale
          getir" dedi. Artık tüm genel sayfaların kullandığı ortak <SayfaBasligi>
          (k-sahne teması, yuvarlak köşe, kırmızı çizgi) + onda gömülü breadcrumb. */}
      <div className="mb-6">
        <SayfaBasligi
          rozet="Skorbord • Fikstür • Puan Durumu"
          baslik="Maç Merkezi"
          aciklama="Tüm yaş gruplarının fikstürü, maç sonuçları ve puan durumu tek ekranda."
        />
      </div>
      <Suspense fallback={<FiksturIskeleti />}>
        <FiksturVerileri initialPromise={initialPromise} />
      </Suspense>
    </div>
  );
}

/** Sınır iskeleti: filtre çubuğu + iki kolon — gerçek yerleşimin silüeti. */
function FiksturIskeleti() {
  return (
    <>
      <div className="bg-[var(--bg-subtle)] border-b border-[var(--border-subtle)]">
        {/* 28.12 girinti ritmi: sayfa KulupGenelKapsayici içinde (px-4 sm:px-6);
            çubuğun kendi px-4'ü çift girinti yapıp filtre barını alt kolonlardan
            kaydırıyordu — düşürüldü (gerçek çubukla birebir aynı kalacak). */}
        <div className="max-w-6xl w-full mx-auto py-4 flex flex-wrap items-center gap-3">
          <Iskelet className="h-9 w-40" radius={12} />
          <Iskelet className="h-9 w-9" radius={12} />
          <Iskelet className="h-7 w-28 ml-auto" radius={12} />
        </div>
      </div>
      <Vitrin className="max-w-6xl w-full mx-auto py-8">
        <div className="grid xl:grid-cols-[minmax(0,1fr)_23rem] gap-6 items-start">
          <div className="space-y-4">
            <Iskelet className="h-6 w-40" radius={8} />
            {[1, 2, 3].map((n) => (
              <Iskelet key={n} className="h-24 w-full" radius={16} />
            ))}
          </div>
          <div className="k-artik p-4 sm:p-5 space-y-3">
            <Iskelet className="h-5 w-32" radius={8} />
            {[1, 2, 3, 4, 5].map((n) => (
              <Iskelet key={n} className="h-9 w-full" radius={12} />
            ))}
          </div>
        </div>
      </Vitrin>
    </>
  );
}

/**
 * FİKSTÜR GÖRÜNÜMÜ. İlk veri sunucudan gelir (page.tsx → unstable_cache;
 * use() ile bu sınırın içinde çözülür); realtime yalnız tasks_assignments +
 * match_results'e abonedir ve payload'ı doğrudan state'e işler. Tam
 * yeniden-çekme yalnız bağlantı kopunca.
 */
function FiksturVerileri({
  initialPromise,
}: {
  initialPromise: Promise<FixtureData | null>;
}) {
  // Sunucu sözü burada çözülür: çözülmeden önce yukarıdaki iskelet görünür.
  const initial = use(initialPromise);
  const [matches, setMatches] = useState<FixtureRow[]>(
    () => initial?.matches ?? []
  );
  const [scoresMap, setScoresMap] = useState<Record<string, MatchScoreRow>>(
    () => {
      const map: Record<string, MatchScoreRow> = {};
      for (const r of initial?.scores ?? []) {
        if (r.match_id) map[r.match_id] = r;
      }
      return map;
    }
  );
  // "" = OTOMATİK: veri gelince ilk lig çipi seçilir ("Tümü" çipi 17.12
  // talebiyle kaldırıldı — üstte lig seçimi zaten var, karışık liste kafa
  // karıştırıyordu).
  const [selectedGroup, setSelectedGroup] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(!initial);

  // Tam tazeleme (bağlantı kopması / sunucu ilk çekimi yok) — sunucuyla
  // aynı sayfalamalı sorgu modülden çağrılır.
  const reloadFixtures = useCallback(async () => {
    try {
      // supabase chunk'ı yalnız gerçekten gerektiğinde iner (HomeView deseni).
      const { matches: tumSatirlar, scores } = await fetchFixtureData(
        await sbAsync()
      );
      setMatches(tumSatirlar);
      const nextMap: Record<string, MatchScoreRow> = {};
      for (const r of scores) {
        if (r.match_id) nextMap[r.match_id] = r;
      }
      setScoresMap(nextMap);
    } finally {
      setLoading(false);
    }
  }, []);

  const applyFixtureEvents = useCallback(
    (events: ClubTableEvent[]) => {
      const taskUpserts = new Map<string, FixtureRow>();
      const taskRemoves = new Set<string>();
      const scoreUpserts = new Map<string, MatchScoreRow>();
      const scoreRemoves = new Set<string>();
      let fullReload = false;

      for (const e of events) {
        if (e.table === "tasks_assignments") {
          const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as FixtureRow;
          if (!row?.id) {
            fullReload = true;
            continue;
          }
          if (e.eventType === "DELETE") {
            taskRemoves.add(row.id);
          } else {
            taskUpserts.set(row.id, row);
            taskRemoves.delete(row.id);
          }
        } else if (e.table === "match_results") {
          const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as MatchScoreRow;
          if (!row?.match_id) {
            fullReload = true;
            continue;
          }
          if (e.eventType === "DELETE") {
            scoreRemoves.add(row.match_id);
          } else {
            scoreUpserts.set(row.match_id, row);
            scoreRemoves.delete(row.match_id);
          }
        }
      }

      if (taskUpserts.size > 0 || taskRemoves.size > 0) {
        setMatches((prev) => {
          let next = taskRemoves.size
            ? prev.filter((m) => !taskRemoves.has(m.id))
            : prev.slice();
          for (const r of taskUpserts.values()) {
            const i = next.findIndex((m) => m.id === r.id);
            if (i >= 0) next[i] = r;
            else next.push(r);
          }
          next.sort((a, b) =>
            String(a.event_date || "").localeCompare(String(b.event_date || ""))
          );
          return next;
        });
      }

      if (scoreUpserts.size > 0 || scoreRemoves.size > 0) {
        setScoresMap((prev) => {
          const next = { ...prev };
          for (const k of scoreRemoves) delete next[k];
          for (const [k, v] of scoreUpserts) next[k] = v;
          return next;
        });
      }

      if (fullReload) void reloadFixtures();
    },
    [reloadFixtures]
  );

  // Sunucu initial'ı varsa abonelik (ve supabase chunk'ı) ilk boyadan/LCP
  // yolundan Sonra başlar (HomeView deseni, timeout en geç 3 sn).
  // PUAN DURUMU lig genelinin TÜM maçlarına muhtaç: tasks_assignments
  // şart. match_results skorları için abone eksikti; eklendi. Eski
  // subscribeClubLiveUpdates 5 tablonun 3'ünü (club_messages,
  // prayer_attendance, players) bu sayfa hiç kullanmıyordu.
  useEffect(() => {
    let beklemeId: number | undefined;
    let iptal = false;
    let unsubscribe: (() => void) | null = null;

    const aboneOl = () => {
      void sbAsync().then((supabase) => {
        if (iptal) return;
        unsubscribe = subscribeClubTables({
          supabase,
          tables: ["tasks_assignments", "match_results"],
          channelName: "fikstur-page-live",
          onEvents: applyFixtureEvents,
          onReload: () => {
            void reloadFixtures();
          },
        });
      });
    };

    if (!initial) {
      void reloadFixtures();
      aboneOl();
    } else if (typeof window.requestIdleCallback === "function") {
      beklemeId = window.requestIdleCallback(aboneOl, { timeout: 3000 });
    } else {
      beklemeId = window.setTimeout(aboneOl, 1200);
    }
    return () => {
      iptal = true;
      if (beklemeId !== undefined) {
        if (typeof window.cancelIdleCallback === "function") {
          window.cancelIdleCallback(beklemeId);
        } else {
          window.clearTimeout(beklemeId);
        }
      }
      unsubscribe?.();
    };
  }, [initial, reloadFixtures, applyFixtureEvents]);

  // FİKS TÜR LİSTESİ YALNIZ KULÜBÜMÜZÜN MAÇLARINI GÖSTERİR. Corumfit senkronu
  // lig genelinin tamamını yazar (puan durumu buna muhtaç); ikbalMacMi()
  // süzgeci listeyi 350+ satırdan ~50 İkbal maçına indirir. Etkinlik/görev
  // satırları maç olmadığı için bu listede hiç gösterilmez — puan durumu
  // hesabıysa aşağıda süzgeçSİZ tüm maçlarla çalışmaya devam eder.
  const ikbalMaclar = useMemo(
    () => matches.filter((m) => macSatiriMi(m.task_type) && ikbalMacMi(m)),
    [matches]
  );

  const ageGroups = useMemo(() => {
    const set = new Set<string>();
    for (const m of ikbalMaclar) {
      const label = normalizeGroupLabel(m.age_group);
      if (label) set.add(label);
    }
    return Array.from(set);
  }, [ikbalMaclar]);
  // Seçim geçersizse/boşsa ilk lig çipi otomatik aktiftir ("Tümü" kaldırıldı).
  const aktifChip =
    selectedGroup && ageGroups.includes(selectedGroup) ? selectedGroup : (ageGroups[0] ?? "");

  const filteredMatches = useMemo(() => {
    if (!aktifChip) return ikbalMaclar;
    // Set mantığı (mobil club-sync.yasGrubuKumesi ile aynı): "U14-U15" gibi
    // ORTAK lig etiketleri her iki çipte de görünmeli. normalizeGroupLabel
    // tek etiket döndürdüğü için eski eşitlik kontrolü ortak maçları ikinci
    // çipten (örn. U15 LİGİ) gizliyordu.
    const secilenKume = yasGrubuKumesi(aktifChip);
    return ikbalMaclar.filter((m) => {
      const kume = yasGrubuKumesi(m.age_group);
      if (secilenKume.length > 0 && kume.length > 0) {
        return kume.some((k) => secilenKume.includes(k));
      }
      // Set üretilemeyen serbest metinler (GENEL, "1. Amatör Küme", …):
      // eski davranış — etiket eşitliği.
      return normalizeGroupLabel(m.age_group) === aktifChip;
    });
  }, [ikbalMaclar, aktifChip]);

  const logoCache = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of filteredMatches) {
      const { home, away } = parseMatchSides(m);
      if (!map.has(home)) map.set(home, resolveTeamLogoUrl(home));
      if (!map.has(away)) map.set(away, resolveTeamLogoUrl(away));
    }
    return map;
  }, [filteredMatches]);

  // PUAN DURUMU — skorlu TÜM maçlardan hesaplanır (lig bazında, ikbal
  // süzgeci YOK: tablo lig genelinin tamamına muhtaç). Corumfit senkronu ya
  // da panelden girilen skor match_results'ı güncellediği an realtime abonesi
  // sayfayı tazeler; tablo kendiliğinden yenilenir.
  // OYNANMAMIŞ satırlar da kovaya girer (skor NaN + tarih + lig_grubu):
  // puanDurumuGruplari bunu BAŞLAMAMIŞ LİG tablosuna çevirir — başlamayan
  // ligin takımları 0/0/0/0'lık satırlarla görünür ("puan durumu oluştur").
  const puanLigleri = useMemo(() => {
    const byLig = new Map<string, PuanMaaci[]>();
    for (const m of matches) {
      if (!macSatiriMi(m.task_type)) continue;
      const sc = scoresMap[m.id];
      const hg =
        sc?.home_goals !== null && sc?.home_goals !== undefined ? sc.home_goals : m.home_goals;
      const ag =
        sc?.away_goals !== null && sc?.away_goals !== undefined ? sc.away_goals : m.away_goals;
      const oynanmis =
        hg !== null && hg !== undefined && ag !== null && ag !== undefined;
      const { home, away } = parseMatchSides(m);
      const lig = normalizeGroupLabel(m.age_group);
      const arr = byLig.get(lig) ?? [];
      arr.push({
        home,
        away,
        homeGoals: oynanmis ? Number(hg) : NaN,
        awayGoals: oynanmis ? Number(ag) : NaN,
        grup: m.lig_grubu ?? null,
        tarih: m.event_date ?? null,
      });
      byLig.set(lig, arr);
    }
    return byLig;
  }, [matches, scoresMap]);

  // İkbal'in oynadığı ligler öne gelsin: etiketler alfabetik ama VARSAYILAN
  // seçim İkbal'li lig.
  const puanLigEtiketleri = useMemo(
    () => Array.from(puanLigleri.keys()).sort((a, b) => a.localeCompare(b, "tr")),
    [puanLigleri]
  );
  const varsayilanPuanLigi = useMemo(() => {
    const ikballi = puanLigEtiketleri.find((lig) =>
      (puanLigleri.get(lig) ?? []).some(
        (m) =>
          m.home.toLocaleLowerCase("tr-TR").includes("ikbal") ||
          m.away.toLocaleLowerCase("tr-TR").includes("ikbal")
      )
    );
    return ikballi ?? (puanLigEtiketleri[0] ?? null);
  }, [puanLigEtiketleri, puanLigleri]);
  // LİG SEÇİMİ TEK YERDEN: üstteki lig çipleri (aktifChip). Puan durumu
  // bölümünün kendi lig seçici YOK — 17.12 talebi: üstte var, ikinci kopya
  // gereksiz. Çip bir lig gösterdiğinden puan durumu da onu izler.
  const aktifPuanLigi = puanLigleri.has(aktifChip) ? aktifChip : varsayilanPuanLigi;

  // A/B GRUPLARI: grup etiketi artık tasks_assignments.lig_grubu kolonunda
  // (Corumfit "A GRUBU" başlığı normalize edilip yazılıyor); puanDurumuGruplari
  // ÖNCE bu etikete bakar, boşsa oynanan maçların bağlantısından ayırır.
  // Tek grupta tek tablo, etiket çipi ÇIKMAZ. Hiç oynamayan ligde sıfırlık
  // tablo üretilir (basladiMi=false) — lig çipi "Başlamadı" etiketiyle çıkar.
  const puanGruplari = useMemo(
    () => (aktifPuanLigi ? puanDurumuGruplari(puanLigleri.get(aktifPuanLigi) ?? []) : []),
    [aktifPuanLigi, puanLigleri]
  );
  // YÜKSELME LİGLERİ: Süper Amatör ve 1. Amatör'de play-off OYNANMAZ —
  // ödül, LİGİN 1. SIRASINA yükselmektir (büyüklerin ligleri). Yaş
  // gruplarında (U14-U17) ilk 2 play-off'a kalır. Mobil PuanDurumuCard.tsx
  // aynı kuralı uygular — iki tarafta birlikte değiştir.
  const yukselmeLigiMi = useMemo(() => {
    const l = (aktifPuanLigi || "").toLocaleUpperCase("tr-TR");
    return l.includes("SÜPER AMATÖR") || /(^|[^0-9])1\s*\.?\s*AMATÖR/.test(l);
  }, [aktifPuanLigi]);
  // DÜŞME KURALI (kullanıcı, 18.12: "Süper Amatör Lig'de son iki takım
  // düşüyor"): yalnız Çorum Süper Amatör Ligi'nde SON 2 sıra küme düşer —
  // kırmızı bant. 1. Amatör ve yaş gruplarında düşme bandı çizilmez.
  const superAmatorMu = useMemo(
    () => (aktifPuanLigi || "").toLocaleUpperCase("tr-TR").includes("SÜPER AMATÖR"),
    [aktifPuanLigi]
  );
  const [grupSecim, setGrupSecim] = useState<string | null>(null);
  const aktifGrup = useMemo(() => {
    if (puanGruplari.length === 0) return null;
    const secili = grupSecim
      ? puanGruplari.find((g) => g.ad === grupSecim)
      : undefined;
    if (secili) return secili;
    return (
      puanGruplari.find((g) =>
        g.satirlar.some((s) => s.team.toLocaleLowerCase("tr-TR").includes("ikbal"))
      ) ?? puanGruplari[0]
    );
  }, [puanGruplari, grupSecim]);
  // FİNAL GRUBU: A/B'de ilk 2 finale yükselir; FİNAL GRUBU'nda ödül
  // birinciliktir — bant TEK TAKIMLIK ve altın renk, rozet "ŞAMPİYON".
  // (Mobil PuanDurumuCard.tsx şimdilik eski kuralı gösterir — v21 adayı.)
  const finalGrubuMu = (aktifGrup?.ad ?? "").toLocaleLowerCase("tr-TR").includes("final");
  const puanSatirlari = aktifGrup?.satirlar ?? [];
  const ikbalSira = puanSatirlari.findIndex((r) =>
    r.team.toLocaleLowerCase("tr-TR").includes("ikbal")
  );

  // MAÇ MERKEZİ YERLEŞİMİ (18.12, Trabzonspor /mac-merkezi düzeninin İkbal
  // kimliğine uyarlanması — kullanıcı referansı): sekme kalktı; Fikstür,
  // Sonuçlar ve Puan Durumu aynı ekranda panel olarak duruyor. Fikstür/
  // Sonuçlar kapalıyken kısa liste, "Tüm Fikstür / Tüm Sonuçlar" ile açılır.
  // Seçili maç (mavili panel + detay) TS davranışını kopyalar: kullanıcı
  // dokunursa seçimi kendi belirler, veri yenilenince seçimi hâlâ listedeyse
  // korur, değilse panelin ilk sırasındaki maça döner.
  const [tumFikstur, setTumFikstur] = useState(false);
  const [tumSonuclar, setTumSonuclar] = useState(false);
  const [seciliProgramMac, setSeciliProgramMac] = useState<string | null>(null);
  const [seciliSonucMac, setSeciliSonucMac] = useState<string | null>(null);

  // Skorlu/skosuz ayrımı: skor çözümü aşağıdaki satır kartıyla birebir aynı
  // (önce match_results, yoksa görevin kendi skor kolonları).
  const { programMaclari, sonucMaclari } = useMemo(() => {
    const program: FixtureRow[] = [];
    const sonuc: FixtureRow[] = [];
    for (const m of filteredMatches) {
      const sc = scoresMap[m.id];
      const hg = sc?.home_goals ?? m.home_goals;
      const ag = sc?.away_goals ?? m.away_goals;
      (hg !== null && hg !== undefined && ag !== null && ag !== undefined
        ? sonuc
        : program
      ).push(m);
    }
    // Sonuçlar en yeniden eskiye; program zaten tarih artan sırada gelir.
    sonuc.sort((a, b) =>
      String(b.event_date || "").localeCompare(String(a.event_date || ""))
    );
    return { programMaclari: program, sonucMaclari: sonuc };
  }, [filteredMatches, scoresMap]);

  // Geri sayım yalnız EN YAKIN gelecekteki maçta (program tarih artan sıralı;
  // ilk satırın tarihi geçmişse — ör. skoru girilmemiş ertelenmiş maç — saymaz).
  const sonrakiMacId = useMemo(() => {
    const ilk = programMaclari[0];
    if (!ilk) return null;
    const hedef = parseMatchDate(ilk.event_date, ilk.match_time);
    return hedef && hedef.getTime() > Date.now() ? ilk.id : null;
  }, [programMaclari]);

  const yeniSecim = (list: FixtureRow[], seciliId: string | null) => {
    if (seciliId && list.some((x) => x.id === seciliId)) return seciliId;
    return list[0]?.id ?? null;
  };
  const aktifProgramMacId = yeniSecim(programMaclari, seciliProgramMac ?? sonrakiMacId);
  const aktifSonucMacId = yeniSecim(sonucMaclari, seciliSonucMac);

  return (
    <>
      {/* TAKIM FİLTRESİ — Takım = yaş grubu (mevcut selectedGroup durumuna
          bağlı). SEZON SEÇİCİ 18.12'de kaldırıldı (kullanıcı: "sezon seçme
          işini hem mobilden hem webden kaldır") — DB'de sezon kolonu yoktu,
          tek seçeneekli kutu yalnız yer kaplıyordu. */}
      <div className="bg-[var(--bg-subtle)] border-b border-[var(--border-subtle)]">
        {/* 28.12: iskeletin filtresiyle aynı — özel px-4 düştü, girinti
            kapsayıcıdan (px-4 sm:px-6) gelir. */}
        <div className="max-w-6xl w-full mx-auto py-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="k-koz text-[9px] !text-[var(--text-muted)]">Takım</span>
            <select
              value={aktifChip}
              onChange={(e) => setSelectedGroup(e.target.value)}
              className="k-secim rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-extrabold text-[var(--text-primary)] min-w-[10rem] cursor-pointer"
            >
              {ageGroups.map((grp) => (
                <option key={grp} value={grp}>
                  {grp}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void reloadFixtures()}
            aria-label="Verileri yenile"
            title="Verileri yenile"
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--brand-ink)] hover:border-[var(--brand-ink)] transition-colors cursor-pointer"
          >
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
          </button>
          <span className="ml-auto inline-flex items-center px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-black text-[var(--text-secondary)]">
            {loading ? "Yükleniyor…" : `${filteredMatches.length} müsabaka`}
          </span>
        </div>
      </div>

      <Vitrin className="max-w-6xl w-full mx-auto py-8">
        <div className="grid xl:grid-cols-[minmax(0,1fr)_23rem] gap-6 items-start">
          {/* ============ SOL KOLON: Fikstür + Sonuçlar ============ */}
          <div className="space-y-6 min-w-0">
            <section className="k-artik p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)] flex items-center gap-2.5">
                  <span
                    className="inline-block w-1.5 h-6 rounded-sm bg-[var(--brand-red)]"
                    aria-hidden="true"
                  />
                  Fikstür
                  <span className="text-xs align-middle text-[var(--text-muted)] font-bold">
                    • {programMaclari.length} maç
                  </span>
                </h2>
                {programMaclari.length > 4 ? (
                  <button
                    type="button"
                    onClick={() => setTumFikstur((v) => !v)}
                    className="px-3.5 py-1.5 rounded-xl text-[11px] font-extrabold border border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-navy-fill)] hover:text-white transition-colors cursor-pointer"
                  >
                    {tumFikstur
                      ? "Daha Az Göster"
                      : `Tüm Fikstür (${programMaclari.length})`}
                  </button>
                ) : null}
              </div>

              {loading ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((n) => (
                    <Iskelet key={n} className="h-24 w-full" radius={16} />
                  ))}
                </div>
              ) : programMaclari.length === 0 ? (
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
                  Seçili takım için yaklaşan maç kaydı bulunmuyor.
                </div>
              ) : (
                <div className="space-y-3">
                  {(tumFikstur ? programMaclari : programMaclari.slice(0, 4)).map(
                    (m) => (
                      <MacKarti
                        key={m.id}
                        m={m}
                        skorSatiri={scoresMap[m.id] ?? null}
                        logosu={logoCache}
                        countdown={m.id === aktifProgramMacId}
                        onClick={() => setSeciliProgramMac(m.id)}
                      />
                    )
                  )}
                </div>
              )}
            </section>

            <section className="k-artik p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)] flex items-center gap-2.5">
                  <span
                    className="inline-block w-1.5 h-6 rounded-sm bg-[var(--brand-red)]"
                    aria-hidden="true"
                  />
                  Sonuçlar
                  <span className="text-xs align-middle text-[var(--text-muted)] font-bold">
                    • {sonucMaclari.length} maç
                  </span>
                </h2>
                {sonucMaclari.length > 5 ? (
                  <button
                    type="button"
                    onClick={() => setTumSonuclar((v) => !v)}
                    className="px-3.5 py-1.5 rounded-xl text-[11px] font-extrabold border border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-navy-fill)] hover:text-white transition-colors cursor-pointer"
                  >
                    {tumSonuclar
                      ? "Daha Az Göster"
                      : `Tüm Sonuçlar (${sonucMaclari.length})`}
                  </button>
                ) : null}
              </div>

              {loading ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((n) => (
                    <Iskelet key={n} className="h-24 w-full" radius={16} />
                  ))}
                </div>
              ) : sonucMaclari.length === 0 ? (
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
                  Seçili takım için oynanmış maç kaydı bulunmuyor.
                </div>
              ) : (
                <div className="space-y-3">
                  {(tumSonuclar ? sonucMaclari : sonucMaclari.slice(0, 5)).map(
                    (m) => (
                      <MacKarti
                        key={m.id}
                        m={m}
                        skorSatiri={scoresMap[m.id] ?? null}
                        logosu={logoCache}
                        countdown={m.id === aktifSonucMacId}
                        onClick={() => setSeciliSonucMac(m.id)}
                      />
                    )
                  )}
                </div>
              )}
            </section>
          </div>

          {/* ============ SAĞ KOLON: kompakt Puan Durumu (TS paneli) ============ */}
          <aside className="min-w-0">
            <section className="k-artik p-4 sm:p-5 space-y-3 xl:sticky xl:top-24">
              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <h2 className="k-posta text-base text-[var(--text-primary)] flex items-center gap-2">
                  <span
                    className="inline-block w-1.5 h-5 rounded-sm bg-[var(--brand-red)]"
                    aria-hidden="true"
                  />
                  Puan Durumu
                </h2>
                <span className="text-[10px] font-extrabold text-[var(--text-muted)]">
                  {aktifPuanLigi ?? ""}
                  {aktifGrup && puanGruplari.length > 1 ? ` • ${aktifGrup.ad}` : ""}
                </span>
              </div>

              {puanGruplari.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {puanGruplari.map((g) => {
                    const aktif = aktifGrup?.ad === g.ad;
                    return (
                      <button
                        key={g.ad}
                        type="button"
                        onClick={() => setGrupSecim(g.ad)}
                        className={`px-2.5 py-1 rounded-xl text-[10px] font-extrabold transition-colors cursor-pointer ${
                          aktif
                            ? "bg-[var(--brand-red)] text-white"
                            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--brand-red)]"
                        }`}
                      >
                        {g.ad}
                        <span className={aktif ? "text-amber-200" : "text-[var(--text-muted)]"}>
                          {" "}
                          • {g.takimSayisi}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {aktifGrup && aktifGrup.basladiMi === false ? (
                <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-2 text-[10px] font-bold text-[var(--text-secondary)]">
                  Bu lig henüz başlamadı — tablo planlanan maçlardaki takımlardan
                  oluşturuldu; maçlar oynandıkça puanlar dolar.
                </p>
              ) : null}

              {loading ? (
                <div className="space-y-2">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Iskelet key={n} className="h-9 w-full" radius={12} />
                  ))}
                </div>
              ) : puanSatirlari.length === 0 ? (
                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-6 text-center text-xs font-bold text-[var(--text-secondary)]">
                  Seçili lig için puan verisi bulunmuyor.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between k-koz text-[9px] !text-[var(--text-muted)] px-2 pb-1 border-b border-[var(--border-strong)]">
                    <span>Takım</span>
                    <span className="flex items-center k-sayi">
                      <span className="w-5 text-center sm:w-6">O</span>
                      <span className="w-5 text-center sm:w-6">G</span>
                      <span className="w-5 text-center sm:w-6">B</span>
                      <span className="w-5 text-center sm:w-6">M</span>
                      <span className="w-6 text-center sm:w-8">AV</span>
                      <span className="w-6 text-center sm:w-7">P</span>
                    </span>
                  </div>

                  <div className="max-h-[30rem] overflow-auto -mx-1 px-1 space-y-1">
                    {puanSatirlari.map((s, i) => {
                      const ikbalMi = i === ikbalSira;
                      // BANT KURALI (iki uç birlikte — mobil PuanDurumuCard):
                      // yaş gruplarında ilk 2 yeşil = playoff; Süper Amatör &
                      // 1. Amatör'de ilk 1 yeşil = yükselme; final grubunda
                      // ilk 1 altın = şampiyon. Başlamamış ligde bant yok.
                      const bantGenisligi = finalGrubuMu || yukselmeLigiMi ? 1 : 2;
                      const playoffMi =
                        aktifGrup?.basladiMi !== false &&
                        puanSatirlari.length >= 4 &&
                        i < bantGenisligi;
                      // SAL düşme hattı: son 2 sıra kırmızı (lig başladıysa ve
                      // tabloda en az 4 takım varsa; yükselme bandıyla çakışmaz).
                      const dusmeMi =
                        !ikbalMi &&
                        !playoffMi &&
                        superAmatorMu &&
                        !finalGrubuMu &&
                        aktifGrup?.basladiMi !== false &&
                        puanSatirlari.length >= 4 &&
                        i >= puanSatirlari.length - 2;
                      return (
                        <div
                          key={s.team}
                          className={
                            ikbalMi
                              ? "flex items-center justify-between gap-2 rounded-xl px-2 py-1.5"
                              : `flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 ${
                                  playoffMi
                                    ? finalGrubuMu
                                      ? "bg-amber-400/[0.10]"
                                      : "bg-emerald-500/[0.07]"
                                    : dusmeMi
                                      ? "bg-red-500/[0.08]"
                                      : i % 2 === 1
                                        ? "bg-[var(--bg-subtle)]"
                                        : ""
                                }`
                          }
                          style={
                            ikbalMi
                              ? {
                                  background:
                                    "linear-gradient(90deg, var(--brand-navy), var(--brand-red))",
                                }
                              : undefined
                          }
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 h-5 rounded-md text-center text-[10px] font-black leading-5 shrink-0 k-sayi ${
                                ikbalMi
                                  ? "bg-white/25 text-white"
                                  : "bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-subtle)]"
                              }`}
                            >
                              {i + 1}
                            </span>
                            <TeamLogoBadge
                              teamName={s.team}
                              logoUrl={resolveTeamLogoUrl(s.team)}
                            />
                            <span
                              title={s.team}
                              className={`text-[11px] font-extrabold truncate ${
                                ikbalMi ? "text-white" : "text-[var(--text-primary)]"
                              }`}
                            >
                              {s.team}
                            </span>
                          </div>
                          <div
                            className={`flex items-center shrink-0 k-sayi text-[11px] font-bold ${
                              ikbalMi ? "text-white" : "text-[var(--text-secondary)]"
                            }`}
                          >
                            <span className="w-5 text-center sm:w-6">{s.played}</span>
                            <span className="w-5 text-center sm:w-6">{s.won}</span>
                            <span className="w-5 text-center sm:w-6">{s.drawn}</span>
                            <span className="w-5 text-center sm:w-6">{s.lost}</span>
                            <span className="w-6 text-center sm:w-8">
                              {s.goalDiff > 0 ? `+${s.goalDiff}` : s.goalDiff}
                            </span>
                            <span className="w-6 text-center font-black sm:w-7">{s.points}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] font-bold text-[var(--text-muted)]">
                    {puanSatirlari.length >= 4 ? (
                      <span className="inline-flex items-center gap-1">
                        <span
                          className={`w-2 h-2 rounded-sm inline-block ${
                            finalGrubuMu ? "bg-amber-400/80" : "bg-emerald-500/70"
                          }`}
                          aria-hidden="true"
                        />
                        {finalGrubuMu
                          ? "Şampiyon"
                          : yukselmeLigiMi
                            ? "1. Sıra — Yükselme"
                            : "İlk 2 — Playoff"}
                      </span>
                    ) : null}
                    {puanSatirlari.length >= 4 &&
                    superAmatorMu &&
                    !finalGrubuMu &&
                    aktifGrup?.basladiMi !== false ? (
                      <span className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-sm inline-block bg-red-500/70"
                          aria-hidden="true"
                        />
                        Son 2 — Düşme hattı
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-sm inline-block"
                        style={{
                          background:
                            "linear-gradient(90deg, var(--brand-navy), var(--brand-red))",
                        }}
                        aria-hidden="true"
                      />
                      Kulübümüz
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-[var(--text-muted)] leading-relaxed">
                    Eşitlik bozma: puan → ikili averaj → genel averaj → atılan gol.
                    Skorlar Corumfit senkronuyla otomatik güncellenir.
                    {superAmatorMu
                      ? " Bu ligde play-off yok; 1. sıra bir üst lige yükselir, son 2 sıra bir alt lige düşer."
                      : yukselmeLigiMi
                        ? " Bu ligde play-off yok; 1. sıra bir üst lige yükselir. Düşme hattı yoktur."
                        : " İlk 2 sıra play-off oynar; düşme hattı yoktur."}
                  </p>
                </>
              )}
            </section>
          </aside>
        </div>
      </Vitrin>
    </>
  );
}