"use client";

import React, {
  Suspense,
  useCallback,
  useEffect,
  use,
  useMemo,
  useState,
} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AnnouncementCard } from "@/components/ikbal/AnnouncementCard";
import type { ClubMatchResult } from "@/components/ikbal/AnaSayfaFikstur";

// 19.12 JS split: hero altındaki iki ağır parça index bundle'ından çıkarıldı.
// - AnaSayfaFikstur: ssr:true — sunucu HTML'i ve LCP yolu BİREBİR aynı kalır
//   (k-perde/k-nefes/k-sarkac'a dokunulmaz), yalnız istemci JS'i ayrı chunk'a
//   bölünür (takım logosu eşleştiricisi + skor ayrıştırıcıları dahil).
// - HizliOnKayitForm: ssr:false — varsayılan olarak KAPALI bir form; açılış
//   HTML'inde zaten yoktu, JS'i de ilk yükte inmez (butona basılınca gelir).
// framer-motion bilinçli olarak paylaşımlı chunk'ta kaldı (hero + Vitrin +
// duyuru kartları kullanıyor); LazyMotion dönüşümü geniş yüzeyli ve riskli
// olduğundan bu turda YAPILMADI.
const AnaSayfaFikstur = dynamic(
  () =>
    import("@/components/ikbal/AnaSayfaFikstur").then((m) => m.AnaSayfaFikstur),
  { ssr: true }
);
const HizliOnKayitForm = dynamic(
  () => import("@/components/ikbal/HizliOnKayitForm"),
  { ssr: false }
);
import {
  BolumBasligi,
  Iskelet,
  KayitBandi,
  Olcek,
  Sayac,
  Sira,
  SiraOgesi,
  Vitrin,
} from "@/components/ikbal/Motion";
import Image from "next/image";
import { sbAsync } from "@/lib/supabase/lazy";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { ANDROID_APP_CONFIG } from "@/lib/app-release-config";
import { EASE, SPRING } from "@/lib/motion";
import { publicAnnouncementMi, type AnnouncementItem } from "@/lib/announcements";
import {
  formatDateOnlyTR,
  homeMacSatiriMi,
  loadHomeSummary,
  parseHomeMediaItem,
  type HomeMediaPreview,
  type HomeSummary,
  type HomeTaskRow,
  type MatchResultRecord,
} from "@/lib/home-data";
import SmartImage from "@/components/ui/SmartImage";

// supabase-js (~250 KB) İLK YÜKTE indirilmez: lazy.ts üzerinden ilk gerçek
// ihtiyaçta iner; abonelik idle'da başlayınca chunk ilk boyadan sonra iner
// (18.12 ölçümü; 19.12'de desen lazy.ts'te tek kaynağa indirildi — aynı
// davranış, Medya/Maç Merkezi/Bildirimler/Sponsorluk da artık bu desende).
const sb = sbAsync;
const CLUB_NAME = "Çorum İkbal Spor";

const HERO_SLOGANLAR = [
  "ALT YAPI ✦ DİSİPLİN ✦ İNANÇ",
  "MAÇ GÜNÜ SKOR & GOLCÜ TAHMİNİ",
  "QR YOKLAMA ✦ AİDAT ✦ MALZEME",
  "MİNİKLERDEN SAL'A TEK PLATFORM",
  "ÇORUM İKBAL SPOR 2026–2027",
] as const;

const NEDEN_IKBAL = [
  {
    no: "01",
    baslik: "Dijital Kulüp",
    metin:
      "Fikstür, skor ve golcü tahmini, QR yoklama, aidat ve malzeme ekranları — kulüp defterleri artık tek uygulamada.",
  },
  {
    no: "02",
    baslik: "Altyapı Okulu",
    metin:
      "Miniklerden Süper Amatör Lig'e uzanan yaş gruplarında, her sporcunun teknik ve fiziksel gelişimi bireysel olarak takip edilir.",
  },
  {
    no: "03",
    baslik: "Disiplin & Fair-Play",
    metin:
      "Antrenman disiplini, spor ahlakı ve takım kültürü; sahadaki başarının ön koşulu olarak ele alınır.",
  },
  {
    no: "04",
    baslik: "Aile Güveni",
    metin:
      "Veliler antrenman takvimini, yoklamayı ve duyuruları anlık izler; kulüp-aile iletişimi şeffaf yürür.",
  },
] as const;

function normalizeTeamDisplayName(rawName: string): string {
  const cleaned = rawName
    .replace(/\s+/g, " ")
    .replace(/\b(skor|sonuç|ms)\s*[:\-–]?\s*\d+\s*[-–:]\s*\d+\b/gi, "")
    .trim();

  if (/çorum\s*ikbal/i.test(cleaned) || /^ikbal\s*spor$/i.test(cleaned)) {
    return CLUB_NAME;
  }
  return cleaned;
}

function splitMatchSides(row: HomeTaskRow): { left: string; right: string } {
  const rawHome = (row.home_team || "").trim();
  const rawAway = (row.away_team || "").trim();

  if (rawHome && rawAway) {
    const left = normalizeTeamDisplayName(rawHome);
    const right = normalizeTeamDisplayName(rawAway);
    return {
      left: left || CLUB_NAME,
      right: right || "Rakip Takım",
    };
  }

  const cleanTitle = (row.title || "")
    .replace(/\(.*?\)/g, "")
    .replace(/\b(skor|sonuç|ms)\s*[:\-–]?\s*\d+\s*[-–:]\s*\d+\b/gi, "")
    .trim();

  const parts = cleanTitle
    .split(/\s*(?:\bvs\.?\b|[-–—]|\bkarşı\b|\bile\b)\s*/i)
    .map((p) => normalizeTeamDisplayName(p))
    .filter(Boolean);

  if (parts.length >= 2) {
    const first = parts[0];
    const second = parts.find((p, idx) => idx > 0 && p !== first) || parts[1];
    return {
      left: first,
      right: second === first ? "Rakip Takım" : second,
    };
  }

  const opp = normalizeTeamDisplayName(
    (row.opponent || row.opponent_name || cleanTitle || "Rakip Takım")
      .replace(/çorum\s*ikbal\s*(spor)?/gi, "")
      .trim()
  );

  if (
    !opp ||
    opp.toLocaleLowerCase("tr-TR") === CLUB_NAME.toLocaleLowerCase("tr-TR")
  ) {
    return { left: CLUB_NAME, right: "Rakip Takım" };
  }

  return { left: CLUB_NAME, right: opp };
}

function GooglePlayLogo({ className = "w-6 h-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M3.61 1.814L13.793 12 3.61 22.186a1.75 1.75 0 0 1-.61-1.33V3.144c0-.528.234-1.003.61-1.33z"
        fill="#38BDF8"
      />
      <path
        d="M17.187 8.606L13.793 12l3.394 3.394 3.835-2.18c.78-.443.78-1.985 0-2.428l-3.835-2.18z"
        fill="#FACC15"
      />
      <path
        d="M3.61 22.186L13.793 12l3.394 3.394-11.67 6.633c-.727.413-1.454.44-1.907.159z"
        fill="#F43F5E"
      />
      <path
        d="M3.61 1.814c.453-.281 1.18-.254 1.907.159l11.67 6.633L13.793 12 3.61 1.814z"
        fill="#34D399"
      />
    </svg>
  );
}

function AppleLogo({ className = "w-6 h-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
    </svg>
  );
}

/**
 * Ana sayfa GÖRÜNÜMÜ (28.12 streaming). Verinin İLK kaynağı sunucudur
 * (page.tsx → unstable_cache) ama artık PROMISE olarak geçer: hero, slogan
 * bandı ve statik bölümler Supabase'i BEKLEMEDEN akar; yalnız veri isteyen
 * üç bölüm (Rakamlar / Fikstür / Duyuru) kendi <Suspense> sınırında use()
 * ile çözülür. HomeView'ın kendisi askıya DÜŞMEZ — promise yalnız sınır
 * çocuklarında use() ile okunur; paylaşılan state ve TEK realtime
 * aboneliği burada yaşar. Sunucu çekimi patlarsa (promise=null) boundary
 * çocukları iskelette kalır ve eski istemci tam-çekim yolu devreye girer.
 */
export default function HomeView({
  initialPromise,
}: {
  initialPromise: Promise<HomeSummary | null>;
}) {
  const [allTasks, setAllTasks] = useState<HomeTaskRow[]>([]);
  const [matchResultsMap, setMatchResultsMap] = useState<
    Record<string, MatchResultRecord>
  >({});
  const [recentAnnouncements, setRecentAnnouncements] = useState<
    AnnouncementItem[]
  >([]);
  const [recentMedia, setRecentMedia] = useState<HomeMediaPreview[]>([]);
  const [playerCount, setPlayerCount] = useState<number>(0);
  const [showIosGuide, setShowIosGuide] = useState<boolean>(false);
  const [showBetaNotice, setShowBetaNotice] = useState<boolean>(false);
  const [ozetYukleniyor, setOzetYukleniyor] = useState<boolean>(true);
  // Sunucu sözü (ya da istemci tam çekimi) state'e bir kez işlendi mi?
  // Sınır çocukları bu bayrakla canlı state mi sunucu verisi mi gösterdiğine
  // karar verir; realtime merge'leri yalnız canlı state üzerinden akar.
  const [canliMi, setCanliMi] = useState<boolean>(false);
  const [heroLogoSrc, setHeroLogoSrc] = useState("/logo.png");
  const azaltilmis = useReducedMotion();

  // Hızlı ön kayıt formunun TÜM state'i 19.12'de HizliOnKayitForm'a taşındı
  // (dynamic, ssr:false) — burada yalnız aç/kapa anahtarı kalıyor.
  const [regTabOpen, setRegTabOpen] = useState<boolean>(false);

  const applySummary = useCallback((s: HomeSummary) => {
    setAllTasks(s.tasks);
    setMatchResultsMap(s.resultsMap);
    setRecentAnnouncements(s.announcements);
    setRecentMedia(s.media);
    setPlayerCount(s.playerCount);
    setOzetYukleniyor(false);
    setCanliMi(true);
  }, []);

  // Tam tazeleme YALNIZ bağlantı kopunca (onReload) ya da sunucu ilk
  // çekimi başarısızsa çalışır; sorgular sunucuyla birebir aynı modülden.
  const reloadOzet = useCallback(async () => {
    try {
      applySummary(await loadHomeSummary(await sb()));
    } catch {
      setOzetYukleniyor(false);
    }
  }, [applySummary]);

  // players INSERT/DELETE sporcunun sayısını değiştirir; tek minik count
  // sorgusu yeterlidir (10 sorguluk loadAll yerine).
  // K2 okuma göçü: sayaç PII'siz players_halka view'ından sayılır.
  const refreshPlayerCount = useCallback(async () => {
    const supabase = await sb();
    const { count } = await supabase
      .from("players_halka")
      .select("id", { count: "exact", head: true });
    if (typeof count === "number") setPlayerCount(count);
  }, []);

  // Gelen payload'ı DOĞRUDAN state'e uygular — tam yeniden-çekme yok.
  const applyHomeEvents = useCallback(
    (events: ClubTableEvent[]) => {
      const taskUpserts = new Map<string, HomeTaskRow>();
      const taskRemoves = new Set<string>();
      const resultUpserts = new Map<string, MatchResultRecord>();
      const resultRemoves = new Set<string>();
      const msgUpserts = new Map<string, AnnouncementItem>();
      const msgRemoves = new Set<string>();
      let countDirty = false;
      let fullReload = false;

      for (const e of events) {
        if (e.table === "tasks_assignments") {
          const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as HomeTaskRow;
          if (!row?.id) {
            fullReload = true;
            continue;
          }
          if (e.eventType === "DELETE") {
            taskRemoves.add(row.id);
          } else if (homeMacSatiriMi(row.task_type) && ikbalMacMi(row)) {
            taskUpserts.set(row.id, row);
            taskRemoves.delete(row.id);
          } else {
            // Satır artık İkbal maçı değil (silindi/düzenlendi) → vitrinden çıkar.
            taskRemoves.add(row.id);
          }
        } else if (e.table === "match_results") {
          const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as MatchResultRecord & {
            match_id?: string;
          };
          const key = row?.match_id;
          if (!key) {
            fullReload = true;
            continue;
          }
          if (e.eventType === "DELETE") {
            resultRemoves.add(key);
          } else {
            resultUpserts.set(key, row as MatchResultRecord);
            resultRemoves.delete(key);
          }
        } else if (e.table === "club_messages") {
          const row = (e.eventType === "DELETE" ? e.old : e.new) as unknown as AnnouncementItem;
          if (!row?.id) {
            fullReload = true;
            continue;
          }
          if (e.eventType === "DELETE") {
            msgRemoves.add(row.id);
          } else {
            msgUpserts.set(row.id, row);
            msgRemoves.delete(row.id);
          }
        } else if (e.table === "players") {
          if (e.eventType !== "UPDATE") countDirty = true;
        }
      }

      if (taskUpserts.size > 0 || taskRemoves.size > 0) {
        setAllTasks((prev) => {
          let next = taskRemoves.size
            ? prev.filter((t) => !taskRemoves.has(t.id))
            : prev.slice();
          for (const r of taskUpserts.values()) {
            const i = next.findIndex((t) => t.id === r.id);
            if (i >= 0) next[i] = r;
            else next.push(r);
          }
          next.sort((a, b) =>
            String(a.event_date || "").localeCompare(String(b.event_date || ""))
          );
          return next;
        });
      }

      if (resultUpserts.size > 0 || resultRemoves.size > 0) {
        setMatchResultsMap((prev) => {
          const next = { ...prev };
          for (const k of resultRemoves) delete next[k];
          for (const [k, v] of resultUpserts) next[k] = v;
          return next;
        });
      }

      if (msgUpserts.size > 0 || msgRemoves.size > 0) {
        const byNewest = (a: AnnouncementItem, b: AnnouncementItem) =>
          String(b.created_at || "").localeCompare(String(a.created_at || ""));
        const mediaAdds: HomeMediaPreview[] = [];
        const annAdds: AnnouncementItem[] = [];
        for (const row of [...msgUpserts.values()].sort(byNewest)) {
          const p = parseHomeMediaItem(row);
          if (p) mediaAdds.push(p);
          if (publicAnnouncementMi(row)) annAdds.push(row);
        }

        setRecentMedia((prev) =>
          [...mediaAdds, ...prev.filter((m) => !msgUpserts.has(m.id) && !msgRemoves.has(m.id))].slice(0, 6)
        );
        setRecentAnnouncements((prev) =>
          [
            ...annAdds,
            ...prev.filter((a) => !msgUpserts.has(a.id) && !msgRemoves.has(a.id)),
          ].slice(0, 4)
        );
      }

      // Sayacı ve bozuk payload yolunu supabase lazy üzerinden tazele.
      if (countDirty) void refreshPlayerCount();
      if (fullReload) void reloadOzet();
    },
    [refreshPlayerCount, reloadOzet]
  );

  useEffect(() => {
    let iptal = false;
    let timer: number | undefined;
    let beklemeId: number | undefined;
    let unsubscribe: (() => void) | null = null;

    const aboneOl = () => {
      void sb().then((supabase) => {
        if (iptal) return;
        // DAR abone listesi: vitrinin beslendiği 4 tablo (eskiden 17 tablo).
        // K2/SEÇENEK C: players (ve prayer_*) SELECT'i anon'dan kapanınca bu
        // aboneliğin players olayları DÜŞER (kanal "SUBSCRIBED" kalır, olay
        // gelmez — view olay üretmez). Burası yalnız refetch tetiğiydi:
        // sporcu sayacı artık diğer üç tablonun olaylarında veya bağlantı
        // yenilenince (onReload → refreshPlayerCount/loadHomeSummary) tazelenir.
        // Kalıcı çözüm ayrı iş: pg_notify→broadcast (docs/FAZ2.md §2.7 SIRA 6,
        // bkz. docs/K2-OKUMA-GOÇU.md §e). Abonelik bilinçli olarak bırakıldı —
        // revoke öncesi çalışmaya devam eder, sonrası sessiz ve zararsız.
        unsubscribe = subscribeClubTables({
          supabase,
          tables: ["tasks_assignments", "match_results", "club_messages", "players"],
          channelName: "web-home-live",
          onEvents: applyHomeEvents,
          onReload: () => {
            void reloadOzet();
          },
        });
      });
    };

    // 28.12 streaming: sunucu sözü BURADA beklenir (HomeView askıya düşmez;
    // use() yalnız Suspense çocuklarında). Veri varsa state'e tohumlanır ve
    // abonelik boşluk zamanında başlar; sunucu çekimi patlamışsa (null)
    // eski istemci yolu: lazy chunk indirmesiyle yarışmadan tam çekim.
    const istemciYolu = () => {
      timer = window.setTimeout(() => {
        void reloadOzet();
      }, 0);
      aboneOl();
    };

    initialPromise.then(
      (server) => {
        if (iptal) return;
        if (server) {
          applySummary(server);
          // Boşluk zamanı: supabase chunk'i (~246 KB) ilk boya/LCP yoluna değil,
          // sonrasına iner; en geç 3 sn içinde bağlanılır.
          if (typeof window.requestIdleCallback === "function") {
            beklemeId = window.requestIdleCallback(aboneOl, { timeout: 3000 });
          } else {
            beklemeId = window.setTimeout(aboneOl, 1200);
          }
        } else {
          istemciYolu();
        }
      },
      () => {
        // Söz reddedilirse (unstable_cache sarmalayıcısı zırhlı; savunma)
        // aynı eski düşüş: tam istemci çekimi + hemen abonelik.
        if (!iptal) istemciYolu();
      }
    );

    return () => {
      iptal = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (beklemeId !== undefined) {
        if (typeof window.cancelIdleCallback === "function") {
          window.cancelIdleCallback(beklemeId);
        } else {
          window.clearTimeout(beklemeId);
        }
      }
      unsubscribe?.();
    };
  }, [initialPromise, applySummary, reloadOzet, applyHomeEvents]);

  useEffect(() => {
    if (!showIosGuide) return;
    const tusTuza = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowIosGuide(false);
    };
    window.addEventListener("keydown", tusTuza);
    return () => window.removeEventListener("keydown", tusTuza);
  }, [showIosGuide]);

  const isPlayStoreLive =
    ANDROID_APP_CONFIG.isPublished && Boolean(ANDROID_APP_CONFIG.playStoreUrl);

  return (
    <div className="space-y-10">
      {/* 1. HERO — katmanlı k-sahne kompozisyonu */}
      <section className="k-sahne text-white rounded-3xl border-b-4 border-[var(--brand-red)] shadow-xl">
        <span
          aria-hidden="true"
          className="k-nefes pointer-events-none absolute -top-24 left-[8%] w-80 h-80 rounded-full bg-amber-300/14 blur-3xl"
          style={
            {
              "--nefes-sure": "10s",
            } as React.CSSProperties
          }
        />
        {/* 29.12: kırmızı göz küçültülüp açıldı (w-96/30 → w-80/20) — dar
            ekranda lacivertle karışıp mor sis okunuyordu; artık sıcak kırmızı
            kalıyor, sahne morlaşmıyor. */}
        <span
          aria-hidden="true"
          className="k-nefes pointer-events-none absolute top-1/3 -right-16 w-72 sm:w-80 h-72 sm:h-80 rounded-full bg-[var(--brand-red)]/20 blur-3xl"
          style={
            {
              "--nefes-sure": "13s",
              "--nefes-gecikme": "1.4s",
            } as React.CSSProperties
          }
        />
        {/* 29.12: santra dokusu — hero'nun boş sağ yarısı artık orta yuvarlak
            + orta çizgi taşıyor (k-santra-doku, globals.css). */}
        <span aria-hidden="true" className="k-santra-doku" />
        <Image
          src={heroLogoSrc}
          alt=""
          aria-hidden="true"
          width={320}
          height={320}
          sizes="(min-width: 640px) 320px, 256px"
          fetchPriority="low"
          onError={() => {
            if (heroLogoSrc !== "/logo-square.png") {
              setHeroLogoSrc("/logo-square.png");
            }
          }}
          className="k-sarkac pointer-events-none absolute -bottom-16 -left-10 w-64 sm:w-80 h-auto opacity-[0.06] select-none"
        />

        {/* 28.12 çift girinti onarımı: sayfa zaten KulupGenelKapsayici içinde
            (max-w-7xl + px-4/sm:px-6). Hero artık kendi yatay girintisini
            tekrar ETMİYOR — yalnız dikey ritmini (pt/pb) korur. */}
        <div className="relative z-10 pt-10 sm:pt-12 pb-14 sm:pb-16">
          {/* 29.12 (kullanıcı: "yazılar sola yaslı") — hero içeriği kutu içinde
              ortalanır: rozet, başlık, açıklama ve CTA satrı santra dokusunun
              üzerinde eksenli durur. */}
          <div className="space-y-6 flex w-full flex-col items-center text-center">
            <motion.div
              initial={azaltilmis ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE.posta }}
              className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[var(--stage-chip-bg)] border border-amber-300/35 text-[11px] font-extrabold uppercase tracking-wider text-amber-200"
            >
              <span
                aria-hidden="true"
                className="w-3.5 h-0.5 rounded-full bg-amber-300/80"
              />
              Çorum İkbal Spor Kulübü — 2026–2027 Sezonu
            </motion.div>

            <h1 className="k-buyukyazi text-[clamp(2rem,5.4vw,4.6rem)] text-white max-w-5xl mx-auto">
              <span className="k-perde">
                <span
                  style={{ "--perde-gecikme": "0.05s" } as React.CSSProperties}
                >
                  ALTYAPIDAN AMATÖRE,
                </span>
              </span>
              <span className="k-perde">
                <span
                  className="text-amber-300"
                  style={{ "--perde-gecikme": "0.18s" } as React.CSSProperties}
                >
                  TEK YÜREK, TEK PLATFORM
                </span>
              </span>
            </h1>

            <motion.p
              initial={azaltilmis ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE.posta, delay: 0.42 }}
              className="text-giris text-slate-100/95 max-w-2xl mx-auto"
            >
              Taktik kadro kurulumu, maç günü skor ve golcü tahminleri, QR
              yoklama takibi, aidat/malzeme ekranları ve kulüp duyuruları tek
              merkezde.
            </motion.p>

            <motion.div
              initial={azaltilmis ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE.posta, delay: 0.54 }}
              className="flex w-full max-w-3xl flex-wrap items-stretch justify-center gap-3 pt-1"
            >
              <motion.div
                whileHover={azaltilmis ? undefined : { y: -3, scale: 1.015 }}
                whileTap={azaltilmis ? undefined : { scale: 0.98 }}
                transition={SPRING.yumusak}
                className="max-w-md flex-1 min-w-[260px]"
              >
                <Link
                  href="/kadro-kur"
                  className="group relative overflow-hidden flex items-center justify-between gap-3 px-5 py-4 rounded-2xl bg-[var(--brand-red)] hover:bg-[var(--brand-red-hover)] text-white border border-amber-200/30 shadow-lg transition-colors"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 -left-1/4 w-1/4 bg-gradient-to-r from-transparent via-white/25 to-transparent -translate-x-full transition-transform duration-700 ease-out group-hover:translate-x-[500%]"
                  />
                  <span className="text-left relative">
                    <span className="block text-[10px] font-extrabold uppercase tracking-wider text-amber-100">
                      Taktik &amp; Diziliş
                    </span>
                    <span className="block text-xs sm:text-sm font-black mt-0.5">
                      Taktik Tahtası &amp; Kadro Kur
                    </span>
                  </span>
                  <span className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center text-sm font-black shrink-0 transition-transform duration-300 group-hover:translate-x-1">
                    →
                  </span>
                </Link>
              </motion.div>

              <motion.div
                whileHover={azaltilmis ? undefined : { y: -3 }}
                whileTap={azaltilmis ? undefined : { scale: 0.98 }}
                transition={SPRING.yumusak}
              >
                <Link
                  href="/mac-merkezi"
                  className="h-full inline-flex items-center gap-2 px-5 py-4 rounded-2xl border border-white/25 bg-white/8 hover:bg-white/15 text-white text-xs sm:text-sm font-black transition-colors"
                >
                  Maç Merkezi
                  <span aria-hidden="true" className="text-amber-300">
                    →
                  </span>
                </Link>
              </motion.div>
            </motion.div>
          </div>
        </div>

        <div
          aria-hidden="true"
          className="absolute bottom-4 left-1/2 -translate-x-1/2 flex-col items-center gap-1.5 hidden md:flex"
        >
          <span className="k-koz text-[9px] !text-amber-200/70">
            AŞAĞI KAYDIR
          </span>
          <span className="k-bakis-cubugu text-amber-200/80 text-sm leading-none">
            ↓
          </span>
        </div>
      </section>

      {/* 1b. Slogan kayıt bandı */}
      <div className="py-2 overflow-hidden">
        <KayitBandi
          ogeler={HERO_SLOGANLAR}
          sure={46}
          ariaLabel="Kulüp tanıtım şeridi"
          className="text-xs sm:text-sm font-black uppercase tracking-[0.22em] text-[var(--text-secondary)] [--kayit-bosluk:4rem]"
        />
      </div>

      <div className="space-y-10 k-sayi">
        {/* 2. RAKAMLARLA İKBAL — 28.12: yalnız sporcu sayısı veri ister;
            bölüm kendi Suspense sınırında çözülür, iskeleti alta bırakır. */}
        <Suspense fallback={<RakamlarIskeleti />}>
          <RakamlarVitrini
            initialPromise={initialPromise}
            canliMi={canliMi}
            playerCount={playerCount}
            yukleniyor={ozetYukleniyor}
          />
        </Suspense>


        <AnimatePresence>
          {showIosGuide && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: EASE.veda }}
              className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
              onClick={() => setShowIosGuide(false)}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="ios-rehber-baslik"
                onClick={(e) => e.stopPropagation()}
                initial={azaltilmis ? false : { opacity: 0, y: 36, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={azaltilmis ? { duration: 0 } : SPRING.yumusak}
                className="bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl"
              >
                <div className="flex items-center justify-between">
                  <h3
                    id="ios-rehber-baslik"
                    className="text-base font-black text-[var(--text-primary)]"
                  >
                    iPhone / iPad — Ana Ekrana Ekleme
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowIosGuide(false)}
                    className="text-xs font-extrabold text-[var(--brand-red-text)] hover:text-[var(--brand-red-text)] hover:underline cursor-pointer"
                  >
                    Kapat ✕
                  </button>
                </div>
                <ol className="space-y-2.5 text-xs sm:text-sm text-[var(--text-secondary)] list-decimal list-inside">
                  <li>
                    Bu sayfayı iPhone/iPad cihazınızda <strong>Safari</strong>{" "}
                    tarayıcısı ile açın.
                  </li>
                  <li>
                    Ekranın altındaki <strong>Paylaş (↑)</strong> simgesine
                    dokunun.
                  </li>
                  <li>
                    Açılan menüden <strong>&quot;Ana Ekrana Ekle&quot;</strong>{" "}
                    seçeneğine basın ve <strong>Ekle</strong>&apos;yi onaylayın.
                  </li>
                </ol>
                <button
                  type="button"
                  onClick={() => setShowIosGuide(false)}
                  className="w-full py-2.5 rounded-xl bg-[var(--brand-navy-fill)] hover:bg-[var(--brand-navy-hover)] text-white text-xs font-black cursor-pointer transition-colors"
                >
                  Anlaşıldı
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>


        {/* 6. FİKSTÜR — skor rayları veri ister; kendi sınırında çözülür. */}
        <Suspense fallback={<FiksturIskeleti />}>
          <FiksturVitrini
            initialPromise={initialPromise}
            canliMi={canliMi}
            allTasks={allTasks}
            matchResultsMap={matchResultsMap}
            yukleniyor={ozetYukleniyor}
          />
        </Suspense>

        {/* 8. KAPANIŞ ÇAĞRISI */}
        <Vitrin>
          <section className="k-sahne rounded-3xl border-b-4 border-[var(--brand-red)] shadow-xl px-6 sm:px-10 py-12 sm:py-16 text-center">
            {/* 29.12: kapanış bandı da santrayı sürüyor — hero ile aynı dil */}
            <span aria-hidden="true" className="k-santra-doku" />
            <span
              aria-hidden="true"
              className="k-nefes pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[36rem] h-64 rounded-full bg-amber-300/10 blur-3xl"
            />
            <div className="relative z-10 space-y-4 max-w-3xl mx-auto">
              <span className="k-koz text-[10px] !text-amber-200">
                KAYIT DÖNEMİ AÇILDI
              </span>
              <h2 className="k-buyukyazi text-[clamp(2rem,6vw,4.2rem)] text-white">
                FORMANI KAP GEL
              </h2>
              <p className="text-giris text-slate-100/90 max-w-xl mx-auto">
                Miniklerden SAL&apos;a kadar her yaş grubu için ön kayıtlar
                başladı. Adımı bugün at, İkbal ailesinin parçası ol.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  aria-expanded={regTabOpen}
                  onClick={() => setRegTabOpen((prev) => !prev)}
                  className="k-buton k-buton--kirmizi"
                >
                  {regTabOpen
                    ? "Formu Kapat"
                    : "Hızlı Ön Kayıt Formu"}</button>
                <Link
                  href="/iletisim"
                  className="k-buton k-buton--hayalet !border-white/30 !text-white hover:!bg-white/10"
                >
                  Bize Yazın
                </Link>
              </div>

              {/* Eski "SEKMELİ FORM" kartı burayla birleşti (18.12): aynı
                  hızlı ön kayıt formu, kapanış bandının içinde cam yüzeyde.
                  19.12: form'un tamamı HizliOnKayitForm bileşenine taşındı ve
                  next/dynamic (ssr:false) ile yükleniyor — index bundle'ında
                  değil, butona ilk basışta geliyor. */}
              <AnimatePresence initial={false}>
                {regTabOpen && <HizliOnKayitForm />}
              </AnimatePresence>
            </div>
          </section>
        </Vitrin>

        {/* 7. DUYURU + medya şeridi — veri ister; kendi sınırında çözülür. */}
        <Suspense fallback={<DuyuruIskeleti />}>
          <DuyuruVitrini
            initialPromise={initialPromise}
            canliMi={canliMi}
            recentAnnouncements={recentAnnouncements}
            recentMedia={recentMedia}
            yukleniyor={ozetYukleniyor}
          />
        </Suspense>

        {/* 4. NEDEN İKBAL? */}
        <Vitrin>
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-start">
            <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-3">
              <span className="k-koz text-koz !text-[var(--brand-red-text)]">
                NEDEN İKBAL?
              </span>
              <h2 className="k-posta text-baslik text-[var(--text-primary)]">
                Sahada emek, ekranda şeffaflık
              </h2>
              <p className="k-govde text-giris max-w-md">
                Kulübü sahada büyürken masada da büyüten dört ilke: teknoloji,
                altyapı disiplini, spor ahlakı ve aile güveni.
              </p>
              <div className="k-cizgi mt-6" />
              <Link
                href="/kulubumuz"
                className="k-altcizgi inline-flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[var(--brand-ink)]"
              >
                Kulübümüzü Tanıyın →
              </Link>
            </div>

            <Sira className="lg:col-span-7 space-y-3">
              {NEDEN_IKBAL.map((madde) => (
                <SiraOgesi key={madde.no}>
                  <div className="k-artik k-kart p-5 sm:p-6 flex items-start gap-4 sm:gap-5">
                    <span className="k-buyukyazi text-3xl sm:text-4xl text-[var(--border-strong)] shrink-0 select-none">
                      {madde.no}
                    </span>
                    <div className="space-y-1 min-w-0">
                      <h3 className="k-posta text-base sm:text-lg text-[var(--text-primary)]">
                        {madde.baslik}
                      </h3>
                      <p className="k-govde text-xs sm:text-sm">{madde.metin}</p>
                    </div>
                  </div>
                </SiraOgesi>
              ))}
            </Sira>
          </section>
        </Vitrin>

        {/* 5. UYGULAMA YAYINDA */}
        <Vitrin>
          <section className="k-sahne text-white p-7 sm:p-10 shadow-xl border border-white/10 rounded-3xl">
            <div className="relative z-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
              <div className="space-y-3 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--stage-badge-beta-bg)] border border-amber-300/60 text-amber-200 text-[11px] font-black uppercase tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />
                    {ANDROID_APP_CONFIG.badgeText}
                  </span>
                  <span className="text-[11px] font-bold text-slate-200">
                    Anlık Bildirim, Fikstür, Sporcu &amp; Veli Ekranları
                  </span>
                </div>

                <h2 className="k-posta text-2xl sm:text-[28px] text-white">
                  {ANDROID_APP_CONFIG.title}
                </h2>
                <p className="text-xs sm:text-sm text-slate-100 leading-relaxed">
                  {ANDROID_APP_CONFIG.description}
                </p>
              </div>

              <div className="w-full lg:w-auto grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
                {isPlayStoreLive ? (
                  <Link
                    href={ANDROID_APP_CONFIG.playStoreUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="h-14 min-w-[220px] flex items-center gap-3.5 px-4 rounded-2xl bg-[var(--stage-store-bg)] hover:bg-[var(--stage-store-bg-hover)] border border-white/25 text-white shadow-md transition-[background-color,transform] hover:-translate-y-0.5"
                  >
                    <GooglePlayLogo className="w-6 h-6 shrink-0" />
                    <div className="text-left leading-tight min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-300 font-bold truncate">
                        {ANDROID_APP_CONFIG.buttonSubLabel}
                      </div>
                      <div className="text-xs sm:text-sm font-black text-white truncate">
                        {ANDROID_APP_CONFIG.buttonLabel}
                      </div>
                    </div>
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowBetaNotice((prev) => !prev)}
                    aria-expanded={showBetaNotice}
                    className="h-14 min-w-[220px] flex items-center gap-3.5 px-4 rounded-2xl bg-[var(--stage-store-bg)] hover:bg-[var(--stage-store-bg-hover)] border border-white/25 text-white shadow-md cursor-pointer transition-[background-color,transform] hover:-translate-y-0.5"
                  >
                    <GooglePlayLogo className="w-6 h-6 shrink-0" />
                    <div className="text-left leading-tight min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-amber-300 font-extrabold truncate">
                        {ANDROID_APP_CONFIG.buttonSubLabel}
                      </div>
                      <div className="text-xs sm:text-sm font-black text-white truncate">
                        {ANDROID_APP_CONFIG.buttonLabel}
                      </div>
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowIosGuide(true)}
                  className="h-14 min-w-[220px] flex items-center gap-3.5 px-4 rounded-2xl bg-[var(--stage-ios-bg)] hover:bg-[var(--stage-ios-bg-hover)] border border-white/25 text-white shadow-md cursor-pointer transition-[background-color,transform] hover:-translate-y-0.5"
                >
                  <AppleLogo className="w-6 h-6 text-white shrink-0" />
                  <div className="text-left leading-tight min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-amber-200 font-bold truncate">
                      iPhone &amp; iPad
                    </div>
                    <div className="text-xs sm:text-sm font-black text-white truncate">
                      iOS Ana Ekrana Ekle
                    </div>
                  </div>
                </button>
              </div>
            </div>

            <AnimatePresence>
              {showBetaNotice && !isPlayStoreLive && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: EASE.yumusak }}
                  className="relative z-10 mt-5 rounded-2xl bg-[var(--stage-store-bg)] border border-white/20 px-4 py-3 text-xs text-slate-100 flex items-center justify-between gap-3"
                >
                  <span>{ANDROID_APP_CONFIG.comingSoonNotice}</span>
                  <button
                    type="button"
                    onClick={() => setShowBetaNotice(false)}
                    className="text-amber-300 hover:text-amber-100 active:text-amber-200 font-extrabold shrink-0 cursor-pointer rounded transition-colors"
                  >
                    Tamam
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        </Vitrin>

      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  28.12 VERİ SINIRLARI — Suspense altındaki üç bölüm.                */
/*                                                                     */
/*  Hepsi AYNI promise'u use() ile okur (React aynı sözü paylaştırır). */
/*  Tohumlanma öncesi (canliMi=false) sunucu verisi çizilir; realtime  */
/*  olayları üst state aktığı için tohumlamadan sonra canlı state      */
/*  çizilir — iki veri aynı olduğu için ekranda tek kare değişmez.     */
/*  Sunucu çekimi patlarsa (promise=null) `yukleniyor` true kalır ve   */
/*  bölüm iskelette bekler; HomeView'ın istemci tam-çekim yolu         */
/*  (reloadOzet) state'i doldurup canliMi'yi yakar.                    */
/* ------------------------------------------------------------------ */

function RakamlarVitrini({
  initialPromise,
  canliMi,
  playerCount,
  yukleniyor,
}: {
  initialPromise: Promise<HomeSummary | null>;
  canliMi: boolean;
  playerCount: number;
  yukleniyor: boolean;
}) {
  const server = use(initialPromise);
  const skelet = yukleniyor && !server;
  const deger = canliMi ? playerCount : server?.playerCount ?? 0;
  return (
    <Vitrin>
      <Olcek className="k-artik overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-[var(--border-subtle)]">
          <div className="p-5 sm:p-7 space-y-1.5">
            <span className="k-koz text-[10px]">Kayıtlı Sporcu</span>
            <div className="k-buyukyazi text-4xl sm:text-5xl text-[var(--text-primary)]">
              {skelet ? (
                <Iskelet className="h-10 w-20" radius={10} />
              ) : (
                <Sayac deger={deger} />
              )}
            </div>
          </div>
          <div className="p-5 sm:p-7 space-y-1.5">
            <span className="k-koz text-[10px]">Kuruluş</span>
            <div className="k-buyukyazi text-4xl sm:text-5xl text-[var(--brand-red-text)]">
              <Sayac deger={2024} />
            </div>
          </div>
          <div className="p-5 sm:p-7 space-y-1.5">
            <span className="k-koz text-[10px]">Yaş Piramidi</span>
            <div className="k-posta text-2xl sm:text-3xl text-[var(--text-primary)] pt-1.5">
              Minikler → SAL
            </div>
          </div>
          <div className="p-5 sm:p-7 space-y-1.5">
            <span className="k-koz text-[10px]">Ana Tesis</span>
            <div className="k-posta text-2xl sm:text-3xl text-[var(--text-primary)] pt-1.5">
              Nazmi Avluca
            </div>
          </div>
        </div>
      </Olcek>
    </Vitrin>
  );
}

function FiksturVitrini({
  initialPromise,
  canliMi,
  allTasks,
  matchResultsMap,
  yukleniyor,
}: {
  initialPromise: Promise<HomeSummary | null>;
  canliMi: boolean;
  allTasks: HomeTaskRow[];
  matchResultsMap: Record<string, MatchResultRecord>;
  yukleniyor: boolean;
}) {
  const server = use(initialPromise);
  const tasks = canliMi ? allTasks : server?.tasks ?? [];
  const resultsMap = canliMi ? matchResultsMap : server?.resultsMap ?? {};

  const fixtureTasksForWidget = useMemo(
    () =>
      tasks.map((t) => ({
        ...t,
        task_type: t.task_type || "mac",
      })),
    [tasks]
  );

  const matchResultsForWidget = useMemo<ClubMatchResult[]>(() => {
    const list: ClubMatchResult[] = [];
    for (const row of tasks) {
      const rec = resultsMap[row.id];
      if (
        rec &&
        rec.home_goals !== null &&
        rec.home_goals !== undefined &&
        rec.away_goals !== null &&
        rec.away_goals !== undefined
      ) {
        const sides = splitMatchSides(row);
        list.push({
          id: row.id,
          title: row.title,
          home_team: row.home_team || sides.left,
          away_team: row.away_team || sides.right,
          home_score: Number(rec.home_goals),
          away_score: Number(rec.away_goals),
          match_date: row.event_date,
          age_group: row.age_group,
          location: row.location,
          created_at: row.created_at,
        });
      }
    }
    return list;
  }, [tasks, resultsMap]);

  return (
    <Vitrin>
      <AnaSayfaFikstur
        tasks={fixtureTasksForWidget as never}
        results={matchResultsForWidget}
        yukleniyor={yukleniyor && !server}
      />
    </Vitrin>
  );
}

function DuyuruVitrini({
  initialPromise,
  canliMi,
  recentAnnouncements,
  recentMedia,
  yukleniyor,
}: {
  initialPromise: Promise<HomeSummary | null>;
  canliMi: boolean;
  recentAnnouncements: AnnouncementItem[];
  recentMedia: HomeMediaPreview[];
  yukleniyor: boolean;
}) {
  const server = use(initialPromise);
  const skelet = yukleniyor && !server;
  const duyurular = canliMi ? recentAnnouncements : server?.announcements ?? [];
  const medya = canliMi ? recentMedia : server?.media ?? [];

  return (
    <Vitrin>
      <section className="k-artik text-[var(--text-primary)] p-6 sm:p-7 space-y-6">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
            <BolumBasligi
              koz="Kulüp Gündemi — Son Duyurular"
              baslik="Son Kulüp Duyuruları"
            />
            <div className="flex items-center gap-3">
              <span className="k-etiket k-etiket--lacivert">
                {skelet ? "Yükleniyor…" : `${duyurular.length} Güncel`}
              </span>
              <Link
                href="/bildirimler"
                className="k-altcizgi text-xs font-extrabold text-[var(--brand-red-text)]"
              >
                Duyurular →
              </Link>
            </div>
          </div>

          {skelet ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <Iskelet key={n} className="h-16 w-full" radius={14} />
              ))}
            </div>
          ) : duyurular.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-6 text-center text-xs font-bold text-[var(--text-secondary)]">
              Henüz genel kulüp duyurusu paylaşılmadı.
            </div>
          ) : (
            <Sira className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {duyurular.map((ann) => {
                const sentDate = formatDateOnlyTR(
                  (ann as { created_at?: string | null }).created_at
                );
                return (
                  <SiraOgesi key={ann.id}>
                    <div className="space-y-1">
                      <AnnouncementCard announcement={ann} compact />
                      {sentDate && (
                        <div className="px-1 text-[11px] font-bold text-[var(--text-secondary)] k-sayi">
                          Gönderim Tarihi: {sentDate}
                        </div>
                      )}
                    </div>
                  </SiraOgesi>
                );
              })}
            </Sira>
          )}
        </div>

        <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="k-koz text-xs !text-[var(--brand-ink)]">
              Son Medya Paylaşımları
            </h3>
            <Link
              href="/medya"
              className="k-altcizgi text-xs font-extrabold text-[var(--brand-red-text)]"
            >
              Tümü →
            </Link>
          </div>

          {skelet ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[1, 2, 3, 4].map((n) => (
                <Iskelet key={n} className="h-28 w-full" radius={14} />
              ))}
            </div>
          ) : medya.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-5 text-center text-xs font-bold text-[var(--text-secondary)]">
              Henüz medya görseli paylaşılmadı.
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {medya.slice(0, 4).map((item) => (
                <Link
                  key={item.id}
                  href="/medya"
                  /* 28.12: ham yüzey tarifinin (bg-subtle + border-subtle) yerini
                     .k-artik--yumusuk aldı — sınıf tek başına yalnız zemin +
                     kenarlık rengi + gölgesiz verir; radius/taşma burada
                     rounded-2xl + overflow-hidden ile korundu (birebir aynı boya). */
                  className="group k-artik--yumusuk rounded-2xl border overflow-hidden hover:border-[var(--brand-navy)] hover:-translate-y-1 transition-[border-color,transform] duration-300"
                >
                  <SmartImage
                    src={item.imageUrl}
                    alt={item.title}
                    width={480}
                    height={224}
                    sizes="(min-width: 1024px) 300px, 45vw"
                    className="w-full h-28 object-cover bg-slate-900 group-hover:scale-105 transition duration-300"
                  />
                  <div className="p-2.5 space-y-0.5">
                    <div className="text-[10px] font-black text-[var(--brand-red-text)] truncate">
                      {item.category}
                    </div>
                    <div className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                      {item.title}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </Vitrin>
  );
}

/* Sınır iskeletleri — k-iskelet ile gerçek bölümlerin yüksekliklerini
   taklit eder (boya değişiminde yerleşim sıçraması olmaz). */

function RakamlarIskeleti() {
  return (
    <div className="k-artik overflow-hidden">
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-[var(--border-subtle)]">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="p-5 sm:p-7 space-y-3">
            <Iskelet className="h-3 w-20" radius={6} />
            <Iskelet className="h-10 w-24" radius={10} />
          </div>
        ))}
      </div>
    </div>
  );
}

function FiksturIskeleti() {
  return (
    <div className="space-y-3">
      {[1, 2, 3].map((n) => (
        <Iskelet key={n} className="h-20 w-full" radius={16} />
      ))}
    </div>
  );
}

function DuyuruIskeleti() {
  return (
    <div className="k-artik text-[var(--text-primary)] p-6 sm:p-7 space-y-6">
      <div className="space-y-3">
        <Iskelet className="h-8 w-72 max-w-full" radius={10} />
        {[1, 2, 3].map((n) => (
          <Iskelet key={n} className="h-16 w-full" radius={14} />
        ))}
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-[var(--border-subtle)]">
        {[1, 2, 3, 4].map((n) => (
          <Iskelet key={n} className="h-28 w-full" radius={14} />
        ))}
      </div>
    </div>
  );
}