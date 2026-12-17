"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { Iskelet, Vitrin } from "@/components/ikbal/Motion";
import { createClient } from "@/lib/supabase/client";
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

const supabase = createClient();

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
}: {
  teamName: string;
  logoUrl: string | null;
}) {
  if (logoUrl) {
    return (
      <Image
        src={logoUrl}
        alt={teamName}
        width={28}
        height={28}
        sizes="28px"
        className="w-7 h-7 rounded-lg object-contain bg-white border border-[var(--border-subtle)] p-0.5 shrink-0"
      />
    );
  }
  return (
    <span
      aria-label={teamName}
      title={teamName}
      className="w-7 h-7 rounded-lg bg-[var(--brand-navy-soft)] border border-[var(--border-subtle)] text-[var(--brand-ink)] text-[10px] font-black inline-flex items-center justify-center shrink-0"
    >
      {makeTeamCode(teamName)}
    </span>
  );
}

/**
 * FİKSTÜR GÖRÜNÜMÜ. İlk veri sunucudan gelir (page.tsx → unstable_cache);
 * realtime yalnız tasks_assignments + match_results'e abonedir ve payload'ı
 * doğrudan state'e işler. Tam yeniden-çekme yalnız bağlantı kopunca.
 */
export default function FiksturView({
  initial,
}: {
  initial?: FixtureData | null;
}) {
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
      const { matches: tumSatirlar, scores } = await fetchFixtureData(supabase);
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

  useEffect(() => {
    if (!initial) void reloadFixtures();
    // PUAN DURUMU lig genelinin TÜM maçlarına muhtaç: tasks_assignments
    // şart. match_results skorları için abone eksikti; eklendi. Eski
    // subscribeClubLiveUpdates 5 tablonun 3'ünü (club_messages,
    // prayer_attendance, players) bu sayfa hiç kullanmıyordu.
    const unsubscribe = subscribeClubTables({
      supabase,
      tables: ["tasks_assignments", "match_results"],
      channelName: "fikstur-page-live",
      onEvents: applyFixtureEvents,
      onReload: () => {
        void reloadFixtures();
      },
    });
    return () => {
      unsubscribe();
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

  // SEKME YAPISI — puan durumu artık listenin altında değil, üçüncü sekme:
  // "Program | Sonuçlar | Puan Durumu". Varsayılan: yaklaşan maç varsa Program,
  // yoksa (varsa) Puan Durumu; kullanıcı seçimi her zaman önceliklidir.
  // (İki uç birlikte: mobil PlayerFixturesScreen de aynı "Maçlar | Puan Durumu"
  // segmentini kullanır.)
  const [sekme, setSekme] = useState<"program" | "sonuclar" | "puan" | null>(
    null
  );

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

  const aktifSekme: "program" | "sonuclar" | "puan" =
    sekme ??
    (programMaclari.length > 0
      ? "program"
      : puanSatirlari.length > 0
        ? "puan"
        : "sonuclar");
  const listelenenMaclar =
    aktifSekme === "sonuclar" ? sonucMaclari : programMaclari;

  return (
    <div className="bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors tabular-nums space-y-8">
      <SayfaBasligi
        rozet="Çorum İkbal Spor Kulübü • Maç Takvimi & Sonuçlar"
        baslik="Fikstür & Maçlar"
        aciklama="Tüm yaş gruplarının yaklaşan ve tamamlanan müsabaka programlarını, saatlerini ve skorlarını tek ekranda takip edin."
        sagIcerik={
          <span className="k-etiket k-etiket--lacivert !bg-white/15 !text-amber-200 border border-amber-300/30">
            {loading ? "Yükleniyor…" : `${filteredMatches.length} Müsabaka`}
          </span>
        }
      />

      <Vitrin className="max-w-6xl w-full mx-auto">
        <section className="k-artik p-5 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-[var(--border-subtle)]">
            {ageGroups.map((grp) => {
              const active = aktifChip === grp;
              return (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setSelectedGroup(grp)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--brand-red)] text-white"
                      : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                  }`}
                >
                  {grp}
                </button>
              );
            })}
          </div>

          {/* Görünüm segmenti: puan durumu listenin altına gömülmez, tek
              dokunuşla erişilen üçüncü sekmedir. */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "program", label: "Program", n: programMaclari.length },
                { id: "sonuclar", label: "Sonuçlar", n: sonucMaclari.length },
                { id: "puan", label: "Puan Durumu", n: puanSatirlari.length },
              ] as const
            ).map((t) => {
              const aktif = aktifSekme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSekme(t.id)}
                  aria-pressed={aktif}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                    aktif
                      ? "bg-[var(--brand-navy)] text-white"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                  }`}
                >
                  {t.label}
                  <span
                    className={`ml-1.5 text-[10px] font-black ${
                      aktif ? "text-amber-200" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {t.n}
                  </span>
                </button>
              );
            })}
          </div>

          {aktifSekme === "puan" ? (
            <p className="text-[11px] font-semibold text-[var(--text-muted)]">
              Lig seçimi üstteki çiplerden • grup seçimi tablonun içinde.
            </p>
          ) : (
            <p className="text-[11px] font-semibold text-[var(--text-muted)]">
              {aktifSekme === "program"
                ? "Yaklaşan ve oynanmamış müsabakalar."
                : "Tamamlanan müsabakalar (en yeniden eskiye)."}
            </p>
          )}

          {aktifSekme === "puan" ? null : loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <Iskelet key={n} className="h-16 w-full" radius={16} />
              ))}
            </div>
          ) : listelenenMaclar.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
              {aktifSekme === "sonuclar"
                ? "Seçili filtre için oynanmış maç kaydı bulunmuyor."
                : "Seçili filtre için yaklaşan maç kaydı bulunmuyor."}
            </div>
          ) : (
            <div>
              <div
                aria-hidden="true"
                className="hidden sm:grid grid-cols-[2.5rem_8rem_1fr_9rem] gap-3 px-4 pb-2 border-b border-[var(--border-strong)] k-koz text-[9px] !text-[var(--text-muted)]"
              >
                <span>No</span>
                <span>Tarih &amp; Saat</span>
                <span className="text-center">Karşılaşma</span>
                <span className="text-right">Saha</span>
              </div>

              <div className="divide-y divide-[var(--border-subtle)]">
                {listelenenMaclar.map((m, idx) => {
                  const { home, away } = parseMatchSides(m);
                  const sc = scoresMap[m.id];

                  const homeGoals =
                    sc?.home_goals !== null && sc?.home_goals !== undefined
                      ? sc.home_goals
                      : m.home_goals;
                  const awayGoals =
                    sc?.away_goals !== null && sc?.away_goals !== undefined
                      ? sc.away_goals
                      : m.away_goals;

                  const hasNumericScore =
                    homeGoals !== null &&
                    homeGoals !== undefined &&
                    awayGoals !== null &&
                    awayGoals !== undefined;

                  const scoreLabel = hasNumericScore
                    ? `${homeGoals} - ${awayGoals}`
                    : (m.score || "").trim() || "VS";

                  const hasScore = scoreLabel !== "VS";
                  const homeLogo = logoCache.get(home) ?? null;
                  const awayLogo = logoCache.get(away) ?? null;

                  return (
                    <div
                      key={m.id}
                      className="k-kilcik sm:grid-cols-[2.5rem_8rem_1fr_9rem] grid-cols-1 items-center"
                    >
                      <span
                        className="hidden sm:block k-kilcik-no text-sm"
                        aria-hidden="true"
                      >
                        {String(idx + 1).padStart(2, "0")}
                      </span>

                      <div className="space-y-0.5 min-w-0">
                        <div className="k-koz text-[10px] !text-[var(--text-primary)]">
                          {formatDateTR(m.event_date, m.match_time)}
                        </div>
                        <span className="inline-flex px-2 py-0.5 rounded-md bg-[var(--brand-red)] text-white text-[10px] font-black w-fit">
                          {normalizeGroupLabel(m.age_group)}
                        </span>
                      </div>

                      <div className="font-extrabold text-xs sm:text-sm text-[var(--text-primary)] min-w-0 grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1fr)] items-center gap-2">
                        <div className="flex items-center justify-end gap-2 min-w-0 text-right">
                          <span className="truncate">{home}</span>
                          <TeamLogoBadge teamName={home} logoUrl={homeLogo} />
                        </div>

                        <span
                          className={`mx-auto w-16 py-0.5 rounded-md border text-xs font-black text-center shrink-0 k-sayi transition-colors ${
                            hasScore
                              ? "bg-[var(--brand-navy)] border-[var(--brand-navy)] text-white"
                              : "bg-[var(--bg-subtle)] border-[var(--border-strong)]"
                          }`}
                        >
                          {scoreLabel}
                        </span>

                        <div className="flex items-center justify-start gap-2 min-w-0 text-left">
                          <TeamLogoBadge teamName={away} logoUrl={awayLogo} />
                          <span className="truncate">{away}</span>
                        </div>
                      </div>

                      <div className="text-[11px] font-bold text-[var(--text-secondary)] sm:text-right truncate">
                        {m.location || "—"}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {aktifSekme === "puan" && puanSatirlari.length > 0 ? (
          <section className="k-artik p-5 sm:p-7 space-y-4">
            {/* Lig çipi tekrarı KALDIRILDI (17.12): lig seçimi sayfanın
                üstündeki yaş-grubu çiplerinden yapılır. Başlık hangi ligin
                tabloda olduğunu yazar. */}
            <div>
              <span className="k-koz text-[10px] block">/LİG SIRALAMASI</span>
              <h2 className="k-posta text-lg text-[var(--text-primary)]">
                Puan Durumu
                {aktifPuanLigi ? (
                  <span className="ml-2 text-xs align-middle text-[var(--text-muted)] font-bold">
                    • {aktifPuanLigi}
                  </span>
                ) : null}
                {aktifGrup && puanGruplari.length > 1 ? (
                  <span className="ml-2 text-xs align-middle text-[var(--text-muted)] font-bold">
                    • {aktifGrup.ad}
                  </span>
                ) : null}
              </h2>
            </div>

            {puanGruplari.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="k-koz text-[9px] !text-[var(--text-muted)] mr-1">
                  GRUP
                </span>
                {puanGruplari.map((g) => {
                  const aktif = aktifGrup?.ad === g.ad;
                  return (
                    <button
                      key={g.ad}
                      type="button"
                      onClick={() => setGrupSecim(g.ad)}
                      className={`px-3 py-1 rounded-xl text-[11px] font-extrabold transition-colors cursor-pointer ${
                        aktif
                          ? "bg-[var(--brand-red)] text-white"
                          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:border-[var(--brand-red)]"
                      }`}
                    >
                      {g.ad}
                      <span className={aktif ? "text-amber-200" : "text-[var(--text-muted)]"}>
                        {" "}
                        • {g.takimSayisi} takım
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {aktifGrup && aktifGrup.basladiMi === false ? (
              <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-2 text-[11px] font-bold text-[var(--text-secondary)]">
                Bu lig henüz başlamadı — tablo planlanan maçlardaki takımlardan
                oluşturuldu; maçlar oynandıkça puanlar dolar.
              </p>
            ) : null}

            {/*
              HİZALAMA: table-fixed + colgroup ile kolon genişlikleri sabit;
              takım sola, sayısal kolonlar (O G B M A.Gol Y.Gol AV P) sağa
              hizalı, rozet kolonu ortalanmış. k-sayi → font-variant-numeric:
              tabular-nums (sayılar aynı genişlikte, kolonlar kaymaz).
            */}
            <div className="max-h-[32rem] overflow-auto -mx-1 px-1">
              <table className="w-full min-w-[620px] table-fixed border-separate border-spacing-0">
                <colgroup>
                  <col className="w-9" />
                  <col />
                  <col className="w-10" />
                  <col className="w-10" />
                  <col className="w-10" />
                  <col className="w-10" />
                  <col className="w-12" />
                  <col className="w-12" />
                  <col className="w-12" />
                  <col className="w-11" />
                  <col className="w-20" />
                </colgroup>
                <thead>
                  <tr className="k-koz text-[9px] !text-[var(--text-muted)]">
                    <th scope="col" className="sticky top-0 z-10 text-center font-extrabold py-2 px-2 bg-[var(--bg-surface)] border-b border-[var(--border-strong)]">
                      #
                    </th>
                    <th scope="col" className="sticky top-0 z-10 text-left font-extrabold py-2 px-2 bg-[var(--bg-surface)] border-b border-[var(--border-strong)]">
                      Takım
                    </th>
                    {["O", "G", "B", "M", "A.Gol", "Y.Gol", "AV", "P"].map((k) => (
                      <th
                        key={k}
                        scope="col"
                        className="sticky top-0 z-10 text-right font-extrabold py-2 px-2 bg-[var(--bg-surface)] border-b border-[var(--border-strong)] k-sayi"
                      >
                        {k}
                      </th>
                    ))}
                    <th scope="col" className="sticky top-0 z-10 text-center font-extrabold py-2 px-2 bg-[var(--bg-surface)] border-b border-[var(--border-strong)]">
                      {finalGrubuMu ? "Şampiyon" : yukselmeLigiMi ? "Yükselme" : "Playoff"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {puanSatirlari.map((s, i) => {
                    const ikbalMi = i === ikbalSira;
                    const toplam = puanSatirlari.length;
                    // BANT KURALI (İKİ UÇ BİRLİKTE — mobil PuanDurumuCard.tsx
                    // aynı kuralı uygular): yaş gruplarında her grubun İLK 2
                    // TAKIMI yeşil = PLAYOFF; Süper Amatör & 1. Amatör'de
                    // play-off yok — İLK 1 TAKIM yeşil = 1. SIRAYA YÜKSELME.
                    // Düşme bandı (kırmızı, son 2) tamamen kalktı: ligde
                    // düşme hattı yoktur. BAŞLAMAMIŞ ligde bant YOK.
                    // FİNAL GRUBU'nda bant tek takım ve ALTIN (şampiyonluk);
                    // diğer liglerde yeşil playoff/yükselme bandı.
                    const bantGenisligi = finalGrubuMu || yukselmeLigiMi ? 1 : 2;
                    const playoffMi =
                      aktifGrup?.basladiMi !== false &&
                      toplam >= 4 &&
                      i < bantGenisligi;
                    const kenar = ikbalMi
                      ? "border-l-[3px] border-l-[var(--brand-red)]"
                      : playoffMi
                        ? finalGrubuMu
                          ? "border-l-[3px] border-l-amber-500"
                          : "border-l-[3px] border-l-emerald-500"
                        : "border-l-[3px] border-l-transparent";
                    const zemin = ikbalMi
                      ? "bg-[var(--brand-navy-soft)]"
                      : playoffMi
                        ? finalGrubuMu
                          ? "bg-amber-400/[0.10]"
                          : "bg-emerald-500/[0.07]"
                        : i % 2 === 1
                          ? "bg-[var(--bg-subtle)]"
                          : "";
                    const tdTaban = "py-2 px-2 border-b border-[var(--border-subtle)]";
                    const sayiHucre = `${tdTaban} text-right text-xs font-bold text-[var(--text-secondary)] k-sayi`;
                    return (
                      <tr
                        key={s.team}
                        className={`transition-colors hover:bg-[var(--brand-navy-soft)] last:[&>td]:border-b-0 ${zemin}`}
                      >
                        <td className={`${tdTaban} ${kenar} text-center text-[11px] font-bold text-[var(--text-muted)] k-sayi`}>
                          {i + 1}
                        </td>
                        <td className={`${tdTaban} ${ikbalMi ? "font-extrabold" : ""}`}>
                          <div className="flex items-center gap-2 min-w-0">
                            <TeamLogoBadge teamName={s.team} logoUrl={resolveTeamLogoUrl(s.team)} />
                            <span
                              className={`text-xs font-extrabold truncate ${
                                ikbalMi ? "text-[var(--brand-ink)]" : "text-[var(--text-primary)]"
                              }`}
                            >
                              {s.team}
                            </span>
                            {ikbalMi ? (
                              <span className="px-1.5 py-0.5 rounded-md bg-[var(--brand-red)] text-white text-[9px] font-black shrink-0">
                                KULÜBÜMÜZ
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className={sayiHucre}>{s.played}</td>
                        <td className={sayiHucre}>{s.won}</td>
                        <td className={sayiHucre}>{s.drawn}</td>
                        <td className={sayiHucre}>{s.lost}</td>
                        <td className={sayiHucre}>{s.goalsFor}</td>
                        <td className={sayiHucre}>{s.goalsAgainst}</td>
                        <td className={sayiHucre}>
                          {s.goalDiff > 0 ? `+${s.goalDiff}` : s.goalDiff}
                        </td>
                        <td className={`${tdTaban} text-right text-sm font-black text-[var(--text-primary)] k-sayi`}>{s.points}</td>
                        <td className={`${tdTaban} text-center`}>
                          {playoffMi ? (
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded-md border text-[9px] font-black whitespace-nowrap ${
                                finalGrubuMu
                                  ? "bg-amber-400/15 border-amber-500/50 text-amber-700"
                                  : "bg-emerald-600/15 border-emerald-600/40 text-emerald-700"
                              }`}
                            >
                              {finalGrubuMu ? "ŞAMPİYON" : yukselmeLigiMi ? "1. SIRA" : "PLAYOFF"}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[10px] font-bold text-[var(--text-muted)]">
              {puanSatirlari.length >= 4 ? (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-2.5 h-2.5 rounded-sm inline-block ${
                      finalGrubuMu ? "bg-amber-400/80" : "bg-emerald-500/70"
                    }`}
                    aria-hidden="true"
                  />
                  {finalGrubuMu
                    ? "1. Sıra — Şampiyon"
                    : yukselmeLigiMi
                      ? "1. Sıra — Yükselme"
                      : "İlk 2 — Playoff'a yükselir"}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[var(--brand-navy-soft)] border border-[var(--border-strong)] inline-block" aria-hidden="true" />
                Kulübümüz
              </span>
            </div>
            <p className="text-[10px] font-semibold text-[var(--text-muted)]">
              Sıralamada eşitlik bozma önceliği: puan → ikili averaj (kendi aralarındaki maçlar) →
              genel averaj → atılan gol. Skorlar Corumfit senkronu ve panel girişleriyle otomatik
              güncellenir. A/B grupları Corumfit'in grup başlığından (lig_grubu) okunur;
              etiket yoksa oynanan maçların bağlantısından otomatik ayrıştırılır ve lig tek
              küme oynuyorsa tek tablo gösterilir.{" "}
              {yukselmeLigiMi
                ? "Bu ligde play-off oynanmaz; ligi 1. sırada bitiren takım bir üst lige yükselir. Ligde düşme hattı yoktur."
                : "Gruplarını ilk 2 sırada bitiren takımlar play-off oynar; ligde düşme hattı yoktur."}
            </p>
          </section>
        ) : null}
      </Vitrin>
    </div>
  );
}