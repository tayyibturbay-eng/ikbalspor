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
  /** Özet çekimi sürerken "maç kaydı yok" yerine iskelet gösterilir. */
  yukleniyor?: boolean;
}

/**
 * 18.12 (kullanıcı: "sayacı kaldıralım, gerekirse sonra ekleriz; puan durumunu
 * da kaldıralım; sezon seçme işini kaldır") — vitrin incelendi: geri sayım
 * kartı (farklı boyutu rayda asenkron duruyordu), mini puan durumu ve sezon
 * seçici KALDIRILDI. Kalan: takım seçimi + gerçek skorlu son maçlar + CTA.
 * Sayaç/standart kodları silindi; geri eklemek isterseniz git geçmişinde duruyor.
 */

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

function TeamCrest({ name, boyut = 36 }: { name: string; boyut?: number }) {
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
      className="rounded-xl mx-auto bg-[var(--brand-navy-fill)] text-white flex items-center justify-center font-black text-xs tracking-wider"
    >
      {kisaKod(name)}
    </div>
  );
}

/** Ray başlığı: nokta + küçük harfli etiket + incelen çizgi (saha dili). */
function RayEtiket({ metin, ton }: { metin: string; ton: "navy" | "kirmizi" }) {
  return (
    <div className="flex items-center gap-2">
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
          ton === "navy" ? "bg-[var(--brand-navy-fill)]" : "bg-[var(--brand-red-text)]"
        }`}
      />
      <span className="k-koz text-[9px] !text-[var(--text-muted)] whitespace-nowrap">
        {metin}
      </span>
      <span className="h-px flex-1 bg-[var(--border-subtle)]" />
    </div>
  );
}

export function AnaSayfaFikstur({
  tasks,
  results = [],
  yukleniyor = false,
}: AnaSayfaFiksturProps) {
  const azaltilmis = useReducedMotion();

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

  // Skor kararı TEK KAYNAK (fikstür + sonuçlar aynı süzgeci paylaşır):
  // match_results satırı → tasks_assignments gol kolonları → başlıktaki skor
  // metni. 18.12 onarımı: skoru olmayan maç asla "MS 0–0" kartı olmaz.
  const resultById = useMemo(() => {
    const m = new Map<string, ClubMatchResult>();
    for (const r of results) {
      if (r && r.id) m.set(r.id, r);
    }
    return m;
  }, [results]);

  const skorluIdler = useMemo(() => {
    const s = new Set<string>();
    for (const t of filtreliMac) {
      if (
        (t.home_goals !== null && t.home_goals !== undefined) ||
        (t.away_goals !== null && t.away_goals !== undefined) ||
        parseScoreFromString(t.score) !== null ||
        resultById.has(t.id)
      ) {
        s.add(t.id);
      }
    }
    return s;
  }, [filtreliMac, resultById]);

  // "Şimdi" ÇEKİMDE DEĞİL, mount sonrası gelir: sunucu/istemci saati
  // farklıysa ilk render birebir aynı kalmalı (hydration sözleşmesi).
  const [simdi, setSimdi] = useState("");
  useEffect(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    setSimdi(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
        d.getHours()
      )}:${pad(d.getMinutes())}`
    );
  }, []);

  // FİKSTÜR — 19.12 (kullanıcı: "ana sayfada sadece sonuçlar var, fikstür de
  // olmalı"): kesin skoru OLMAYAN ve saati geçmemiş maçlar, en yakından 4.
  const fikstur = useMemo(
    () =>
      [...filtreliMac]
        .filter((t) => !skorluIdler.has(t.id))
        .sort((a, b) =>
          parseMatchKey(a.event_date, a.match_time).localeCompare(
            parseMatchKey(b.event_date, b.match_time)
          )
        )
        .filter((t) => !simdi || parseMatchKey(t.event_date, t.match_time) >= simdi)
        .slice(0, 4),
    [filtreliMac, skorluIdler, simdi]
  );

  // SONUÇLAR — 18.12 ONARIM: yalnız GERÇEK skor verisi olan maçlar listelenir.
  // Eskiden skoru olmayan geçmiş maçlar da girip sahte "MS 0 – 0" kartı
  // basıyordu (isPast dalı + ?? 0).
  const sonuclar = useMemo<ClubMatchResult[]>(() => {
    const fromTasks = [...filtreliMac]
      .filter((t) => skorluIdler.has(t.id))
      .sort((a, b) =>
        parseMatchKey(b.event_date, b.match_time).localeCompare(
          parseMatchKey(a.event_date, a.match_time)
        )
      )
      .slice(0, 4)
      .map((t) => {
        const matched = resultById.get(t.id);
        const parsedStr = parseScoreFromString(t.score);
        const sides = parseSides(t.title);
        const homeVal =
          matched?.home_score ??
          (t.home_goals !== null && t.home_goals !== undefined
            ? t.home_goals
            : (parsedStr?.home ?? null));
        const awayVal =
          matched?.away_score ??
          (t.away_goals !== null && t.away_goals !== undefined
            ? t.away_goals
            : (parsedStr?.away ?? null));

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
      .slice(0, 4);
  }, [filtreliMac, skorluIdler, resultById, results, aktifTakim]);

  return (
    <section className="relative overflow-hidden rounded-3xl bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] p-6 sm:p-9 space-y-6 shadow-sm tabular-nums">
      {/* Saha dili: hero'nun santra teli burada da sürer — tek tel, sağ üstte */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-48 w-48 rounded-full border border-[var(--border-strong)] opacity-40"
      />

      {/* Başlık + takım seçimi (sezon seçici 18.12'de kaldırıldı) */}
      <div className="flex flex-col items-center text-center space-y-4">
        <div className="flex items-center gap-3 w-full max-w-md">
          <span className="h-px flex-1 bg-[var(--border-strong)]" />
          <h2 className="k-posta text-xl sm:text-2xl tracking-wider uppercase text-[var(--text-primary)]">
            Maç Merkezi
          </h2>
          <span className="h-px flex-1 bg-[var(--border-strong)]" />
        </div>
        {yasGruplari.length > 1 ? (
          <div className="flex flex-wrap items-end justify-center gap-3">
            <label className="flex flex-col gap-1 text-left">
              <span className="k-koz text-[9px] !text-[var(--text-muted)]">
                Takım
              </span>
              <select
                value={aktifTakim}
                onChange={(e) => setTakim(e.target.value)}
                className="k-secim rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-extrabold text-[var(--text-primary)] min-w-[10rem] cursor-pointer"
              >
                {yasGruplari.map((grp) => (
                  <option key={grp} value={grp}>
                    {grp}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
      </div>

      {fikstur.length === 0 && sonuclar.length === 0 ? (
        yukleniyor ? (
          <div className="space-y-4" aria-hidden="true">
            <div className="k-iskelet h-20 w-full" style={{ borderRadius: 16 }} />
            <div className="flex gap-4 overflow-hidden">
              <div className="k-iskelet h-24 w-64 shrink-0" style={{ borderRadius: 16 }} />
              <div className="k-iskelet h-24 w-64 shrink-0" style={{ borderRadius: 16 }} />
              <div className="k-iskelet h-24 w-64 shrink-0" style={{ borderRadius: 16 }} />
            </div>
          </div>
        ) : (
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs sm:text-sm font-bold text-[var(--text-secondary)]">
          Bu takım için maç kaydı bulunmuyor.
        </div>
        )
      ) : (
        <div className="space-y-6">
          {fikstur.length > 0 ? (
            <div className="space-y-3">
              <RayEtiket metin="Sıradaki Maçlar" ton="navy" />
              <div className="flex gap-4 overflow-x-auto pb-2 snap-x">
                {fikstur.map((t) => {
                  const sides = parseSides(t.title);
                  const homeName = t.home_team || sides.left;
                  const awayName = t.away_team || sides.right;
                  const saat = t.match_time ? String(t.match_time).trim().slice(0, 5) : "--:--";
                  return (
                    <motion.article
                      key={`f-${t.id}`}
                      whileHover={azaltilmis ? undefined : { y: -3 }}
                      transition={SPRING.keskin}
                      className="shrink-0 w-60 snap-start rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 flex flex-col gap-3 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold">
                        <span className="truncate text-[var(--text-secondary)]">
                          {formatShortDateTime(t.event_date, t.match_time)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[var(--brand-navy-fill)] text-white shrink-0">
                          FİKSTÜR
                        </span>
                      </div>
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                        <div className="space-y-1 min-w-0">
                          <TeamCrest name={homeName} />
                          <div className="text-[10px] font-black text-center truncate">
                            {kisaKod(homeName)}
                          </div>
                        </div>
                        <div className="text-center px-1">
                          <div className="k-sayi text-xl font-black text-[var(--text-primary)] whitespace-nowrap">
                            {saat}
                          </div>
                          <div className="text-[9px] font-black text-[var(--text-muted)] tracking-widest">
                            VS
                          </div>
                        </div>
                        <div className="space-y-1 min-w-0">
                          <TeamCrest name={awayName} />
                          <div className="text-[10px] font-black text-center truncate">
                            {kisaKod(awayName)}
                          </div>
                        </div>
                      </div>
                      <div className="text-[10px] font-bold text-[var(--text-muted)] truncate">
                        {t.age_group || "Yaklaşan maç"}
                        {t.location && sahaAdiMi(t.location) ? ` • ${t.location}` : ""}
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            </div>
          ) : null}

          {sonuclar.length > 0 ? (
            <div className="space-y-3">
              <RayEtiket metin="Son Sonuçlar" ton="kirmizi" />
              <div className="flex gap-4 overflow-x-auto pb-2 snap-x">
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
                    <TeamCrest name={homeName} />
                    <div className="text-[10px] font-black text-center truncate">
                      {kisaKod(homeName)}
                    </div>
                  </div>
                  <div className="text-center px-1">
                    <div className="k-sayi text-xl font-black text-[var(--text-primary)] whitespace-nowrap">
                      {res.home_score ?? "–"} - {res.away_score ?? "–"}
                    </div>
                  </div>
                  <div className="space-y-1 min-w-0">
                    <TeamCrest name={awayName} />
                    <div className="text-[10px] font-black text-center truncate">
                      {kisaKod(awayName)}
                    </div>
                  </div>
                </div>
                <div className="text-[10px] font-bold text-[var(--text-muted)] truncate">
                  {res.age_group || "Geçmiş karşılaşma"}
                  {res.location && sahaAdiMi(res.location)
                    ? ` • ${res.location}`
                    : ""}
                </div>
              </motion.article>
            );
                })}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Alt bölme çizgileri + Maç Merkezine Git (köşeli ok, hover'da gradyan) */}
      <div className="flex items-center gap-4 pt-1">
        <span className="h-px flex-1 bg-[var(--border-strong)]" />
        {/* 29.12: hover'daki lacivert→kırmızı gradyan kalktı — gradyan zemin
            renk geçişini animasyonlayamadığı için hover'da "patlıyor" ve
            gradyan buton kalıbı site diline yabancı. Artık düz marka
            kırmızısına 200ms'de geçiyor; ok hover'da köşegen kayıyor. */}
        <Link
          href="/mac-merkezi"
          className="group inline-flex items-center gap-2 rounded-xl bg-[var(--brand-navy-fill)] px-6 py-3 text-xs font-black uppercase tracking-wider text-white transition-[background-color,box-shadow,transform] duration-200 hover:bg-[var(--brand-red)] hover:shadow-lg cursor-pointer"
        >
          Maç Merkezine Git
          <svg
            className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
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
