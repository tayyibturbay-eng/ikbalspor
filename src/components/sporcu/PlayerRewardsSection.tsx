"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Iskelet } from "@/components/ikbal/Motion";
import { OTURUM_YOK_MESAJI, oyuncuOturumu, sporcuIstem } from "@/lib/player-api";

/**
 * 🏆 ÖDÜLLERİM — sporcu panelinin birleşik ödül bölümü (web).
 *
 * Mobil Ana Sayfa'daki birleşik ödül şeridinin web karşılığıdır (kullanıcı
 * kuralı: "sadece bir platformda özellik kalmasın"). Yalnız websa başka türlü
 * ALINAMAYACAK üç gerçek sunucu kaynağını toplar — bilerek eklenmeyenler:
 * tahmin ödülleri (web'de Maç Tahmini sekmesi + mobilde zaten var), refleks
 * lig durumu/ilk 5 (mobilde var; web dekorasyonu istenmedi):
 *   1. Refleks haftalık ödül → POST /api/refleks-odul  {islem:"listele"|"topla"}
 *   2. Kulüp Bonusu          → POST /api/yonetici-bonus {islem:"listele"|"topla"}
 *      (uç başka ekip tarafından yazılıyor; sözleşme: listele →
 *       {ok, liste:[{id,puan,aciklama,alindi,created_at}], bekleyenPuan},
 *       topla → {ok, adet, awardedPoints}. Uç henüz yoksa (404) kaynak SESSİZ
 *       devre dışı kalır — bölüm çökmez.)
 *   3. Hoş Geldin +20        → players.welcome_bonus_claimed falsesa gösterilir;
 *      claim: POST /api/player/record {islem:"hos-geldin"} (lib/player-api).
 *
 * Kimlik hiçbir istekte gövdeden gitmez: ikbal_player çerezi (credentials:
 * "include") + varsa x-player-session başlığı — src/lib/player-session.ts.
 */

const HOS_GELDIN_PUANI = 20;

type BekleyenBilgi = { adet: number; puan: number };

type ListeYanit = {
  ok?: boolean;
  error?: string;
  kod?: string;
};

type RefleksListeYanit = ListeYanit & {
  bekleyenAdet?: number;
  bekleyenPuan?: number;
};

type BonusListeYanit = ListeYanit & {
  liste?: Array<{
    id?: string;
    puan?: number;
    aciklama?: string;
    alindi?: boolean;
    created_at?: string;
  }>;
  bekleyenPuan?: number;
};

type ToplaYanit = ListeYanit & {
  adet?: number;
  awardedPoints?: number;
};

/** Çerezli + başlıklı POST: refleks-odul ve yonetici-bonus uçları aynı imzayı okur. */
async function sporcuPost<T extends ListeYanit>(
  url: string,
  govde: Record<string, unknown>
): Promise<{ durum: number; veri: T | null }> {
  try {
    const token = oyuncuOturumu();
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { "x-player-session": token } : {}),
      },
      credentials: "include",
      body: JSON.stringify(govde),
    });
    const veri = (await res.json().catch(() => null)) as T | null;
    return { durum: res.status, veri };
  } catch {
    return { durum: 0, veri: null };
  }
}

interface PlayerRewardsSectionProps {
  /** players.welcome_bonus_claimed — sayfadaki sporcu satırından gelir. */
  welcomeClaimed: boolean;
  /** En az bir ödül kartına işlendiğinde çağrılır (skill puanı + bayrak tazelenir). */
  onClaimed?: () => void;
}

export function PlayerRewardsSection({
  welcomeClaimed,
  onClaimed,
}: PlayerRewardsSectionProps) {
  const [refleks, setRefleks] = useState<BekleyenBilgi>({ adet: 0, puan: 0 });
  const [bonus, setBonus] = useState<BekleyenBilgi>({ adet: 0, puan: 0 });
  const [bonusKaynagiVar, setBonusKaynagiVar] = useState(true);
  const [oturumKaybi, setOturumKaybi] = useState(false);
  const [hazir, setHazir] = useState(false);
  const [toplaniyor, setToplaniyor] = useState(false);
  const [sonuc, setSonuc] = useState<{ ok: boolean; metin: string } | null>(
    null
  );

  const yukle = useCallback(async () => {
    const [ref, bon] = await Promise.all([
      sporcuPost<RefleksListeYanit>("/api/refleks-odul", { islem: "listele" }),
      sporcuPost<BonusListeYanit>("/api/yonetici-bonus", { islem: "listele" }),
    ]);

    let oturumKoptu = false;

    if (ref.durum === 401) {
      oturumKoptu = true;
    }
    if (ref.veri?.ok) {
      setRefleks({
        adet: Math.max(0, Math.trunc(Number(ref.veri.bekleyenAdet) || 0)),
        puan: Math.max(0, Math.trunc(Number(ref.veri.bekleyenPuan) || 0)),
      });
    } else {
      setRefleks({ adet: 0, puan: 0 });
    }

    if (bon.durum === 404 || bon.durum === 0) {
      // Uç henüz yayında değil (başka ekip yazıyor) ya da ağ hatası: sessiz.
      setBonusKaynagiVar(false);
      setBonus({ adet: 0, puan: 0 });
    } else if (bon.durum === 401) {
      oturumKoptu = true;
    } else if (bon.veri?.ok) {
      const bekleyenler = (bon.veri.liste || []).filter((b) => !b.alindi);
      const bekleyenToplam = bekleyenler.reduce(
        (top, b) => top + (Math.trunc(Number(b.puan) || 0)),
        0
      );
      setBonus({
        adet: bekleyenler.length,
        puan: Math.max(
          0,
          Math.trunc(Number(bon.veri.bekleyenPuan) || bekleyenToplam)
        ),
      });
    } else {
      setBonus({ adet: 0, puan: 0 });
    }

    setOturumKaybi(oturumKoptu);
    setHazir(true);
  }, []);

  useEffect(() => {
    void yukle();
  }, [yukle]);

  const hosGeldinBekliyor = !welcomeClaimed;
  const toplamAdet =
    refleks.adet + bonus.adet + (hosGeldinBekliyor ? 1 : 0);
  const toplamPuan =
    refleks.puan + bonus.puan + (hosGeldinBekliyor ? HOS_GELDIN_PUANI : 0);
  const bekleyenVar = toplamAdet > 0;

  const kaynakParcalari: string[] = [];
  if (refleks.adet > 0) kaynakParcalari.push(`Refleks ${refleks.adet}`);
  if (bonus.adet > 0) kaynakParcalari.push(`Kulüp Bonusu ${bonus.adet}`);
  if (hosGeldinBekliyor)
    kaynakParcalari.push(`Hoş Geldin +${HOS_GELDIN_PUANI}`);

  // Sıra sabit: Refleks → Kulüp Bonusu → Hoş Geldin. Kısmi başarı Türkçe
  // raporlanır; her turun sonunda listeler sunucudan tazelenir.
  const hepsiniTopla = useCallback(async () => {
    if (toplaniyor) return;
    setToplaniyor(true);
    setSonuc(null);
    let adet = 0;
    let puan = 0;
    const hatalar: string[] = [];

    if (refleks.adet > 0) {
      const r = await sporcuPost<ToplaYanit>("/api/refleks-odul", {
        islem: "topla",
      });
      if (r.durum === 401) {
        hatalar.push(OTURUM_YOK_MESAJI);
      } else if (r.veri?.ok) {
        adet += Math.trunc(Number(r.veri.adet) || 0);
        puan += Math.trunc(Number(r.veri.awardedPoints) || 0);
      } else {
        hatalar.push(r.veri?.error || "Refleks ödülleri toplanamadı.");
      }
    }

    if (bonusKaynagiVar && bonus.adet > 0) {
      const b = await sporcuPost<ToplaYanit>("/api/yonetici-bonus", {
        islem: "topla",
      });
      if (b.durum === 404) {
        setBonusKaynagiVar(false);
      } else if (b.durum === 401) {
        hatalar.push(OTURUM_YOK_MESAJI);
      } else if (b.veri?.ok) {
        adet += Math.trunc(Number(b.veri.adet) || 0);
        puan += Math.trunc(Number(b.veri.awardedPoints) || 0);
      } else {
        hatalar.push(b.veri?.error || "Kulüp bonusları toplanamadı.");
      }
    }

    if (hosGeldinBekliyor) {
      const h = await sporcuIstem("hos-geldin");
      if (h.ok) {
        adet += 1;
        puan += Math.trunc(Number(h.awardedPoints) || HOS_GELDIN_PUANI);
      } else if (h.kod === "already_claimed") {
        // Zaten alınmış: hata değil — sayfa tazelemesi bayrağı düzeltecek.
      } else if (h.durum === 401) {
        hatalar.push(OTURUM_YOK_MESAJI);
      } else {
        hatalar.push(h.error || "Hoş geldin hediyesi aktarılamadı.");
      }
    }

    await yukle();
    if (adet > 0) onClaimed?.();

    if (adet > 0 && hatalar.length === 0) {
      setSonuc({
        ok: true,
        metin: `${adet} ödül toplandı; +${puan} puan kartına işlendi.`,
      });
    } else if (adet > 0) {
      setSonuc({
        ok: false,
        metin: `${adet} ödül toplandı (+${puan} puan); kalanlar alınamadı: ${hatalar[0]}`,
      });
    } else {
      setSonuc({
        ok: false,
        metin: hatalar[0] || "Toplanacak ödül bulunamadı. Lütfen tekrar deneyin.",
      });
    }
    setToplaniyor(false);
  }, [
    toplaniyor,
    refleks.adet,
    bonus.adet,
    bonusKaynagiVar,
    hosGeldinBekliyor,
    yukle,
    onClaimed,
  ]);

  const amber = bekleyenVar && hazir && !oturumKaybi;

  return (
    <section
      aria-label="Ödüllerim"
      className={`k-artik p-4 sm:p-5 transition-colors duration-150 ${
        bekleyenVar && hazir ? "opacity-100" : "opacity-90"
      }`}
      style={
        amber
          ? {
              backgroundColor: "var(--status-warning-bg)",
              borderColor:
                "color-mix(in srgb, var(--status-warning-text) 32%, transparent)",
            }
          : undefined
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xl leading-none shrink-0" aria-hidden="true">
            🏆
          </span>
          <div className="min-w-0">
            <span className="k-koz text-koz block">Ödüllerim</span>
            {!hazir ? (
              <Iskelet className="h-4 w-48 mt-2" radius={8} />
            ) : oturumKaybi ? (
              <p className="text-xs font-extrabold text-[var(--status-warning-text)] mt-1">
                {OTURUM_YOK_MESAJI}
              </p>
            ) : bekleyenVar ? (
              <>
                <p className="text-sm font-black text-[var(--status-warning-text)] mt-0.5">
                  {toplamAdet} ödülün seni bekliyor
                </p>
                <p className="text-[11px] font-bold text-[var(--status-warning-text)] mt-0.5">
                  +{toplamPuan} puan · {kaynakParcalari.join(" · ")}
                </p>
              </>
            ) : (
              <p className="text-xs font-bold text-[var(--text-secondary)] mt-1">
                Bekleyen ödül yok.
              </p>
            )}
          </div>
        </div>

        {bekleyenVar && hazir && !oturumKaybi ? (
          <button
            type="button"
            onClick={() => void hepsiniTopla()}
            disabled={toplaniyor}
            aria-busy={toplaniyor}
            className="k-buton k-buton--lacivert text-xs sm:text-sm shrink-0 disabled:opacity-60 disabled:cursor-wait"
          >
            {toplaniyor ? "Toplanıyor…" : "Hepsini Topla"}
          </button>
        ) : null}
      </div>

      {/* aria-live bölgesi baştan DOM'da durur; sonuç duyurulur. */}
      <p
        aria-live="polite"
        className={
          sonuc
            ? `mt-3 text-xs font-extrabold ${
                sonuc.ok
                  ? "text-[var(--status-success-text)]"
                  : "text-[var(--status-danger-text)]"
              }`
            : "sr-only"
        }
      >
        {sonuc?.metin ?? ""}
      </p>
    </section>
  );
}
