"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AnnouncementCard } from "@/components/ikbal/AnnouncementCard";
import {
  AnaSayfaFikstur,
  ClubMatchResult,
} from "@/components/ikbal/AnaSayfaFikstur";
import {
  BolumBasligi,
  Iskelet,
  ParalaksKatman,
  Vitrin,
} from "@/components/ikbal/Motion";
import Image from "next/image";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubTables, type ClubTableEvent } from "@/lib/realtime-club";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { ANDROID_APP_CONFIG } from "@/lib/app-release-config";
import { EASE, SPRING } from "@/lib/motion";
import {
  publicAnnouncementMi,
  type AnnouncementItem,
} from "@/lib/announcements";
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

const supabase = createClient();
const CLUB_NAME = "Çorum İkbal Spor";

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

const AYLAR_TR = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
] as const;

/** "15:00:00" / "15:00" / ISO → "15:00"; yoksa boş string. */
function macSaatDilimi(raw?: string | null): string {
  if (!raw) return "";
  const m = String(raw).match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : String(raw).trim();
}

/** Etkinlik satırının başlama anı; tarih yoksa ya da bozuksa null. */
function macBaslangic(raw?: string | null, saat?: string | null): Date | null {
  if (!raw) return null;
  const ham = String(raw).trim();
  const d =
    ham.length <= 10
      ? new Date(`${ham}T${macSaatDilimi(saat) || "00:00"}:00`)
      : new Date(ham);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "14 ARALIK" (yıl bu yıldan farklıysa eklenir). */
function macTarihEtiketiTR(raw?: string | null): string {
  if (!raw) return "";
  const d = macBaslangic(raw);
  if (!d) return formatDateOnlyTR(raw);
  const yil =
    d.getFullYear() === new Date().getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${AYLAR_TR[d.getMonth()].toLocaleUpperCase("tr-TR")}${yil}`;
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
 * Ana sayfa GÖRÜNÜMÜ. Verinin İLK kaynağı sunucudur (page.tsx → unstable_cache);
 * bu bileşen initial ile hydrate edilir, boş iskelet göstermez.
 * Realtime yalnız dar bir abone listesidir (tasks_assignments, match_results,
 * club_messages, players) ve gelen payload'I doğrudan state'e uygular;
 * tam yeniden-çekme yalnızca bağlantı kopunca yapılır.
 * initial yoksa (sunucu çekimi başarısız) eski istemci davranışına düşer.
 */
export default function HomeView({
  initial,
}: {
  initial?: HomeSummary | null;
}) {
  const [allTasks, setAllTasks] = useState<HomeTaskRow[]>(
    () => initial?.tasks ?? []
  );
  const [matchResultsMap, setMatchResultsMap] = useState<
    Record<string, MatchResultRecord>
  >(() => initial?.resultsMap ?? {});
  const [recentAnnouncements, setRecentAnnouncements] = useState<
    AnnouncementItem[]
  >(() => initial?.announcements ?? []);
  const [recentMedia, setRecentMedia] = useState<HomeMediaPreview[]>(
    () => initial?.media ?? []
  );
  const [playerCount, setPlayerCount] = useState<number>(
    () => initial?.playerCount ?? 0
  );
  const [showIosGuide, setShowIosGuide] = useState<boolean>(false);
  const [showBetaNotice, setShowBetaNotice] = useState<boolean>(false);
  const [ozetYukleniyor, setOzetYukleniyor] = useState<boolean>(!initial);
  const [heroLogoSrc, setHeroLogoSrc] = useState("/logo.png");
  const azaltilmis = useReducedMotion();

  const [regTabOpen, setRegTabOpen] = useState<boolean>(false);

  const [preRegName, setPreRegName] = useState("");
  const [preRegBirthDate, setPreRegBirthDate] = useState("");
  const [preRegParentName, setPreRegParentName] = useState("");
  const [preRegPhone, setPreRegPhone] = useState("");
  const [preRegNote, setPreRegNote] = useState("");

  const [kvkkOnay, setKvkkOnay] = useState(false);
  const [acikRizaOnay, setAcikRizaOnay] = useState(false);
  const [veliYasalOnay, setVeliYasalOnay] = useState(false);
  const [iletisimOnay, setIletisimOnay] = useState(false);

  const preRegUnder18 = useMemo(() => {
    const bd = preRegBirthDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bd)) return false;
    const parts = bd.split("-").map((x) => parseInt(x, 10));
    const today = new Date();
    let age = today.getFullYear() - parts[0];
    const mDiff = today.getMonth() + 1 - parts[1];
    if (mDiff < 0 || (mDiff === 0 && today.getDate() < parts[2])) age--;
    return age < 18;
  }, [preRegBirthDate]);

  const [preRegSaving, setPreRegSaving] = useState(false);
  const [preRegFeedback, setPreRegFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Tam tazeleme YALNIZ bağlantı kopunca (onReload) ya da sunucu ilk
  // çekimi başarısızsa çalışır; sorgular sunucuyla birebir aynı modülden.
  const reloadOzet = useCallback(async () => {
    try {
      const s = await loadHomeSummary(supabase);
      setAllTasks(s.tasks);
      setMatchResultsMap(s.resultsMap);
      setRecentAnnouncements(s.announcements);
      setRecentMedia(s.media);
      setPlayerCount(s.playerCount);
    } finally {
      setOzetYukleniyor(false);
    }
  }, []);

  // players INSERT/DELETE sporcunun sayısını değiştirir; tek minik count
  // sorgusu yeterlidir (10 sorguluk loadAll yerine).
  const refreshPlayerCount = useCallback(async () => {
    const { count } = await supabase
      .from("players")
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
          const row = (e.eventType === "DELETE"
            ? e.old
            : e.new) as unknown as HomeTaskRow;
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
          const row = (e.eventType === "DELETE"
            ? e.old
            : e.new) as unknown as MatchResultRecord & {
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
          const row = (e.eventType === "DELETE"
            ? e.old
            : e.new) as unknown as AnnouncementItem;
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
          [
            ...mediaAdds,
            ...prev.filter(
              (m) => !msgUpserts.has(m.id) && !msgRemoves.has(m.id)
            ),
          ].slice(0, 6)
        );
        setRecentAnnouncements((prev) =>
          [
            ...annAdds,
            ...prev.filter(
              (a) => !msgUpserts.has(a.id) && !msgRemoves.has(a.id)
            ),
          ].slice(0, 4)
        );
      }

      if (countDirty) void refreshPlayerCount();
      if (fullReload) void reloadOzet();
    },
    [refreshPlayerCount, reloadOzet]
  );

  useEffect(() => {
    let timer: number | undefined;
    if (!initial) {
      timer = window.setTimeout(() => {
        void reloadOzet();
      }, 0);
    }

    // DAR abone listesi: vitrinin beslendiği 4 tablo (eskiden 17 tablo).
    const unsubscribe = subscribeClubTables({
      supabase,
      tables: [
        "tasks_assignments",
        "match_results",
        "club_messages",
        "players",
      ],
      channelName: "web-home-live",
      onEvents: applyHomeEvents,
      onReload: () => {
        void reloadOzet();
      },
    });

    return () => {
      if (timer) window.clearTimeout(timer);
      unsubscribe();
    };
  }, [initial, reloadOzet, applyHomeEvents]);

  useEffect(() => {
    if (!showIosGuide) return;
    const tusTuza = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowIosGuide(false);
    };
    window.addEventListener("keydown", tusTuza);
    return () => window.removeEventListener("keydown", tusTuza);
  }, [showIosGuide]);

  const fixtureTasksForWidget = useMemo(
    () =>
      allTasks.map((t) => ({
        ...t,
        task_type: t.task_type || "mac",
      })),
    [allTasks]
  );

  const matchResultsForWidget = useMemo<ClubMatchResult[]>(() => {
    const list: ClubMatchResult[] = [];
    for (const row of allTasks) {
      const rec = matchResultsMap[row.id];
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
  }, [allTasks, matchResultsMap]);

  // Sıradaki maç: skoru henüz girilmemiş ve başlama anı geçmişte kalmamış
  // en yakın İkbal maçı. Yoksa şerit hiç render edilmez — uydurma veri yok.
  const siradakiMac = useMemo(() => {
    const simdi = new Date();
    let best: HomeTaskRow | null = null;
    let bestStart: Date | null = null;
    for (const t of allTasks) {
      const rec = matchResultsMap[t.id];
      const oynanmis =
        rec &&
        rec.home_goals !== null &&
        rec.home_goals !== undefined &&
        rec.away_goals !== null &&
        rec.away_goals !== undefined;
      if (oynanmis) continue;
      const start = macBaslangic(t.event_date, t.match_time);
      if (!start || start < simdi) continue;
      if (!bestStart || start < bestStart) {
        best = t;
        bestStart = start;
      }
    }
    return best;
  }, [allTasks, matchResultsMap]);

  const siradakiMacEtiketi = useMemo(() => {
    if (!siradakiMac) return null;
    const sides = splitMatchSides(siradakiMac);
    return {
      tarih: macTarihEtiketiTR(siradakiMac.event_date),
      saat: macSaatDilimi(siradakiMac.match_time),
      saha: (siradakiMac.location || "").trim(),
      servis: Boolean(siradakiMac.has_shuttle),
      sol: sides.left,
      sag: sides.right,
    };
  }, [siradakiMac]);

  // Son oynanmış (skoru olan) maç — yalnızca yüklü sonuçlardan.
  const sonSonuc = useMemo(() => {
    let best: ClubMatchResult | null = null;
    for (const m of matchResultsForWidget) {
      if (!best) {
        best = m;
        continue;
      }
      const a = String(m.match_date || "");
      const b = String(best.match_date || "");
      if (!b || (a && a > b)) best = m;
    }
    return best;
  }, [matchResultsForWidget]);

  async function handleQuickPreRegister(e: React.FormEvent) {
    e.preventDefault();
    setPreRegFeedback(null);

    if (!preRegName.trim() || !preRegPhone.trim()) {
      setPreRegFeedback({
        type: "err",
        text: "Lütfen sporcu ad soyad ve telefon numarasını girin.",
      });
      return;
    }

    if (!kvkkOnay || !acikRizaOnay || !veliYasalOnay) {
      setPreRegFeedback({
        type: "err",
        text: "Başvurunun gönderilebilmesi için KVKK Aydınlatma, Açık Rıza ve Veli/Yasal Başvuru onay kutucuklarının tamamını işaretlemelisiniz.",
      });
      return;
    }

    setPreRegSaving(true);
    try {
      const res = await fetch("/api/membership-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: preRegName.trim(),
          birth_date: preRegBirthDate.trim() || null,
          parent_name: preRegParentName.trim() || null,
          parent_phone: preRegPhone.trim(),
          notes: preRegNote.trim() || null,
          kvkk_approved: kvkkOnay,
          consent_approved: acikRizaOnay,
          guardian_approved: veliYasalOnay,
          marketing_consent: iletisimOnay,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !json?.ok) {
        setPreRegFeedback({
          type: "err",
          text: json?.error || "Ön kayıt gönderilemedi. Lütfen tekrar deneyin.",
        });
        return;
      }

      setPreRegFeedback({
        type: "ok",
        text: "Başvurunuz alındı. Kulüp yönetimimiz en kısa sürede dönüş yapacaktır.",
      });
      setPreRegName("");
      setPreRegBirthDate("");
      setPreRegParentName("");
      setPreRegPhone("");
      setPreRegNote("");
      setKvkkOnay(false);
      setAcikRizaOnay(false);
      setVeliYasalOnay(false);
      setIletisimOnay(false);
    } finally {
      setPreRegSaving(false);
    }
  }

  const isPlayStoreLive =
    ANDROID_APP_CONFIG.isPublished && Boolean(ANDROID_APP_CONFIG.playStoreUrl);

  return (
    <div className="space-y-10">
      {/* 1. HERO — katmanlı k-sahne kompozisyonu */}
      <section className="k-sahne text-white rounded-3xl border-b-4 border-[var(--brand-red)] shadow-xl">
        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 pt-12 sm:pt-16 pb-16 sm:pb-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <motion.div
              initial={azaltilmis ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE.posta }}
              className="inline-flex items-center px-3.5 py-1.5 rounded-full bg-[#16365f] border border-amber-300/35 text-[11px] font-extrabold uppercase tracking-wider text-amber-200"
            >
              Çorum İkbal Spor Kulübü • 2026–2027 Sezonu
            </motion.div>

            <h1 className="k-buyukyazi text-[clamp(2.6rem,6.8vw,5.4rem)] text-white max-w-4xl">
              <span className="k-perde">
                <span
                  style={{ "--perde-gecikme": "0.05s" } as React.CSSProperties}
                >
                  ALTYAPIDAN AMATÖRE
                </span>
              </span>
              <span className="k-perde">
                <span
                  className="text-amber-300"
                  style={{ "--perde-gecikme": "0.18s" } as React.CSSProperties}
                >
                  TEK YÜREK,
                </span>
              </span>
              <span className="k-perde">
                <span
                  style={{ "--perde-gecikme": "0.31s" } as React.CSSProperties}
                >
                  TEK PLATFORM
                </span>
              </span>
            </h1>

            <motion.p
              initial={azaltilmis ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE.posta, delay: 0.42 }}
              className="text-giris text-slate-100/95 max-w-2xl"
            >
              Taktik kadro kurulumu, maç günü skor ve golcü tahminleri, QR
              yoklama takibi, aidat/malzeme ekranları ve kulüp duyuruları tek
              merkezde.
            </motion.p>

            <motion.div
              initial={azaltilmis ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE.posta, delay: 0.54 }}
              className="flex flex-wrap items-stretch gap-3 pt-1"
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
                  href="/fikstur"
                  className="h-full inline-flex items-center gap-2 px-5 py-4 rounded-2xl border border-white/25 bg-white/8 hover:bg-white/15 text-white text-xs sm:text-sm font-black transition-colors"
                >
                  Fikstür &amp; Sonuçlar
                  <span aria-hidden="true" className="text-amber-300">
                    →
                  </span>
                </Link>
              </motion.div>
            </motion.div>
          </div>

          <div className="lg:col-span-5">
            <ParalaksKatman mesafe={22}>
              <div className="relative rounded-3xl bg-white/8 backdrop-blur-xl p-6 space-y-4 border border-amber-200/35 shadow-2xl overflow-hidden">
                <div className="relative z-10 flex items-center gap-3">
                  <Image
                    src={heroLogoSrc}
                    alt="Çorum İkbal Spor Kulübü"
                    width={48}
                    height={48}
                    sizes="48px"
                    priority
                    onError={() => {
                      if (heroLogoSrc !== "/logo-square.png") {
                        setHeroLogoSrc("/logo-square.png");
                      }
                    }}
                    className="w-12 h-12 rounded-2xl bg-white p-0.5 object-contain border border-white/30 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-black tracking-tight text-white truncate">
                      Çorum İkbal Spor Kulübü
                    </div>
                    <div className="text-xs text-amber-200 font-bold truncate">
                      Fikstür, kadro ve kulüp duyuruları
                    </div>
                  </div>
                </div>

                <div className="relative z-10 grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl bg-[#02274c]/80 px-3 py-2.5 border border-white/15">
                    <div className="text-[10px] text-slate-300 font-bold uppercase tracking-wider">
                      Kategoriler
                    </div>
                    <div className="font-extrabold text-white mt-0.5">
                      Minikler – SAL
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#02274c]/80 px-3 py-2.5 border border-white/15">
                    <div className="text-[10px] text-slate-300 font-bold uppercase tracking-wider">
                      Ana Tesis
                    </div>
                    <div className="font-extrabold text-white mt-0.5">
                      Nazmi Avluca
                    </div>
                  </div>
                  <div className="col-span-2 rounded-xl bg-[#02274c]/80 px-3.5 py-2.5 border border-white/15 flex items-center justify-between gap-2">
                    <div className="text-[10px] text-slate-300 font-bold uppercase tracking-wider">
                      Kayıtlı Sporcu Sayısı
                    </div>
                    {ozetYukleniyor ? (
                      <Iskelet className="h-5 w-16" radius={6} />
                    ) : (
                      <span className="text-sm font-black text-amber-200 k-sayi">
                        {playerCount} Sporcu
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </ParalaksKatman>
          </div>
        </div>
      </section>

      {/* 1b. Sıradaki maç şeridi — yalnızca yüklü gerçek fikstür verisi */}
      {siradakiMacEtiketi && (
        <div className="k-artik px-4 sm:px-5 py-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm font-extrabold text-[var(--text-primary)]">
          <span className="uppercase text-[var(--brand-red)]">
            Sıradaki Maç
          </span>
          <span aria-hidden="true" className="text-[var(--text-secondary)]">
            •
          </span>
          <span className="k-sayi">{siradakiMacEtiketi.tarih}</span>
          <span aria-hidden="true" className="text-[var(--text-secondary)]">
            •
          </span>
          <span className="uppercase">
            {siradakiMacEtiketi.sol} – {siradakiMacEtiketi.sag}
          </span>
          {siradakiMacEtiketi.saat && (
            <>
              <span aria-hidden="true" className="text-[var(--text-secondary)]">
                •
              </span>
              <span className="k-sayi">{siradakiMacEtiketi.saat}</span>
            </>
          )}
          {siradakiMacEtiketi.saha && (
            <>
              <span aria-hidden="true" className="text-[var(--text-secondary)]">
                •
              </span>
              <span>{siradakiMacEtiketi.saha}</span>
            </>
          )}
          {siradakiMacEtiketi.servis && (
            <>
              <span aria-hidden="true" className="text-[var(--text-secondary)]">
                •
              </span>
              <span className="text-[var(--brand-red)]">Kulüp Servisi Var</span>
            </>
          )}
        </div>
      )}

      <div className="space-y-10 k-sayi">
        {/* 2. BU HAFTA — yalnızca yüklü fikstür/sonuç verisi, animasyonsuz */}
        {(sonSonuc || siradakiMacEtiketi) && (
          <section className="k-artik p-6 sm:p-7">
            <span className="k-koz text-[10px] !text-[var(--brand-red)]">
              BU HAFTA
            </span>
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-5">
              <>
                {sonSonuc && (
                  <div className="space-y-1.5">
                    <span className="k-koz text-[10px]">Son Maç</span>
                    <div className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
                      {sonSonuc.home_team}{" "}
                      <span className="k-sayi">
                        {sonSonuc.home_score} – {sonSonuc.away_score}
                      </span>{" "}
                      {sonSonuc.away_team}
                    </div>
                    {sonSonuc.match_date ? (
                      <div className="text-xs font-bold text-[var(--text-secondary)] k-sayi">
                        {formatDateOnlyTR(sonSonuc.match_date)}
                      </div>
                    ) : null}
                  </div>
                )}
                {siradakiMacEtiketi && (
                  <div className="space-y-1.5">
                    <span className="k-koz text-[10px]">Sıradaki Maç</span>
                    <div className="k-posta text-lg sm:text-xl text-[var(--text-primary)] uppercase">
                      {siradakiMacEtiketi.sol} – {siradakiMacEtiketi.sag}
                    </div>
                    <div className="text-xs font-bold text-[var(--text-secondary)] k-sayi">
                      {[
                        siradakiMacEtiketi.tarih,
                        siradakiMacEtiketi.saat,
                        siradakiMacEtiketi.saha,
                      ]
                        .filter(Boolean)
                        .join(" • ")}
                      {siradakiMacEtiketi.servis ? " • Kulüp Servisi Var" : ""}
                    </div>
                  </div>
                )}
              </>
            </div>
          </section>
        )}

        {/* 3. ÖN KAYIT */}
        <div className="k-artik !border-l-4 !border-l-[var(--brand-red)] text-[var(--text-primary)] p-6 sm:p-7">
          <button
            type="button"
            aria-expanded={regTabOpen}
            onClick={() => setRegTabOpen((prev) => !prev)}
            className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-left cursor-pointer"
          >
            <div className="space-y-1.5">
              <span className="k-koz text-[10px] !text-[var(--brand-red)]">
                ÜYELİK BAŞVURUSU
              </span>
              <div className="k-posta text-xl sm:text-2xl text-[var(--text-primary)]">
                Kulübümüze Ön Kayıt Yaptır
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {regTabOpen
                  ? "Sekme açık — başvuru bilgilerini doldurup yasal onayları işaretleyerek gönderebilirsiniz."
                  : "Başvuru formunu açmak için kutuya tıklayın."}
              </p>
            </div>
            <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-[var(--brand-navy)] text-white text-xs font-black shrink-0 self-start sm:self-center">
              <span className="w-2 h-2 rounded-full bg-amber-300" />
              {regTabOpen ? "Sekmeyi Kapat" : "Form Sekmesini Aç"}
            </span>
          </button>

          <AnimatePresence initial={false}>
            {regTabOpen && (
              <motion.form
                onSubmit={handleQuickPreRegister}
                initial={
                  azaltilmis ? false : { opacity: 0, height: 0, marginTop: 0 }
                }
                animate={{ opacity: 1, height: "auto", marginTop: 16 }}
                exit={
                  azaltilmis
                    ? undefined
                    : { opacity: 0, height: 0, marginTop: 0 }
                }
                transition={SPRING.yumusak}
                className="overflow-hidden space-y-3.5 pt-4 border-t border-[var(--border-subtle)]"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="onkayit-sporcu"
                      className="k-koz text-[10px] !text-[var(--text-primary)] block mb-1"
                    >
                      Sporcu Ad Soyad *
                    </label>
                    <input
                      id="onkayit-sporcu"
                      name="full_name"
                      type="text"
                      autoComplete="off"
                      required
                      value={preRegName}
                      onChange={(e) => setPreRegName(e.target.value)}
                      placeholder="Örn: Ahmet Yılmaz"
                      className="k-alan"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="onkayit-veli"
                      className="k-koz text-[10px] !text-[var(--text-primary)] block mb-1"
                    >
                      Veli / Yasal Temsilci Ad Soyad *
                    </label>
                    <input
                      id="onkayit-veli"
                      name="parent_name"
                      type="text"
                      autoComplete="name"
                      required
                      value={preRegParentName}
                      onChange={(e) => setPreRegParentName(e.target.value)}
                      placeholder="Örn: Mehmet Yılmaz"
                      className="k-alan"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="onkayit-dogum"
                      className="k-koz text-[10px] !text-[var(--text-primary)] block mb-1"
                    >
                      Doğum Tarihi *
                    </label>
                    <input
                      id="onkayit-dogum"
                      name="birth_date"
                      type="date"
                      required
                      value={preRegBirthDate}
                      onChange={(e) => setPreRegBirthDate(e.target.value)}
                      className="k-alan"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="onkayit-telefon"
                      className="k-koz text-[10px] !text-[var(--text-primary)] block mb-1"
                    >
                      Telefon Numarası *
                    </label>
                    <input
                      id="onkayit-telefon"
                      name="parent_phone"
                      type="tel"
                      autoComplete="tel"
                      required
                      value={preRegPhone}
                      onChange={(e) => setPreRegPhone(e.target.value)}
                      placeholder="05XX XXX XX XX"
                      className="k-alan"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="onkayit-not"
                    className="k-koz text-[10px] !text-[var(--text-primary)] block mb-1"
                  >
                    Başvuru Notu / Spor Geçmişi
                  </label>
                  <textarea
                    id="onkayit-not"
                    name="notes"
                    rows={2}
                    value={preRegNote}
                    onChange={(e) => setPreRegNote(e.target.value)}
                    placeholder="Mevki, lisans durumu veya kulübe iletmek istediğiniz notlar…"
                    className="k-alan"
                  />
                </div>

                <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-4 space-y-3">
                  <div className="text-xs font-black text-[var(--text-primary)] uppercase tracking-wider">
                    KVKK Aydınlatma Metni &amp; Yasal Başvuru Onayları
                  </div>

                  <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-secondary)] leading-relaxed space-y-1.5">
                    <div className="font-extrabold text-[var(--text-primary)]">
                      6698 Sayılı Kişisel Verilerin Korunması Kanunu (KVKK)
                      Aydınlatma Metni
                    </div>
                    <p>
                      Veri sorumlusu Çorum İkbal Spor Kulübü tarafından; ön
                      kayıt başvurusu kapsamında paylaşılan sporcu ve veli/yasal
                      temsilci kişisel verileri, 6698 sayılı Kanun&apos;un 5. ve
                      6. maddelerine uygun olarak altyapı/takım yerleştirme,
                      antrenman ve müsabaka organizasyonu, lisans/sağlık süreç
                      bilgilendirmesi ve kulüp idari kayıtlarının yürütülmesi
                      amacıyla işlenmektedir.
                    </p>
                    <p>
                      İlgili kişiler, Kanun&apos;un 11. maddesi kapsamındaki
                      başvuru haklarını kullanmak ve ayrıntılı veri işleme
                      esaslarını incelemek için{" "}
                      <Link
                        href="/gizlilik-politikasi"
                        className="font-extrabold text-[var(--brand-red)] underline"
                      >
                        Gizlilik Politikası
                      </Link>{" "}
                      sayfasına başvurabilir.
                    </p>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        required
                        checked={kvkkOnay}
                        onChange={(e) => setKvkkOnay(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[var(--brand-red)] cursor-pointer shrink-0"
                      />
                      <span className="font-bold text-[var(--text-primary)] leading-snug">
                        6698 sayılı KVKK Aydınlatma Metni&apos;ni okudum ve
                        kişisel verilerin işlenme şartları hakkında
                        bilgilendirildim. *
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        required
                        checked={acikRizaOnay}
                        onChange={(e) => setAcikRizaOnay(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[var(--brand-red)] cursor-pointer shrink-0"
                      />
                      <span className="font-bold text-[var(--text-primary)] leading-snug">
                        Başvuru formundaki sporcu ve veli verilerinin kulüp
                        kayıt, altyapı değerlendirme ve organizasyon
                        süreçlerinde işlenmesine açık rıza veriyorum. *
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        required
                        checked={veliYasalOnay}
                        onChange={(e) => setVeliYasalOnay(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[var(--brand-red)] cursor-pointer shrink-0"
                      />
                      <span className="font-bold text-[var(--text-primary)] leading-snug">
                        {preRegUnder18
                          ? "Sporcu 18 yaşından küçük: veli/yasal vasi olarak bu başvuruyu ve kişisel veri işleme süreçlerini onaylıyorum. *"
                          : "Başvuruyu bizzat yapıyorum (18 yaş altı sporcular için veli/yasal vasi bu formu doldurur) ve verilen bilgilerin doğruluğunu beyan ederim. *"}
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={iletisimOnay}
                        onChange={(e) => setIletisimOnay(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[var(--brand-navy)] cursor-pointer shrink-0"
                      />
                      <span className="font-semibold text-[var(--text-secondary)] leading-snug">
                        Antrenman duyuruları, seçme/deneme davetleri ve kulüp
                        bilgilendirmeleri için telefon/mesaj ile iletişim
                        kurulmasını onaylıyorum. (İsteğe bağlı)
                      </span>
                    </label>
                  </div>
                </div>

                {preRegFeedback && (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold ${
                      preRegFeedback.type === "ok"
                        ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                        : "bg-rose-100 text-rose-900 border border-rose-300"
                    }`}
                  >
                    {preRegFeedback.text}
                  </div>
                )}

                <div className="flex items-center justify-end pt-0.5">
                  <button
                    type="submit"
                    disabled={preRegSaving}
                    className="k-buton k-buton--kirmizi"
                  >
                    {preRegSaving ? "Gönderiliyor…" : "Ön Kaydı Gönder"}
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </div>

        {/* 4. NEDEN İKBAL? */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-start">
          <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-3">
            <span className="k-koz text-koz !text-[var(--brand-red)]">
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

          <div className="lg:col-span-7 space-y-3">
            {NEDEN_IKBAL.map((madde) => (
              <div
                key={madde.no}
                className="k-artik k-kart p-5 sm:p-6 flex items-start gap-4 sm:gap-5"
              >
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
            ))}
          </div>
        </section>

        {/* 5. UYGULAMA YAYINDA */}
        <section className="k-sahne text-white p-7 sm:p-10 shadow-xl border border-white/10 rounded-3xl">
          <div className="relative z-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
            <div className="space-y-3 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#2a2414] border border-amber-300/60 text-amber-200 text-[11px] font-black uppercase tracking-wider">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />
                  {ANDROID_APP_CONFIG.badgeText}
                </span>
                <span className="text-[11px] font-bold text-slate-200">
                  Anlık Bildirim • Fikstür • Sporcu &amp; Veli Ekranları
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
                  className="h-14 min-w-[220px] flex items-center gap-3.5 px-4 rounded-2xl bg-[#07162b] hover:bg-[#0d2240] border border-white/25 text-white shadow-md transition-[background-color,transform] hover:-translate-y-0.5"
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
                  className="h-14 min-w-[220px] flex items-center gap-3.5 px-4 rounded-2xl bg-[#07162b] hover:bg-[#0d2240] border border-white/25 text-white shadow-md cursor-pointer transition-[background-color,transform] hover:-translate-y-0.5"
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
                className="h-14 min-w-[220px] flex items-center gap-3.5 px-4 rounded-2xl bg-[#183b66] hover:bg-[#204b80] border border-white/25 text-white shadow-md cursor-pointer transition-[background-color,transform] hover:-translate-y-0.5"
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
                className="relative z-10 mt-5 rounded-2xl bg-[#07162b] border border-white/20 px-4 py-3 text-xs text-slate-100 flex items-center justify-between gap-3"
              >
                <span>{ANDROID_APP_CONFIG.comingSoonNotice}</span>
                <button
                  type="button"
                  onClick={() => setShowBetaNotice(false)}
                  className="text-amber-300 font-extrabold shrink-0 cursor-pointer"
                >
                  Tamam
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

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
                initial={
                  azaltilmis ? false : { opacity: 0, y: 36, scale: 0.97 }
                }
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
                    className="text-xs font-extrabold text-[var(--brand-red)] cursor-pointer"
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
                  className="w-full py-2.5 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-black cursor-pointer"
                >
                  Anlaşıldı
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 6. FİKSTÜR */}
        <AnaSayfaFikstur
          tasks={fixtureTasksForWidget as never}
          results={matchResultsForWidget}
        />

        {/* 7. DUYURU */}
        <section className="k-artik text-[var(--text-primary)] p-6 sm:p-7 space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
              <BolumBasligi
                koz="Kulüp Gündemi • Son Duyurular"
                baslik="Son Kulüp Duyuruları"
              />
              <div className="flex items-center gap-3">
                <span className="k-etiket k-etiket--lacivert">
                  {ozetYukleniyor
                    ? "Yükleniyor…"
                    : `${recentAnnouncements.length} Güncel`}
                </span>
                <Link
                  href="/bildirimler"
                  className="k-altcizgi text-xs font-extrabold text-[var(--brand-red)]"
                >
                  Duyurular →
                </Link>
              </div>
            </div>

            {ozetYukleniyor ? (
              <div className="space-y-3">
                {[1, 2, 3].map((n) => (
                  <Iskelet key={n} className="h-16 w-full" radius={14} />
                ))}
              </div>
            ) : recentAnnouncements.length === 0 ? (
              <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-6 text-center text-xs font-bold text-[var(--text-secondary)]">
                Henüz genel kulüp duyurusu paylaşılmadı.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {recentAnnouncements.map((ann) => {
                  const sentDate = formatDateOnlyTR(
                    (ann as { created_at?: string | null }).created_at
                  );
                  return (
                    <div key={ann.id} className="space-y-1">
                      <AnnouncementCard announcement={ann} compact />
                      {sentDate && (
                        <div className="px-1 text-[11px] font-bold text-[var(--text-secondary)] k-sayi">
                          Gönderim Tarihi: {sentDate}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="k-koz text-xs !text-[var(--brand-ink)]">
                Son Medya Paylaşımları
              </h3>
              <Link
                href="/medya"
                className="k-altcizgi text-xs font-extrabold text-[var(--brand-red)]"
              >
                Tümü →
              </Link>
            </div>

            {ozetYukleniyor ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((n) => (
                  <Iskelet key={n} className="h-28 w-full" radius={14} />
                ))}
              </div>
            ) : recentMedia.length === 0 ? (
              <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-5 text-center text-xs font-bold text-[var(--text-secondary)]">
                Henüz medya görseli paylaşılmadı.
              </div>
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {recentMedia.slice(0, 4).map((item) => (
                  <Link
                    key={item.id}
                    href="/medya"
                    className="group rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] overflow-hidden hover:border-[var(--brand-navy)] hover:-translate-y-1 transition-[border-color,transform] duration-300"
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
                      <div className="text-[10px] font-black text-[var(--brand-red)] truncate">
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

        {/* 8. KAPANIŞ ÇAĞRISI */}
        <Vitrin>
          <section className="k-sahne rounded-3xl border-b-4 border-[var(--brand-red)] shadow-xl px-6 sm:px-10 py-12 sm:py-16 text-center">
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
                <Link href="/kayit" className="k-buton k-buton--kirmizi">
                  Ön Kayıt Başlat →
                </Link>
                <Link
                  href="/iletisim"
                  className="k-buton k-buton--hayalet !border-white/30 !text-white hover:!bg-white/10"
                >
                  Bize Yazın
                </Link>
              </div>
            </div>
          </section>
        </Vitrin>
      </div>
    </div>
  );
}
