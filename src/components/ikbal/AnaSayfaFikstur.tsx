"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { motion, useReducedMotion } from "framer-motion";
import { TaskAssignment } from "@/types/club";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { resolveTeamLogoUrl } from "@/lib/team-logo-matcher";
import { SPRING } from "@/lib/motion";
import { kisaKod, sahaAdiMi } from "@/lib/mac-metni";
import {
  puanDurumuGruplari,
  puanLigEtiketi,
  type PuanMaaci,
} from "@/lib/puan-durumu";

export interface ClubMatchResult {
  id: string;
  title?: string | null;
  home_team?: string | null;
  away_team?: string | null;
  home_score?: number | null;
  away_score?: number | null;
  match_date?: string | null;
  age_group?: string | null;
  location?: string | null;
  created_at?: string | null;
}

type ExtendedTaskAssignment = TaskAssignment & {
  home_goals?: number | null;
  away_goals?: number | null;
  score?: string | null;
  lig_grubu?: string | null;
};

interface AnaSayfaFiksturProps {
  tasks: ExtendedTaskAssignment[];
  results?: ClubMatchResult[];
}

/**
 * MAÇ MERKEZİ sezon etiketi — FiksturView ile aynı dürüst karar: DB'de sezon
 * kolonu yok, tek gerçek sezon listelenir (sahte liste uydurulmaz).
 */
const SEZON_ETIKETI = "2026–2027";

function formatShortDateTime(
  rawDate?: string | null,
  rawTime?: string | null
): string {
  if (!rawDate) return "TARİH BEKLENİYOR";
  const clean = String(rawDate).trim().slice(0, 10);
  const parts = clean.split("-");
  const dateLabel =
    parts.length === 3 && parts[0].length === 4
      ? `${parts[2]}.${parts[1]}.${parts[0]}`
      : clean;
  const timeLabel = rawTime ? String(rawTime).trim().slice(0, 5) : "";
  return timeLabel ? `${dateLabel} • ${timeLabel}` : dateLabel;
}

function parseMatchKey(rawDate?: string | null, rawTime?: string | null): string {
  const datePart = (rawDate || "").trim().slice(0, 10);
  const timePart = (rawTime || "00:00").trim().slice(0, 5).padStart(5, "0");
  return `${datePart}T${timePart}`;
}

/**
 * epoch ms — TRT SABİT +03:00 ile. Vercel UTC'de çalıştığı için yerel parse
 * sunucu tarafında geri sayımı 3 saat kaydırırdı; sabit ofset her iki tarafta
 * da aynı anı üretir (Türkiye'de yaz saati uygulaması yok).
 */
function maçEpochMs(date?: string | null, time?: string | null): number | null {
  if (!date) return null;
  const d = String(date).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = (time || "00:00").trim().slice(0, 5);
  const hh = /^\d{1,2}:\d{2}$/.test(t) ? t.padStart(5, "0") : "00:00";
  const ms = new Date(`${d}T${hh}:00+03:00`).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function isMatchTask(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

function parseScoreFromString(
  raw?: string | null
): { home: number; away: number } | null {
  if (!raw) return null;
  const m = raw.trim().match(/(\d{1,2})\s*[-:x–]\s*(\d{1,2})/);
  if (!m) return null;
  return { home: Number(m[1]), away: Number(m[2]) };
}

function parseSides(title?: string | null): { left: string; right: string } {
  if (!title) return { left: "Çorum İkbal Spor", right: "Rakip Takım" };
  const parts = title
    .split(/\s*(?:\bvs\.?\b|[-–—])\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return { left: parts[0], right: parts[1] };
  }
  return { left: title.trim(), right: "Çorum İkbal Spor" };
}

function TeamCrest({ name, boyut = 44 }: { name: string; boyut?: number }) {
  const logoUrl = resolveTeamLogoUrl(name);
  if (logoUrl) {
    return (
      <Image
        src={logoUrl}
        alt={name}
        width={boyut}
        height={boyut}
        sizes={`${boyut}px`}
        style={{ width: boyut, height: boyut }}
        className="object-contain mx-auto bg-white rounded-xl p-1 border border-[var(--border-subtle)]"
      />
    );
  }
  return (
    <div
      style={{ width: boyut, height: boyut }}
      className="rounded-xl mx-auto bg-[var(--brand-navy)] text-white flex items-center justify-center font-black text-xs tracking-wider"
    >
      {kisaKod(name)}
    </div>
  );
}

/**
 * Ana sayfa geri sayımı (TS "Maç Merkezi" kartının İkbal uyarlaması).
 * SSR-güvenli: mount'tan önce iki taraf da aynı "--" iskeletini basar;
 * Date.now() ilk renderda basılırsa hydration uyuşmazlığı üretirdi.
 */
function AnaGeriSayim({ hedefMs }: { hedefMs: number }) {
  const [kalan, setKalan] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setKalan(hedefMs - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [hedefMs]);

  const satır = (degerler: string[]) => (
    <div className="grid grid-cols-4 items-end gap-1 text-center">
      {[
        [degerler[0], "GÜN"],
        [degerler[1], "SAAT"],
        [degerler[2], "DAKİKA"],
        [degerler[3], "SANİYE"],
      ].map(([deger, etiket], i) => (
        <div
          key={etiket}
          className={`flex flex-col items-center gap-1 ${
            i < 3 ? "border-r border-[var(--border-subtle)]" : ""
          }`}
        >
          <span className="k-sayi text-xl sm:text-2xl font-black text-[var(--brand-navy)] leading-none">
            {deger}
          </span>
          <span className="text-[8px] font-black uppercase tracking-wide text-[var(--text-muted)]">
            {etiket}
          </span>
        </div>
      ))}
    </div>
  );

  if (kalan === null) return satır(["--", "--", "--", "--"]);
  if (kalan <= 0) {
    return (
      <div className="py-2 text-center text-sm font-black uppercase tracking-widest text-[var(--brand-red)]">
        Maç Başladı
      </div>
    );
  }
  const totalSn = Math.floor(kalan / 1000);
  return satır([
    String(Math.floor(totalSn / 86400)),
    String(Math.floor((totalSn % 86400) / 3600)).padStart(2, "0"),
    String(Math.floor((totalSn % 3600) / 60)).padStart(2, "0"),
    String(totalSn % 60).padStart(2, "0"),
  ]);
}

export function AnaSayfaFikstur({ tasks, results = [] }: AnaSayfaFiksturProps) {
  const azaltilmis = useReducedMotion();

  // Saat İSTANBUL'a sabit: sunucu UTC'de, ziyaretçi UTC+3'te üretirse SSR ile
  // client ilk render farklı "yaklaşan maç" listesi basardı (hydration mismatch,
  // 17.12 denetimi #3). Intl ile iki taraf da aynı anahtarı üretir.
  const nowKey = useMemo(() => {
    const parts = new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const get = (t: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === t)?.value ?? "00";
    return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
  }, []);

  // Ana sayfa Maç Merkezi vitrini YALNIZ kulübümüzün maçlarını gösterir;
  // Corumfit senkronu lig genelinin tamamını yazdığı için süzgeç şarttır.
  const matchTasks = useMemo(
    () => tasks.filter((t) => isMatchTask(t.task_type) && ikbalMacMi(t)),
    [tasks]
  );

  const yasGruplari = useMemo(() => {
    const s = new Set<string>();
    for (const t of matchTasks) if (t.age_group) s.add(t.age_group);
    return [...s].sort((a, b) => a.localeCompare(b, "tr-TR"));
  }, [matchTasks]);

  // Takım seçimi fikstur sayfasıyla aynı mantık: seçim yoksa ilk yaş grubu.
  const [takim, setTakim] = useState<string>("");
  const aktifTakim = yasGruplari.includes(takim) ? takim : yasGruplari[0] ?? "";

  const filtreliMac = useMemo(
    () =>
      aktifTakim
        ? matchTasks.filter((t) => (t.age_group || "") === aktifTakim)
        : matchTasks,
    [matchTasks, aktifTakim]
  );

  // Sıradaki maç: seçili takvimin EN YAKIN tarihli gelecekteki maçı.
  const sonrakiMac = useMemo(() => {
    const aday = filtreliMac
      .filter(
        (t) =>
          t.event_date &&
          parseMatchKey(t.event_date, t.match_time) >= nowKey
      )
      .sort((a, b) =>
        parseMatchKey(a.event_date, a.match_time).localeCompare(
          parseMatchKey(b.event_date, b.match_time)
        )
      );
    return aday[0] ?? null;
  }, [filtreliMac, nowKey]);

  const sonrakiEpoch = sonrakiMac
    ? maçEpochMs(sonrakiMac.event_date, sonrakiMac.match_time)
    : null;

  const sonuclar = useMemo<ClubMatchResult[]>(() => {
    const resultById = new Map<string, ClubMatchResult>();
    for (const r of results) {
      if (r && r.id) resultById.set(r.id, r);
    }

    const fromTasks = [...filtreliMac]
      .filter((t) => {
        const parsedStr = parseScoreFromString(t.score);
        const hasTaskScore =
          (t.home_goals !== null && t.home_goals !== undefined) ||
          (t.away_goals !== null && t.away_goals !== undefined) ||
          parsedStr !== null ||
          Boolean(resultById.get(t.id));
        const isPast =
          Boolean(t.event_date) &&
          parseMatchKey(t.event_date, t.match_time) < nowKey;
        return hasTaskScore || isPast;
      })
      .sort((a, b) =>
        parseMatchKey(b.event_date, b.match_time).localeCompare(
          parseMatchKey(a.event_date, a.match_time)
        )
      )
      .slice(0, 3)
      .map((t) => {
        const matched = resultById.get(t.id);
        const parsedStr = parseScoreFromString(t.score);
        const sides = parseSides(t.title);
        const homeVal =
          matched?.home_score ??
          (t.home_goals !== null && t.home_goals !== undefined
            ? t.home_goals
            : parsedStr?.home ?? 0);
        const awayVal =
          matched?.away_score ??
          (t.away_goals !== null && t.away_goals !== undefined
            ? t.away_goals
            : parsedStr?.away ?? 0);

        return {
          id: t.id,
          title: t.title,
          home_team: matched?.home_team || t.home_team || sides.left,
          away_team: matched?.away_team || t.away_team || sides.right,
          home_score: homeVal,
          away_score: awayVal,
          match_date: matched?.match_date || t.event_date,
          age_group: matched?.age_group || t.age_group,
          location: matched?.location || t.location,
          created_at: matched?.created_at || t.created_at,
        };
      });

    if (fromTasks.length > 0) return fromTasks;

    return [...results]
      .filter((r) => !aktifTakim || (r.age_group || "") === aktifTakim)
      .sort((a, b) =>
        String(b.match_date || b.created_at || "").localeCompare(
          String(a.match_date || a.created_at || "")
        )
      )
      .slice(0, 3);
  }, [filtreliMac, results, nowKey, aktifTakim]);

  // Mini puan durumu: FiksturView ile aynı kütüphane (puan-durumu.ts).
  // Oynanmamış maçlar NaN taşır → kütüphane eler; BAŞLAMAMIŞ lig kararı
  // tarihlerle verilir. Seçili yaş grubunun ligi baz alınır.
  const puanDurumuKüçük = useMemo(() => {
    const resultById = new Map<string, ClubMatchResult>();
    for (const r of results) if (r && r.id) resultById.set(r.id, r);
    const meslar: PuanMaaci[] = [];
    for (const t of filtreliMac) {
      const sides = parseSides(t.title);
      const home = (t.home_team || sides.left).trim();
      const away = (t.away_team || sides.right).trim();
      if (!home || !away) continue;
      const matched = resultById.get(t.id);
      const parsedStr = parseScoreFromString(t.score);
      const hg = matched?.home_score ?? t.home_goals ?? parsedStr?.home;
      const ag = matched?.away_score ?? t.away_goals ?? parsedStr?.away;
      meslar.push({
        home,
        away,
        homeGoals: hg ?? NaN,
        awayGoals: ag ?? NaN,
        grup: t.lig_grubu ?? null,
        tarih: t.event_date ?? null,
      });
    }
    if (meslar.length === 0) return null;
    const gruplar = puanDurumuGruplari(meslar);
    return (
      gruplar.find((g) =>
        g.satirlar.some((s) =>
          s.team.toLocaleLowerCase("tr-TR").includes("ikbal")
        )
      ) ?? gruplar[0] ?? null
    );
  }, [filtreliMac, results]);

  const bosMu = !sonrakiMac && sonuclar.length === 0 && !puanDurumuKüçük;

  return (
    <section className="relative overflow-hidden rounded-3xl bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] p-6 sm:p-9 space-y-6 shadow-sm tabular-nums">
      {/* Saha dili: hero'nun santra teli burada da sürer — tek tel, sağ üstte */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-48 w-48 rounded-full border border-[var(--border-strong)] opacity-40"
      />

      {/* Başlık + sezon/takım seçimi (TS ana sayfa Maç Merkezi deseni) */}
      <div className="flex flex-col items-center text-center space-y-4">
        <div className="flex items-center gap-3 w-full max-w-md">
          <span className="h-px flex-1 bg-[var(--border-strong)]" />
          <h2 className="k-posta text-xl sm:text-2xl tracking-wider uppercase text-[var(--text-primary)]">
            Maç Merkezi
          </h2>
          <span className="h-px flex-1 bg-[var(--border-strong)]" />
        </div>
        <div className="flex flex-wrap items-end justify-center gap-3">
          <label className="flex flex-col gap-1 text-left">
            <span className="k-koz text-[9px] !text-[var(--text-muted)]">Sezon</span>
            <select
              value={SEZON_ETIKETI}
              disabled
              title="Tek aktif sezon — veritabanında sezon kolonu yoktur"
              className="appearance-none rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-extrabold text-[var(--text-secondary)] min-w-[8rem] cursor-not-allowed"
            >
              <option value={SEZON_ETIKETI}>{SEZON_ETIKETI}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-left">
            <span className="k-koz text-[9px] !text-[var(--text-muted)]">Takım</span>
            <select
              value={aktifTakim}
              onChange={(e) => setTakim(e.target.value)}
              className="appearance-none rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-extrabold text-[var(--text-primary)] min-w-[10rem] cursor-pointer"
            >
              {yasGruplari.map((grp) => (
                <option key={grp} value={grp}>
                  {grp}
                </option>
              ))}
              {yasGruplari.length === 0 ? (
                <option value="">Maç bulunmuyor</option>
              ) : null}
            </select>
          </label>
        </div>
      </div>

      {bosMu ? (
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
          Bu takım için yaklaşan maç veya maç kaydı bulunmuyor.
        </div>
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_19rem] gap-5 items-start">
          {/* YATAY RAY: sıradaki maç (gradyan çerçeveli geri sayım) + son sonuçlar */}
          <div className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory">
            {sonrakiMac && sonrakiEpoch ? (
              <motion.article
                initial={azaltilmis ? false : { opacity: 0, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={SPRING.keskin}
                className="relative shrink-0 w-[19.5rem] snap-start rounded-2xl p-[2px]"
                style={{
                  background:
                    "linear-gradient(135deg, var(--brand-navy) 0%, var(--brand-red) 100%)",
                }}
              >
                <div className="rounded-[14px] bg-[var(--bg-surface)] p-5 flex flex-col gap-4 h-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-[var(--brand-red)] text-white text-[10px] font-black">
                      {puanLigEtiketi(sonrakiMac.age_group)}
                    </span>
                    <span className="k-koz text-[9px] !text-[var(--text-muted)]">
                      SIRADAKİ MAÇ
                    </span>
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-2">
                    <div className="space-y-1 min-w-0">
                      <TeamCrest name={sonrakiMac.home_team || parseSides(sonrakiMac.title).left} />
                      <div className="text-[11px] font-extrabold text-center truncate">
                        {sonrakiMac.home_team || parseSides(sonrakiMac.title).left}
                      </div>
                    </div>
                    <div
                      aria-hidden="true"
                      className="k-buyukyazi text-lg text-[var(--brand-red-text)] opacity-70 self-center"
                    >
                      VS
                    </div>
                    <div className="space-y-1 min-w-0">
                      <TeamCrest name={sonrakiMac.away_team || parseSides(sonrakiMac.title).right} />
                      <div className="text-[11px] font-extrabold text-center truncate">
                        {sonrakiMac.away_team || parseSides(sonrakiMac.title).right}
                      </div>
                    </div>
                  </div>
                  <div className="text-center text-[11px] font-bold text-[var(--text-secondary)]">
                    {formatShortDateTime(sonrakiMac.event_date, sonrakiMac.match_time)}
                    {sonrakiMac.location && sahaAdiMi(sonrakiMac.location)
                      ? ` • ${sonrakiMac.location}`
                      : ""}
                  </div>
                  <div className="mt-auto pt-3 border-t border-[var(--border-subtle)]">
                    <AnaGeriSayim hedefMs={sonrakiEpoch} />
                  </div>
                </div>
              </motion.article>
            ) : null}

            {sonuclar.map((res) => {
              const sides = parseSides(
                res.title || `${res.home_team || ""} - ${res.away_team || ""}`
              );
              const homeName = res.home_team || sides.left;
              const awayName = res.away_team || sides.right;
              return (
                <motion.article
                  key={res.id}
                  whileHover={azaltilmis ? undefined : { y: -3 }}
                  transition={SPRING.keskin}
                  className="shrink-0 w-60 snap-start rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col gap-3 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold">
                    <span className="truncate text-[var(--text-secondary)]">
                      {formatShortDateTime(res.match_date || res.created_at, null)}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--brand-red-soft)] text-[var(--brand-red-text)] shrink-0">
                      MS
                    </span>
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div className="space-y-1 min-w-0">
                      <TeamCrest name={homeName} boyut={36} />
                      <div className="text-[10px] font-black text-center truncate">
                        {kisaKod(homeName)}
                      </div>
                    </div>
                    <div className="text-center px-1">
                      <div className="k-sayi text-xl font-black text-[var(--text-primary)] whitespace-nowrap">
                        {res.home_score ?? 0} - {res.away_score ?? 0}
                      </div>
                    </div>
                    <div className="space-y-1 min-w-0">
                      <TeamCrest name={awayName} boyut={36} />
                      <div className="text-[10px] font-black text-center truncate">
                        {kisaKod(awayName)}
                      </div>
                    </div>
                  </div>
                  <div className="text-[10px] font-bold text-[var(--text-muted)] truncate">
                    {res.age_group || "Geçmiş karşılaşma"}
                  </div>
                </motion.article>
              );
            })}
          </div>

          {/* MİNİ PUAN DURUMU — Takım | Averaj | Puan; kulüp satırı gradyan */}
          {puanDurumuKüçük ? (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="k-posta text-sm uppercase tracking-wider text-[var(--text-primary)]">
                  Puan Durumu
                </h3>
                <span className="k-koz text-[9px] !text-[var(--text-muted)]">
                  {aktifTakim ? puanLigEtiketi(aktifTakim) : "LİG"}
                  {puanDurumuKüçük.ad ? ` • ${puanDurumuKüçük.ad}` : ""}
                </span>
              </div>
              <div className="flex items-center justify-between k-koz text-[9px] !text-[var(--text-muted)] px-1.5 pb-1 border-b border-[var(--border-strong)]">
                <span>Takım</span>
                <span className="flex items-center k-sayi">
                  <span className="w-10 text-center">AVERAJ</span>
                  <span className="w-8 text-center">PUAN</span>
                </span>
              </div>
              <div className="max-h-[17rem] overflow-auto -mx-1 px-1 space-y-0.5">
                {puanDurumuKüçük.satirlar.map((s, i) => {
                  const ikbalMi = s.team
                    .toLocaleLowerCase("tr-TR")
                    .includes("ikbal");
                  return (
                    <div
                      key={s.team}
                      className={
                        ikbalMi
                          ? "flex items-center justify-between gap-2 rounded-lg px-2 py-1.5"
                          : `flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 ${
                              i % 2 === 1 ? "bg-[var(--bg-subtle)]" : ""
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
                      <span
                        className={`text-[11px] font-extrabold truncate ${
                          ikbalMi ? "text-white" : "text-[var(--text-primary)]"
                        }`}
                      >
                        {i + 1}. {s.team}
                      </span>
                      <span
                        className={`flex items-center shrink-0 k-sayi text-[11px] font-bold ${
                          ikbalMi ? "text-white" : "text-[var(--text-secondary)]"
                        }`}
                      >
                        <span className="w-10 text-center">
                          {s.played > 0
                            ? s.goalDiff > 0
                              ? `+${s.goalDiff}`
                              : s.goalDiff
                            : "-"}
                        </span>
                        <span className="w-8 text-center font-black">{s.points}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
              {puanDurumuKüçük.basladiMi === false ? (
                <p className="text-[9px] font-bold text-[var(--text-muted)] leading-snug">
                  Lig henüz başlamadı — sıralama planlanan maçlara göre; puanlar
                  maçlar oynandıkça dolar.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* Alt bölme çizgileri + Maç Merkezine Git (köşeli ok, hover'da gradyan) */}
      <div className="flex items-center gap-4 pt-1">
        <span className="h-px flex-1 bg-[var(--border-strong)]" />
        <Link
          href="/fikstur"
          className="inline-flex items-center gap-2 rounded-xl bg-[var(--brand-navy)] px-6 py-3 text-xs font-black uppercase tracking-wider text-white transition-all duration-200 hover:shadow-lg hover:bg-[linear-gradient(90deg,var(--brand-navy),var(--brand-red))] cursor-pointer"
        >
          Maç Merkezine Git
          <svg
            className="w-3.5 h-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M7 17 17 7" />
            <path d="M9 7h8v8" />
          </svg>
        </Link>
        <span className="h-px flex-1 bg-[var(--border-strong)]" />
      </div>
    </section>
  );
}
