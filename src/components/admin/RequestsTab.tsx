"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubTables } from "@/lib/realtime-club";
import { MembershipRequest, POSITIONS } from "@/types/club";
import {
  calcAgeGroupFromBirthDate,
  formatDateTimeTR,
} from "@/lib/club-utils";
import { isPendingStatus } from "@/lib/membership-status";
import { SPRING } from "@/lib/motion";
import { useOnay } from "@/components/ui/OnayDialog";
import { PlayerSearchInput } from "@/components/admin/PlayerPicker";

const supabase = createClient();

/**
 * Yetkili /api/* çağrıları için kimlik başlıkları.
 * Antrenörler HttpOnly `ikbal_staff` çerezini tarayıcı otomatik gönderir;
 * Supabase Auth ile giriş yapan yönetici için access token Bearer olarak eklenir.
 * K2 §c: başlıklar artık salt-okuma GET /api/admin/requests için de
 * kullanılıyor (personeliDogrula aynı kapıyı doğrular).
 */
async function personelBasliklari(): Promise<Record<string, string>> {
  const basliklar: Record<string, string> = { "Content-Type": "application/json" };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) basliklar.Authorization = `Bearer ${token}`;
  return basliklar;
}

async function panoyaKopyala(metin: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(metin);
    return true;
  } catch {
    return false;
  }
}

interface RequestsTabProps {
  /**
   * K2 §c: artık YALNIZ ilk boyama (hydration) için — doğruluk kaynağı uç
   * (GET /api/admin/requests). Ebeveyn kendi membership_requests okumasını
   * göçtüğünde bu prop tamamen kaldırılabilir; opsiyonel olduğu için o güne
   * dek tsc'yi kırmez.
   */
  requests?: MembershipRequest[];
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
  /**
   * Ebeveynin tam tazeleme tetikleyicisi (talepler sekmesinin bekleyen rozet
   * sayacı + diğer sekmeler). Sekmenin kendi listesi artık uçtan yenilenir;
   * bu çağrı yalnız ebeveyn state'i için kalmaya devam eder.
   */
  onRefresh?: () => Promise<void>;
}

type DurumFiltresi = "bekleyen" | "onayli" | "tumu";

type OnaySonucu = {
  ok: boolean;
  sporcuKodu?: string;
  pin?: string;
  izlenmesiGerekir?: boolean;
};

export function RequestsTab({
  requests: propRequests,
  onFeedback,
  onLogActivity,
  onRefresh,
}: RequestsTabProps) {
  const { onay, bildirim } = useOnay();
  const azaltilmis = useReducedMotion();
  const [requestPositions, setRequestPositions] = useState<
    Record<string, string>
  >({});
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);

  // Onaylanan sporcunun ID/PIN'i KALICI olarak kartında durur (eskiden yalnız
  // kaybolan üst banner'da görünüyordu, veliye iletmek zordu).
  const [pinKayitlari, setPinKayitlari] = useState<
    Record<string, { kod: string; pin?: string }>
  >({});

  const [durumFiltresi, setDurumFiltresi] = useState<DurumFiltresi>("tumu");
  const [arama, setArama] = useState("");
  const [seciliIds, setSeciliIds] = useState<string[]>([]);
  const [topluIlerleme, setTopluIlerleme] = useState<{
    islem: number;
    toplam: number;
  } | null>(null);

  // ── K2 §c — LİSTE KAYNAĞI: GET /api/admin/requests ──────────────────────
  // membership_requests SELECT'i anon/authenticated'dan kapanınca (FAZ2)
  // sekme verisini yalnız uçtan alır. durum ve q artık SUNUCUDA filtrelenir
  // (uç, aşağıdaki eski istemci filtrelerinin BİREBİR muadilini yapar) —
  // kopya istemci filtreleri kaldırıldı. Sayaçlar da uçtan: `bekleyenSayisi`
  // durum/q filtresinden bağımsız hesaplanır, eskiden tüm listenin üstünde
  // sayıldığı için UX aynı kalır.
  const [talepler, setTalepler] = useState<MembershipRequest[]>(
    propRequests ?? []
  );
  const [uctan, setUctan] = useState(() => {
    const all = propRequests ?? [];
    return {
      toplam: all.length,
      bekleyen: all.filter((r) => isPendingStatus(r.status)).length,
    };
  });

  // Arama debounce'u: filtre artık sunucuda; her tuş için uç tetiklenmez.
  const [aramaGec, setAramaGec] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setAramaGec(arama.trim()), 250);
    return () => clearTimeout(t);
  }, [arama]);

  // Bayaz yanıt koruması: hızlı durum/arama değişimlerinde geç gelen yanıt
  // listeyi ezmesin.
  const ynlSira = useRef(0);
  const yenile = useCallback(async (): Promise<void> => {
    const sira = ++ynlSira.current;
    try {
      const p = new URLSearchParams();
      if (durumFiltresi === "bekleyen") p.set("durum", "bekliyor");
      else if (durumFiltresi === "onayli") p.set("durum", "onayli");
      if (aramaGec) p.set("q", aramaGec);
      const qs = p.toString();
      const res = await fetch(
        qs ? `/api/admin/requests?${qs}` : "/api/admin/requests",
        { headers: await personelBasliklari(), cache: "no-store" }
      );
      const veri = (await res.json().catch(() => null)) as {
        ok?: boolean;
        veriler?: MembershipRequest[];
        toplam?: number;
        bekleyenSayisi?: number;
      } | null;
      if (sira !== ynlSira.current) return; // bayaz yanıtı yut
      if (res.ok && veri?.ok && Array.isArray(veri.veriler)) {
        setTalepler(veri.veriler);
        setUctan({
          toplam: veri.toplam ?? veri.veriler.length,
          bekleyen:
            veri.bekleyenSayisi ??
            veri.veriler.filter((r) => isPendingStatus(r.status)).length,
        });
      } else {
        // Eski ebeveyn-okumasının sessiz hatasıyla aynı davranış: liste
        // olduğu gibi kalır.
        console.warn("K2: /api/admin/requests okunamadı", res.status);
      }
    } catch (e) {
      console.warn("K2: /api/admin/requests ağ hatası", e);
    }
  }, [durumFiltresi, aramaGec]);

  // durum/arama her değiştiğinde uçtan yeniden çek (sunucu filtreli).
  useEffect(() => {
    void yenile();
  }, [yenile]);

  // Realtime aboneliği Yenile'nin güncel halini görmeli (durum/arama closure'ı).
  const yenileRef = useRef(yenile);
  useEffect(() => {
    yenileRef.current = yenile;
  }, [yenile]);

  useEffect(() => {
    // K2 quiet-post-FAZ2: SELECT kapanınca postgres_changes bu tabloda SESİZ
    // kalır (abone rolü RLS'e takılır; kanal SUBSCRIBED görünmeye devam eder —
    // bkz. realtime-club.ts K2 NOTU). Abonelik BİLİNÇLİ bırakıldı: revoke
    // öncesi canlılık sağlar, sonrası zararsız. Handler saf "değişti → uçtan
    // yeniden çek"tir (tek satır merge YOK). Kalıcı çözüm: pg_notify →
    // broadcast, FAZ2.md §2.7.
    const tetik = () => void yenileRef.current();
    return subscribeClubTables({
      supabase,
      tables: ["membership_requests"],
      channelName: "panel-talep-sekmesi",
      onEvents: tetik,
      onReload: tetik,
    });
  }, []);

  /** K2: sekme listesi uçtan yenilenir; ebeveyn state'i için eski callback de çağrılır. */
  async function sonraYenile(): Promise<void> {
    await yenile();
    await onRefresh?.();
  }

  // Sayaçlar uçtan gelir (durum/q filtresinden BAĞIMSIZ — eski "tüm liste
  // üstünde say" davranışının muadili); optimistic silinenler düşülür.
  const silinenler = talepler.filter((r) => deletedIds.includes(r.id));
  const bekleyenSayisi = Math.max(
    0,
    uctan.bekleyen - silinenler.filter((r) => isPendingStatus(r.status)).length
  );
  const onayliSayisi = Math.max(
    0,
    uctan.toplam -
      uctan.bekleyen -
      silinenler.filter((r) => !isPendingStatus(r.status)).length
  );

  // durum/q filtresi SUNUCUDA (K2); yalnız optimistic silme gizlemesi kaldı.
  const visibleRequests = talepler.filter((r) => !deletedIds.includes(r.id));

  function mevkiSec(req: MembershipRequest): string {
    return requestPositions[req.id] || req.position || "Orta Saha";
  }

  /** Tek onay çağrısı — tekil buton ve toplu onay döngüsü aynı fonksiyonu kullanır. */
  async function approveOne(req: MembershipRequest): Promise<OnaySonucu> {
    const chosenPosition = mevkiSec(req);

    // Sporcu kaydı + talep durumu ARTIK sunucuda oluşuyor (/api/requests/decide).
    // Eskiden tarayıcı publishable anahtarla players'a kayıp yazıyordu ve PIN
    // veli telefonunun son 4 hanesinden türetiliyordu.
    const res = await fetch("/api/requests/decide", {
      method: "POST",
      headers: await personelBasliklari(),
      body: JSON.stringify({
        requestId: req.id,
        islem: "onayla",
        mevki: chosenPosition,
      }),
    });
    const veri = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      sporcuKodu?: string;
      pin?: string;
      izlenmesiGerekir?: string;
    } | null;

    if (!res.ok || !veri?.ok) {
      onFeedback(
        veri?.error ||
          `Onay başarısız (HTTP ${res.status}). Yönetim oturumu gerekli — Supabase Auth ile giriş yapın ve STAFF_EMAILS ayarını kontrol edin.`
      );
      return { ok: false };
    }

    const kod = veri.sporcuKodu || "?";
    setPinKayitlari((prev) => ({ ...prev, [req.id]: { kod, pin: veri.pin } }));

    const group = req.birth_date
      ? calcAgeGroupFromBirthDate(req.birth_date)
      : req.age_group;

    await onLogActivity(
      "Üyelik Onayı",
      `${req.full_name} (${group} - ${chosenPosition}) onaylandı — ID: ${kod}`
    );
    return {
      ok: true,
      sporcuKodu: kod,
      pin: veri.pin,
      izlenmesiGerekir: Boolean(veri.izlenmesiGerekir),
    };
  }

  async function approveRequest(req: MembershipRequest) {
    if (busyRequestId || topluIlerleme) return;
    setBusyRequestId(req.id);
    try {
      const sonuc = await approveOne(req);
      if (!sonuc.ok) return;
      onFeedback(
        sonuc.izlenmesiGerekir
          ? `${req.full_name} onaylandı (ID: ${sonuc.sporcuKodu}) ancak talep durumu güncellenemedi.`
          : `${req.full_name} (${mevkiSec(req)}) onaylandı. ID: ${sonuc.sporcuKodu} | Şifre: ${sonuc.pin}`
      );
      await sonraYenile();
    } finally {
      setBusyRequestId(null);
    }
  }

  /** Çoklu seçimdeki BEKLEYEN talepleri tek tek (sunucu sözleşmesi aynı) onaylar. */
  async function approveSelected() {
    if (busyRequestId || topluIlerleme) return;
    const hedefler = talepler.filter(
      (r) => seciliIds.includes(r.id) && isPendingStatus(r.status)
    );
    if (hedefler.length === 0) return;

    const tamam = await onay(
      `${hedefler.length} bekleyen üyelik talebi seçili mevkilerle onaylanacak ve sporcu kayıtları oluşturulacak. Devam edilsin mi?`,
      {
        baslik: "Toplu Üyelik Onayı",
        olumluMetin: `Evet, ${hedefler.length} talebi onayla`,
      }
    );
    if (!tamam) return;

    setTopluIlerleme({ islem: 0, toplam: hedefler.length });
    let basarili = 0;
    for (const r of hedefler) {
      // eslint-disable-next-line no-await-in-loop
      const sonuc = await approveOne(r);
      if (sonuc.ok) basarili += 1;
      setTopluIlerleme((p) => (p ? { ...p, islem: p.islem + 1 } : p));
    }
    setTopluIlerleme(null);
    setSeciliIds([]);
    await sonraYenile();
    onFeedback(
      basarili === hedefler.length
        ? `${basarili} üyelik talebi onaylandı — sporcu ID/PIN kartların üzerinde, kopyalayabilirsiniz.`
        : `${basarili}/${hedefler.length} talep onaylandı; başarısızlar listede bekliyor.`
    );
  }

  async function deleteRequest(req: MembershipRequest) {
    if (busyRequestId || topluIlerleme) return;
    const tamam = await onay(
      `"${req.full_name}" (${req.age_group}) üyelik talebi kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`,
      { baslik: "Talebi Sil", olumluMetin: "Evet, Sil" }
    );
    if (!tamam) return;

    setBusyRequestId(req.id);
    setDeletedIds((prev) => [...prev, req.id]);
    onFeedback("Üyelik talebi silindi.");

    try {
      // Silme de sunucuda yetkiyle yapılıyor (anon anahtarla kayıt silme kapandı).
      const res = await fetch("/api/requests/decide", {
        method: "POST",
        headers: await personelBasliklari(),
        body: JSON.stringify({ requestId: req.id, islem: "sil" }),
      });
      const veri = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !veri?.ok) {
        setDeletedIds((prev) => prev.filter((id) => id !== req.id));
        onFeedback(veri?.error || `Silme hatası (HTTP ${res.status}), geri alındı.`);
        return;
      }

      await onLogActivity(
        "Üyelik Talebi Silme",
        `${req.full_name} talebi silindi.`
      );
      await sonraYenile();
    } finally {
      setBusyRequestId(null);
    }
  }

  async function kopyala(metin: string) {
    const ok = await panoyaKopyala(metin);
    if (ok) {
      bildirim("Sporcu ID/PIN kopyalandı ✓");
    } else {
      onFeedback("Panoya kopyalanamadı (tarayıcı izni gerekli).");
    }
  }

  const mesgul = busyRequestId !== null || topluIlerleme !== null;
  // Seçim arasında tekil onaylanan/silinenler olursa sayaç bayatlamasın:
  // toplu çubuk yalnız hâlâ BEKLEYEN seçili kayıtları sayar.
  const seciliBekleyenSayisi = talepler.filter(
    (r) => seciliIds.includes(r.id) && isPendingStatus(r.status)
  ).length;

  return (
    <div className="k-artik p-5 sm:p-6 space-y-4 tabular-nums">
      <div className="space-y-0.5">
        <span className="k-koz text-[10px] block">ÖN KAYIT HAVUZU</span>
        <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
          Gelen Üyelik Talepleri ({visibleRequests.length})
        </h2>
      </div>

      {/* Durum filtresi + arama */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: "bekleyen", label: "Bekleyen", adet: bekleyenSayisi },
              { key: "onayli", label: "Onaylı", adet: onayliSayisi },
              {
                key: "tumu",
                label: "Tümü",
                adet: bekleyenSayisi + onayliSayisi,
              },
            ] as Array<{ key: DurumFiltresi; label: string; adet: number }>
          ).map((f) => {
            const aktif = durumFiltresi === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setDurumFiltresi(f.key)}
                className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition-colors ${
                  aktif
                    ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                {f.label}{" "}
                <span className="font-black tabular-nums opacity-80">
                  ({f.adet})
                </span>
              </button>
            );
          })}
        </div>
        <PlayerSearchInput
          value={arama}
          onChange={setArama}
          placeholder="İsim veya telefon ara..."
          className="!w-full sm:!w-56"
        />
      </div>

      {/* Toplu onay çubuğu */}
      {seciliBekleyenSayisi > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--brand-navy)]/35 bg-[var(--brand-navy-soft)] px-4 py-2.5">
          <span className="text-xs font-extrabold text-[var(--text-primary)]">
            {seciliBekleyenSayisi} bekleyen talep seçildi
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void approveSelected()}
              disabled={mesgul}
              className="k-buton k-buton--yesil !py-1.5 !px-4 !text-xs"
            >
              {topluIlerleme
                ? `Onaylanıyor (${topluIlerleme.islem}/${topluIlerleme.toplam})…`
                : `Seçilenleri Onayla (${seciliBekleyenSayisi})`}
            </button>
            <button
              type="button"
              onClick={() => setSeciliIds([])}
              disabled={mesgul}
              className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-xs"
            >
              Seçimi Temizle
            </button>
          </div>
        </div>
      )}

      {visibleRequests.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs font-bold text-[var(--text-secondary)]">
          {uctan.toplam === 0
            ? "Henüz üyelik talebi yok."
            : "Bu filtrede talep bulunmuyor — filtreyi 'Tümü' yapmayı deneyin."}
        </div>
      ) : (
        <div className="space-y-3">
          <AnimatePresence initial={false}>
            {visibleRequests.map((r) => {
              const selectedPos = mevkiSec(r);
              const isPending = isPendingStatus(r.status);
              const secili = seciliIds.includes(r.id);
              const pinKayit = pinKayitlari[r.id];
              return (
                <motion.div
                  layout
                  key={r.id}
                  initial={azaltilmis ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={SPRING.yumusak}
                  className={`border rounded-2xl p-4 space-y-2.5 ${
                    isPending
                      ? "bg-[var(--status-warning-bg)]/45 border-[var(--status-warning-text)]/35"
                      : "bg-[var(--bg-subtle)] border-[var(--border-subtle)]"
                  }`}
                >
                  <div className="flex flex-wrap justify-between items-start gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {isPending && (
                        <input
                          type="checkbox"
                          checked={secili}
                          disabled={mesgul}
                          onChange={() =>
                            setSeciliIds((prev) =>
                              prev.includes(r.id)
                                ? prev.filter((id) => id !== r.id)
                                : [...prev, r.id]
                            )
                          }
                          aria-label={`${r.full_name} talebini seç`}
                          className="mt-1 accent-[var(--brand-red)] cursor-pointer disabled:opacity-50"
                        />
                      )}
                      <div className="text-sm space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 font-extrabold text-[var(--text-primary)]">
                          <span>
                            {r.full_name} ({r.age_group})
                          </span>
                          <span
                            className={`k-etiket ${
                              isPending ? "k-etiket--uyari" : "k-etiket--basari"
                            }`}
                          >
                            {isPending ? "Onay Bekliyor" : "Onaylandı"}
                          </span>
                          <span className="k-etiket k-etiket--lacivert font-mono">
                            {formatDateTimeTR(r.created_at)}
                          </span>
                        </div>
                        <div className="text-xs font-medium text-[var(--text-secondary)]">
                          Doğum: {r.birth_date || "-"} | Telefon:{" "}
                          {r.parent_phone || "Belirtilmemiş"}
                          {!isPending && ` | Mevki: ${r.position || "-"}`}
                        </div>
                        {r.notes && (
                          <div className="text-xs text-[var(--text-secondary)]">
                            Not: {r.notes}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isPending && (
                        <>
                          <select
                            value={selectedPos}
                            onChange={(e) =>
                              setRequestPositions((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
                              }))
                            }
                            className="k-alan !w-auto !py-1.5 text-xs font-bold"
                          >
                            {POSITIONS.map((pos) => (
                              <option key={pos} value={pos}>
                                Mevki: {pos}
                              </option>
                            ))}
                          </select>
                          <motion.button
                            whileTap={{ scale: 0.96 }}
                            type="button"
                            onClick={() => approveRequest(r)}
                            disabled={mesgul}
                            className="k-buton k-buton--yesil !py-2 !px-4 !text-xs"
                          >
                            {busyRequestId === r.id
                              ? "İşleniyor…"
                              : "Onayla & ID Aç"}
                          </motion.button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void deleteRequest(r)}
                        disabled={mesgul}
                        className="px-3.5 py-2 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer transition disabled:opacity-50"
                      >
                        Sil
                      </button>
                    </div>
                  </div>

                  {/* KALICI PIN KARTI — onay sonrası üretilen kimlik bilgileri */}
                  {!isPending && pinKayit && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--status-success-text)]/35 bg-[var(--status-success-bg)] px-3.5 py-2.5">
                      <span className="text-xs font-black text-[var(--text-primary)] font-mono">
                        ID: {pinKayit.kod}
                      </span>
                      {pinKayit.pin && (
                        <span className="text-xs font-black text-[var(--text-primary)] font-mono tracking-widest">
                          PIN: {pinKayit.pin}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void kopyala(
                            `Sporcu ID: ${pinKayit.kod}${
                              pinKayit.pin ? ` | PIN: ${pinKayit.pin}` : ""
                            }`
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-[var(--brand-success)] hover:bg-[var(--brand-success-hover)] text-white text-[11px] font-extrabold cursor-pointer transition"
                      >
                        Kopyala
                      </button>
                      <span className="text-[10px] font-bold text-[var(--text-muted)]">
                        Veliye iletilecek giriş bilgileri
                      </span>
                    </div>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
