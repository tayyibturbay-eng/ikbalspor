"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Iskelet } from "@/components/ikbal/Motion";
import { createClient } from "@/lib/supabase/client";
import { fetchFixtureData, type FixtureRow, type MatchScoreRow } from "@/lib/fixture-data";
import { playerMatchesAgeGroup, yasGrubuKumesi } from "@/lib/club-sync";
import {
  kulupSiraBul,
  puanDurumuGruplari,
  puanLigEtiketi,
  type PuanGrubu,
  type PuanMaaci,
} from "@/lib/puan-durumu";

/**
 * PUAN DURUMU — sporcu panelinin lig tablosu bölümü (web).
 *
 * Kullanıcı isteği 17.12.2026: "Puan durumu ve fikstürü nerede görecez?
 * Sporcu kısmına da ekle." Fikstürün kendisi zaten herkese açık /fikstur
 * sayfasında (FikstürView) — buraya kopyalanmaz, yalnız kısa bağlantı verilir.
 *
 * Hesap HİÇBİR YERDE yeniden yazılmaz:
 *  - Sıra/ikili averaj/gruplama: src/lib/puan-durumu.ts (mobil ile BYTE-IDENTICAL
 *    kopya — ASLA değiştirilmez; gecerli + BAY filtreleri de bu kütüphanede).
 *  - Veri çekme: lib/fixture-data.fetchFixtureData — web fikstür sayfasının
 *    sayfalamalı kalıbı (tasks_assignments maç satırları + match_results
 *    skorları). RLS yok; publishable anahtar yeterli (bkz. /fikstur).
 *  - Lig kovası etiketi: puanLigEtiketi() (web fikstür + mobil kartla aynı).
 *  - Bant kuralı (mobil PuanDurumuCard.tsx ve FiksturView.tsx ile AYNI):
 *    yaş gruplarında ilk 2 = Playoff (P.O); SÜPER AMATÖR ve 1. Amatör'de
 *    play-off oynanmaz — 1. sıra YÜKSELME. Bant yalnız takım sayısı ≥ 4'te.
 *  - Kapsam: sporcunun age_group'una (+secondary) ait liglerin KOVASI tam
 *    lig olarak hesaplanır (tablo lig genelinin tamamına muhtaç), gösterilen
 *    ligler sporcunundur.
 */

const supabase = createClient();
const IKBAL_ARAMA = "ikbal";

/** FiksturView.tsx'teki AYNI maç satırı süzgeci (boş task_type eski kayıt → maç). */
function macSatiriMi(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

/** FiksturView.tsx'teki AYNY taraf ayrıştırma — kovalar birebir eşleşsin diye. */
function macTaraflari(row: FixtureRow): { home: string; away: string } {
  const explicitHome = (row.home_team || "").trim();
  const explicitAway = (row.away_team || "").trim();
  if (explicitHome && explicitAway) return { home: explicitHome, away: explicitAway };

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

/** Yükselme ligleri — FiksturView.tsx ve mobil PuanDurumuCard.tsx ile AYNI regex. */
function yukselmeLigiMi(ligAdi: string): boolean {
  const l = (ligAdi || "").toLocaleUpperCase("tr-TR");
  return l.includes("SÜPER AMATÖR") || /(^|[^0-9])1\s*\.?\s*AMATÖR/.test(l);
}

/** Satır sporcunun LİGİNDEN mi? Boş/"Tümü"/"Genel" satırlar lig değildir. */
function oyuncununLigiMi(
  playerAgeGroup?: string | null,
  playerSecondary?: string | null,
  satirAgeGroup?: string | null
): boolean {
  const kume = yasGrubuKumesi(satirAgeGroup);
  if (kume.length === 0 || kume.includes("TÜMÜ")) return false;
  return playerMatchesAgeGroup(
    { age_group: playerAgeGroup, secondary_age_group: playerSecondary } as Parameters<
      typeof playerMatchesAgeGroup
    >[0],
    satirAgeGroup
  );
}

type LigTablosu = {
  ad: string;
  gruplar: PuanGrubu[];
  /** Bu ligin herhangi bir kümesinde İkbal satırı var mı? */
  ikballi: boolean;
};

interface PlayerPuanDurumuSectionProps {
  playerAgeGroup?: string | null;
  playerSecondaryAgeGroup?: string | null;
}

export function PlayerPuanDurumuSection({
  playerAgeGroup,
  playerSecondaryAgeGroup,
}: PlayerPuanDurumuSectionProps) {
  const [skorlar, setSkorlar] = useState<Record<string, MatchScoreRow>>({});
  const [maclar, setMaclar] = useState<FixtureRow[]>([]);
  const [hazir, setHazir] = useState(false);
  const [basarisiz, setBasarisiz] = useState(false);
  const [manuelAcik, setManuelAcik] = useState<Record<string, boolean> | null>(
    null
  );

  useEffect(() => {
    let aktif = true;
    void (async () => {
      try {
        const veri = await fetchFixtureData(supabase);
        if (!aktif) return;
        const map: Record<string, MatchScoreRow> = {};
        for (const r of veri.scores) {
          if (r.match_id) map[r.match_id] = r;
        }
        setSkorlar(map);
        setMaclar(veri.matches);
      } catch {
        if (aktif) setBasarisiz(true);
      } finally {
        if (aktif) setHazir(true);
      }
    })();
    return () => {
      aktif = false;
    };
  }, []);

  // Lig kovası = FiksturView.puanLigleri ile AYNI yapı (skor çözümü: önce
  // match_results, yoksa görev satırının kendi skor kolonları; skorsuz maç
  // NaN → kütüphane BAŞLAMAMIŞ lig kararını kendi verir).
  const ligler: LigTablosu[] = useMemo(() => {
    const kova = new Map<string, PuanMaaci[]>();
    const sahip = new Map<string, boolean>();
    for (const m of maclar) {
      if (!macSatiriMi(m.task_type)) continue;
      const lig = puanLigEtiketi(m.age_group);
      const sc = skorlar[m.id];
      const hg =
        sc?.home_goals !== null && sc?.home_goals !== undefined
          ? sc.home_goals
          : m.home_goals;
      const ag =
        sc?.away_goals !== null && sc?.away_goals !== undefined
          ? sc.away_goals
          : m.away_goals;
      const oynanmis = hg !== null && hg !== undefined && ag !== null && ag !== undefined;
      const { home, away } = macTaraflari(m);
      const arr = kova.get(lig) ?? [];
      arr.push({
        home,
        away,
        homeGoals: oynanmis ? Number(hg) : NaN,
        awayGoals: oynanmis ? Number(ag) : NaN,
        grup: m.lig_grubu ?? null,
        tarih: m.event_date ?? null,
      });
      kova.set(lig, arr);
      if (
        oyuncununLigiMi(playerAgeGroup, playerSecondaryAgeGroup, m.age_group)
      ) {
        sahip.set(lig, true);
      }
    }

    const list: LigTablosu[] = [];
    for (const [ad, maclarLig] of kova) {
      if (!sahip.get(ad)) continue; // sporcunun yaşı bu lige ait değil
      const gruplar = puanDurumuGruplari(maclarLig); // BAY + gecerli filtreleri lib'te
      if (gruplar.length === 0) continue;
      const ikballi = gruplar.some((g) =>
        g.satirlar.some((s) =>
          s.team.toLocaleLowerCase("tr-TR").includes(IKBAL_ARAMA)
        )
      );
      list.push({ ad, gruplar, ikballi });
    }
    // İkbal'in tablosu öne, kalanı alfabetik (tr).
    list.sort((a, b) => {
      if (a.ikballi !== b.ikballi) return a.ikballi ? -1 : 1;
      return a.ad.localeCompare(b.ad, "tr");
    });
    return list;
  }, [maclar, skorlar, playerAgeGroup, playerSecondaryAgeGroup]);

  // Varsayılan açık: İkbal'in olduğu küme; yoksa ilk küme. Diğerleri kapalı.
  const varsayilanAcik = useMemo(() => {
    for (const lig of ligler) {
      for (const g of lig.gruplar) {
        if (kulupSiraBul(g.satirlar, IKBAL_ARAMA) >= 0)
          return `${lig.ad}::${g.ad}`;
      }
    }
    return ligler[0] ? `${ligler[0].ad}::${ligler[0].gruplar[0].ad}` : null;
  }, [ligler]);

  const acikMi = (key: string) =>
    manuelAcik ? Boolean(manuelAcik[key]) : key === varsayilanAcik;
  const degistir = (key: string) =>
    setManuelAcik((prev) => ({
      ...(prev ?? (varsayilanAcik ? { [varsayilanAcik]: true } : {})),
      [key]: !acikMi(key),
    }));

  const durumYazisi = (g: PuanGrubu): string => {
    if (g.basladiMi === false) return "Lig henüz başlamadı";
    const ikbalIdx = kulupSiraBul(g.satirlar, IKBAL_ARAMA);
    if (ikbalIdx >= 0)
      return `İkbal ${ikbalIdx + 1}. sıra • ${g.satirlar[ikbalIdx].points} puan`;
    const lider = g.satirlar[0];
    return lider ? `${lider.team} lider • ${lider.points} puan` : "";
  };

  let govde: React.ReactNode = null;
  if (!hazir) {
    govde = <Iskelet className="h-24 w-full" radius={16} />;
  } else if (basarisiz) {
    govde = (
      <p className="text-xs font-bold text-[var(--text-secondary)]">
        Puan durumu şu anda yüklenemedi.
      </p>
    );
  } else if (ligler.length === 0) {
    govde = (
      <p className="text-xs font-bold text-[var(--text-secondary)]">
        Sporcunun yaş grubunda puan durumu üreten lig bulunamadı.
      </p>
    );
  } else {
    govde = (
      <div className="space-y-2">
        {ligler.map((lig) => {
          const yukselme = yukselmeLigiMi(lig.ad);
          return (
            <div key={lig.ad}>
              {lig.gruplar.map((g) => {
                const key = `${lig.ad}::${g.ad}`;
                const acik = acikMi(key);
                const n = g.satirlar.length;
                const playoffBant = n >= 4 && g.basladiMi !== false;
                const bantUst = yukselme ? 1 : 2;
                const baslik = `${lig.ad}${g.ad ? ` • ${g.ad}` : ""} • ${n} takım`;
                return (
                  <div key={key} className="border border-[var(--border-subtle)] rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => degistir(key)}
                      aria-expanded={acik}
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left cursor-pointer transition-colors duration-150 hover:bg-[var(--bg-subtle)] ${
                        acik ? "bg-[var(--bg-subtle)]" : "bg-[var(--bg-surface)]"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-black text-[var(--text-primary)] truncate">
                          {baslik}
                        </span>
                        <span className="block text-[11px] font-bold text-[var(--text-secondary)] truncate">
                          {durumYazisi(g)}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`text-[var(--text-secondary)] text-sm shrink-0 transition-colors duration-150 ${
                          acik ? "rotate-90" : ""
                        }`}
                      >
                        ▸
                      </span>
                    </button>

                    {acik ? (
                      <div className="px-3.5 pb-3 pt-1 bg-[var(--bg-surface)]">
                        {g.basladiMi === false ? (
                          <p className="text-[11px] font-bold text-[var(--text-secondary)] py-1">
                            Bu lige skor girildikçe puan durumu burada oluşur.
                          </p>
                        ) : null}
                        <div className="overflow-x-auto">
                          <table className="w-full text-[11px] sm:text-xs tabular-nums border-collapse">
                            <thead>
                              <tr className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                                <th scope="col" className="py-1.5 pr-1 text-center font-extrabold w-6">
                                  #
                                </th>
                                <th scope="col" className="py-1.5 text-left font-extrabold">
                                  Takım
                                </th>
                                <th scope="col" className="py-1.5 pl-2 text-right font-extrabold w-7">
                                  O
                                </th>
                                <th scope="col" className="py-1 text-right font-extrabold w-7">
                                  G
                                </th>
                                <th scope="col" className="py-1 text-right font-extrabold w-7">
                                  B
                                </th>
                                <th scope="col" className="py-1 text-right font-extrabold w-7">
                                  M
                                </th>
                                <th scope="col" className="py-1 text-right font-extrabold w-10">
                                  AV
                                </th>
                                <th scope="col" className="py-1 text-right font-extrabold w-8">
                                  P
                                </th>
                                <th scope="col" className="py-1 pl-1 text-center font-extrabold w-11">
                                  {yukselme ? "YÜK" : "P.O"}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {g.satirlar.map((s, i) => {
                                const ikbalMi = s.team
                                  .toLocaleLowerCase("tr-TR")
                                  .includes(IKBAL_ARAMA);
                                const playoffMi =
                                  playoffBant && i < bantUst;
                                return (
                                  <tr
                                    key={s.team}
                                    className={`border-t border-[var(--border-subtle)] ${
                                      ikbalMi
                                        ? "bg-[var(--brand-navy-soft)]"
                                        : playoffMi
                                          ? "bg-[var(--status-success-bg)]"
                                          : ""
                                    }`}
                                  >
                                    <td className="py-1.5 pr-1 text-center text-[var(--text-secondary)]">
                                      {i + 1}
                                    </td>
                                    <td
                                      className={`py-1.5 pr-1 truncate max-w-[180px] ${
                                        ikbalMi
                                          ? "font-black text-[var(--brand-ink)]"
                                          : "font-bold text-[var(--text-primary)]"
                                      }`}
                                    >
                                      {s.team}
                                    </td>
                                    <td className="py-1.5 pl-2 text-right text-[var(--text-secondary)]">
                                      {s.played}
                                    </td>
                                    <td className="py-1 text-right text-[var(--text-secondary)]">
                                      {s.won}
                                    </td>
                                    <td className="py-1 text-right text-[var(--text-secondary)]">
                                      {s.drawn}
                                    </td>
                                    <td className="py-1 text-right text-[var(--text-secondary)]">
                                      {s.lost}
                                    </td>
                                    <td className="py-1 text-right text-[var(--text-secondary)]">
                                      {s.goalDiff > 0 ? `+${s.goalDiff}` : s.goalDiff}
                                    </td>
                                    <td className="py-1 text-right font-black text-[var(--text-primary)]">
                                      {s.points}
                                    </td>
                                    <td className="py-1 pl-1 text-center">
                                      {playoffMi ? (
                                        <span className="inline-block px-1.5 py-0.5 rounded-md bg-[var(--status-success-bg)] border border-[var(--border-subtle)] text-[9px] font-black text-[var(--status-success-text)]">
                                          {yukselme ? "1." : "P.O"}
                                        </span>
                                      ) : null}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
                          {playoffBant ? (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-[var(--text-secondary)]">
                              <span className="w-2.5 h-2.5 rounded-sm bg-[var(--status-success-bg)] border border-[var(--border-subtle)]" />
                              {yukselme ? "1. Sıra — Yükselme" : "İlk 2 — Playoff'a yükselir"}
                            </span>
                          ) : null}
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-[var(--text-secondary)]">
                            <span className="w-2.5 h-2.5 rounded-sm bg-[var(--brand-navy-soft)] border border-[var(--border-subtle)]" />
                            Kulübümüz
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <section
      aria-label="Puan Durumu"
      className="k-artik p-4 sm:p-5 transition-colors duration-150"
    >
      <div className="flex items-center justify-between gap-3 mb-3">
        <span className="k-koz text-koz">Puan Durumu</span>
        <Link
          href="/mac-merkezi"
          className="text-[11px] font-extrabold text-[var(--brand-ink)] hover:underline"
        >
          Maç Merkezi için →
        </Link>
      </div>
      {govde}
    </section>
  );
}
