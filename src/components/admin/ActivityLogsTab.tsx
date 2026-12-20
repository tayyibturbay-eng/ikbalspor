"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { ActivityLog, UserRole } from "@/types/club";
import { SPRING } from "@/lib/motion";
import { useOnay } from "@/components/ui/OnayDialog";

const supabase = createClient();

interface ActivityLogsTabProps {
  logs: ActivityLog[];
  onLogsChange?: (nextLogs: ActivityLog[]) => void;
  /** Panel yalnız admin'e açık; geri alma çöpü de admin koşullu (sunucu da zorlar). */
  role?: UserRole;
  /** KEEP-ALIVE: sekme görünür mü? Her görünüşte bonus bankası tazelenir. */
  aktifMi?: boolean;
}

/** /api/admin/yonetici-bonus "listele-son" satırı. */
type BonusKaydi = {
  id: string;
  player_id: string;
  oyuncu_adi: string;
  puan: number;
  aciklama: string | null;
  alindi: boolean;
  created_at: string | null;
  created_by: string | null;
};

/**
 * Pencereleme (bağımlılıksız): günlük sunucuda 200 ile sınırlı ama 200 satır
 * düz map ilk çizimde ağır. İlk 50 satır DOM'a girer; "Daha fazla göster"
 * her tıkta +50 açar. Seçme/silme eylemleri bilerek PENCEREYİ DEĞİL, tüm
 * `logs` dizisini kullanmaya devam eder (filtre yok, tam veri kümesi).
 */
const LOG_PENCERE_ADIMI = 50;

const GERI_AL_ONAYI =
  "Bu bonus geri alınacak. Alınmadıysa sadece silinir. Toplandıysa: önce sporcunun harcamadığı puanlardan düşülür; harcadıysa en yüksek yetenek özelliklerinden (20 tabanına kadar) telafi edilir. Onaylıyor musun?";

/**
 * 17.12 401 FACIASI: bonus uçları Authorization göndermiyordu; e-posta ile
 * giriş yapmış yönetici "yetkili kulüp personeli olmalısınız" alıyordu.
 * DocumentsTab deseni artık burada da: Supabase oturum token'ı bearer olarak
 * eklenir (cookie'li personel yolu aynen çalışmaya devam eder).
 */
async function yoneticiBonusHeaderlari(): Promise<Record<string, string>> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

/**
 * K1: activity_logs silmeleri artık /api/admin/record personel ucundan geçer
 * (AttendanceReport.tsx kanonik desen). Bu uçtaki `yoneticiBonusHeaderlari`
 * ile aynı kimlik mantığıdır: cookie'li personel yolu otomatik, e-posta ile
 * giriş yapan yönetici için Supabase token'ı Bearer eklenir.
 */
async function adminYaz(params: {
  table: string;
  islem: "delete" | "sil-toplu";
  filtre: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/admin/record", {
      method: "POST",
      headers: await yoneticiBonusHeaderlari(),
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin." };
  }
}

export function ActivityLogsTab({ logs, onLogsChange, role, aktifMi = true }: ActivityLogsTabProps) {
  const { onay } = useOnay();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>("");
  // Başlangıçta yalnız ilk LOG_PENCERE_ADIMI satır çizilir (bkz. pencere notu).
  const [gorunenLogSiniri, setGorunenLogSiniri] = useState<number>(LOG_PENCERE_ADIMI);

  // ------------------------- 🎁 KULÜP BONUSLARI PANELİ ---------------------
  const [bonuslar, setBonuslar] = useState<BonusKaydi[]>([]);
  const [bonusYukleniyor, setBonusYukleniyor] = useState<boolean>(true);
  const [bonusHata, setBonusHata] = useState<string>("");
  const [bonusSonuc, setBonusSonuc] = useState<string>("");
  const [geriAlinanId, setGeriAlinanId] = useState<string | null>(null);
  // Panel zaten yalnız "islemler" sekmesinde (admin) çiziliyor; yine de
  // ilke: geri alma çöpü yalnız yöneticiye görünür (sunucu ayrıca admin ister).
  const yoneticiMi = role === undefined || role === "admin";

  async function bonuslariGetir(): Promise<void> {
    try {
      const res = await fetch("/api/admin/yonetici-bonus", {
        method: "POST",
        headers: await yoneticiBonusHeaderlari(),
        body: JSON.stringify({ islem: "listele-son" }),
      });
      const d = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; liste?: BonusKaydi[] }
        | null;
      if (!res.ok || !d?.ok) {
        setBonusHata(
          res.status === 401
            ? "Oturumunuz düşmüş — lütfen panele yeniden giriş yapın."
            : d?.error || `Bonus listesi alınamadı (HTTP ${res.status}).`
        );
        return;
      }
      setBonuslar(Array.isArray(d.liste) ? d.liste : []);
      setBonusHata("");
    } catch {
      setBonusHata("Bonus listesi alınamadı (ağ hatası).");
    } finally {
      setBonusYukleniyor(false);
    }
  }

  // KEEP-ALIVE (d): bonus bankası mount-tek'ti; sekme unmount edilmediği için
  // uzun oturumda bayatlıyordu. Sekme her görünür olduğunda tazelenir
  // (aktifMi default true → mount'ta eski davranış aynen geçerli).
  useEffect(() => {
    if (aktifMi) void bonuslariGetir();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aktifMi]);

  async function bonusGeriAl(b: BonusKaydi) {
    // Onay METNİ bilinçli olarak uzun: telafinin nasıl işlediğini (banka →
    // en yüksek yetenek, 20 taban) kullanıcı silme anında okusun.
    // 17.12 UX denetimi: gri sistem penceresi yerine panelin k-cam onayı.
    if (
      !(await onay(GERI_AL_ONAYI, {
        baslik: "Bonusu Geri Al",
        olumluMetin: "Evet, Geri Al",
        tehlikeli: true,
      }))
    )
      return;

    setGeriAlinanId(b.id);
    setBonusSonuc("");
    try {
      const res = await fetch("/api/admin/yonetici-bonus", {
        method: "POST",
        headers: await yoneticiBonusHeaderlari(),
        body: JSON.stringify({ islem: "sil", grantId: b.id }),
      });
      const d = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        durum?: string;
        bankadan_dusulen?: number;
        statlardan_dusulen?: number;
        eksik?: number;
        yeni_unvan?: string | null;
      } | null;

      if (!res.ok || !d?.ok) {
        setBonusSonuc(
          res.status === 401
            ? "Oturumunuz düşmüş — lütfen panele yeniden giriş yapın."
            : "Geri alınamadı: " +
              (d?.error || `sunucuya ulaşılamadı (HTTP ${res.status}).`)
        );
        return;
      }

      if (d.durum === "hic_eklenmemisti") {
        setBonusSonuc(
          `${b.oyuncu_adi}: bonus hiç toplanmamıştı — satır silindi, sporcunun puanına dokunulmadı.`
        );
      } else if (d.durum === "stat_yetersiz") {
        setBonusSonuc(
          `${b.oyuncu_adi}: bankadan ${d.bankadan_dusulen ?? 0}, en yüksek yeteneklerden ${d.statlardan_dusulen ?? 0} puan düşüldü; ${d.eksik ?? 0} puan karşılanamadı (tüm yetenekler 20 tabanında).` +
            (d.yeni_unvan ? ` Yeni unvan: ${d.yeni_unvan}.` : "")
        );
      } else {
        setBonusSonuc(
          `${b.oyuncu_adi}: bankadan ${d.bankadan_dusulen ?? 0}, en yüksek yeteneklerden ${d.statlardan_dusulen ?? 0} puan düşüldü.` +
            (d.yeni_unvan ? ` Yeni unvan: ${d.yeni_unvan}.` : "")
        );
      }

      // Liste + denetim günlüğü güncel satırları göstersin.
      await bonuslariGetir();
      const { data: yeniLoglar } = await supabase
        .from("activity_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      if (yeniLoglar) onLogsChange?.(yeniLoglar as ActivityLog[]);
    } catch {
      setBonusSonuc("Geri alma isteği gönderilemedi (ağ hatası).");
    } finally {
      setGeriAlinanId(null);
    }
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (logs.length > 0 && selectedIds.length === logs.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(logs.map((l) => l.id));
    }
  };

  async function handleDeleteSingle(id: string) {
    // Yıkıcı işlem: OnaySaglayıcı (useOnay) deseni — PlayersTab örneği.
    const tamam = await onay(
      "Bu işlem kaydı kalıcı olarak silinsin mi? Denetim geçmişi geri alınamaz.",
      { baslik: "Kaydı Sil", olumluMetin: "Evet, Sil" }
    );
    if (!tamam) return;

    setFeedback("");
    const snapshot = logs;
    const updated = logs.filter((l) => l.id !== id);
    onLogsChange?.(updated);
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    setFeedback("İşlem kaydı silindi.");

    // K1: Tek satır silme uca taşındı (delete + filtre.id); iyimser kaldırma
    // ve hata durumunda snapshot'a dönüş aynen korundu.
    const sil = await adminYaz({
      table: "activity_logs",
      islem: "delete",
      filtre: { id },
    });

    if (!sil.ok) {
      onLogsChange?.(snapshot);
      setFeedback("İşlem kaydı silinemedi, geri alındı: " + sil.error);
    }
  }

  async function handleDeleteBatch(ids: string[], modeLabel: string) {
    if (ids.length === 0) return;

    // Toplu/tümünü silme de onaya bağlandı (useOnay deseni).
    const tamam = await onay(
      modeLabel === "Tüm İşlemler"
        ? `Yüklü son ${ids.length} işlem kaydı kalıcı olarak silinecek (daha eski kayıtlar bu listeye hiç yüklenmediği için güvende kalır). Onaylıyor musunuz?`
        : `${ids.length} seçili işlem kaydı kalıcı olarak silinecek. Onaylıyor musunuz?`,
      {
        baslik: modeLabel === "Tüm İşlemler" ? "Son Kayıtları Temizle" : "Seçilenleri Sil",
        olumluMetin: `Evet, ${ids.length} kaydı sil`,
      }
    );
    if (!tamam) return;

    setFeedback("");
    const snapshot = logs;
    const updated = logs.filter((l) => !ids.includes(l.id));

    setBulkDeleting(true);
    onLogsChange?.(updated);
    setSelectedIds((prev) => prev.filter((x) => !ids.includes(x)));
    setFeedback(`${ids.length} adet işlem kaydı silindi (${modeLabel}).`);

    // K1: Toplu silme `sil-toplu`'ya taşındı. Sunucu kapağı çağrı başına 500
    // id (MAKS_TOPLU_ID) — liste 500'lük parçalara bölünür. Panel bugüne en
    // fazla son 200 satırı yüklediği için pratikte tek parça gider; bölme
    // ileriye dönük korumadır. İlk başarısız parçada durulur ve snapshot'a
    // dönülür (eski davranış: hata varsa tüm liste geri geliyordu).
    let silmeHatasi: string | null = null;
    for (let i = 0; i < ids.length; i += 500) {
      const parca = await adminYaz({
        table: "activity_logs",
        islem: "sil-toplu",
        filtre: { ids: ids.slice(i, i + 500) },
      });
      if (!parca.ok) {
        silmeHatasi = parca.error || null;
        break;
      }
    }
    setBulkDeleting(false);

    if (silmeHatasi) {
      onLogsChange?.(snapshot);
      setFeedback("Toplu silme başarısız, geri alındı: " + silmeHatasi);
    }
  }

  // Pencere: yalnız dilim çizilir; sayaç metinleri her zaman TAM liste üzerinden.
  const gorunenLogs = logs.slice(0, gorunenLogSiniri);
  const kalanLog = Math.max(0, logs.length - gorunenLogs.length);

  return (
    <div className="k-artik p-6 space-y-4 text-[var(--text-primary)] tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">DENETİM GÜNLÜĞÜ</span>
          <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
            Son İşlemler &amp; Denetim Kayıtları ({logs.length})
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Kayıtları tek tek silebilir, seçilenleri toplu silebilir veya tüm
            listeyi temizleyebilirsiniz.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {logs.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAll}
              className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-xs"
            >
              {selectedIds.length === logs.length
                ? "Seçimi Kaldır"
                : "Tümünü Seç"}
            </button>
          )}

          {selectedIds.length > 0 && (
            <button
              type="button"
              disabled={bulkDeleting}
              onClick={() =>
                void handleDeleteBatch(selectedIds, "Seçili İşlemler")
              }
              className="k-buton k-buton--lacivert !py-1.5 !px-3.5 !text-xs"
            >
              Seçilenleri Sil ({selectedIds.length})
            </button>
          )}

          <button
            type="button"
            disabled={bulkDeleting || logs.length === 0}
            onClick={() =>
              void handleDeleteBatch(
                logs.map((l) => l.id),
                "Tüm İşlemler"
              )
            }
            className="k-buton k-buton--kirmizi !py-1.5 !px-3.5 !text-xs"
          >
            {bulkDeleting ? "Siliniyor..." : `Son ${logs.length} Kaydı Temizle`}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-2xl border text-xs font-extrabold ${
            /(edilemedi|alınamadı|başarısız|hata|düşmüş|yeniden giriş)/i.test(feedback)
              ? "bg-[var(--status-danger-bg)] border-[var(--status-danger-text)]/25 text-[var(--status-danger-text)]"
              : "bg-[var(--status-success-bg)] border-[var(--status-success-text)]/25 text-[var(--status-success-text)]"
          }`}
        >
          {feedback}
        </div>
      )}

      {logs.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs font-bold text-[var(--text-secondary)]">
          Henüz işlem kaydı bulunmuyor.
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)]">
          <AnimatePresence initial={false}>
            {gorunenLogs.map((log) => {
              const isSelected = selectedIds.includes(log.id);
              return (
                <motion.div
                  layout
                  key={log.id}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={SPRING.yumusak}
                  className="py-3.5 flex flex-wrap items-start justify-between gap-3 text-xs sm:text-sm"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(log.id)}
                      className="mt-1 accent-[var(--brand-red)] cursor-pointer"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-black text-[var(--brand-ink)]">
                          {log.actor}
                        </span>
                        <span className="k-etiket k-etiket--lacivert">
                          {log.action}
                        </span>
                        {log.created_at && (
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {new Date(log.created_at).toLocaleString("tr-TR")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] mt-1 break-words">
                        {log.details}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleDeleteSingle(log.id)}
                    className="px-3 py-1.5 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer transition shrink-0"
                  >
                    Sil
                  </button>
                </motion.div>
              );
            })}
          </AnimatePresence>

          {kalanLog > 0 && (
            <div className="flex flex-col items-center gap-2 pt-3">
              <p className="text-xs text-[var(--text-secondary)]">
                İlk {gorunenLogs.length} / {logs.length} kayıt gösteriliyor.
              </p>
              <button
                type="button"
                onClick={() =>
                  setGorunenLogSiniri((s) => s + LOG_PENCERE_ADIMI)
                }
                className="k-buton k-buton--hayalet !py-1.5 !px-3.5 !text-xs"
              >
                Daha fazla göster (+{Math.min(LOG_PENCERE_ADIMI, kalanLog)})
              </button>
            </div>
          )}
        </div>
      )}

      {/* ---------------------- 🎁 KULÜP BONUSLARI ------------------------ */}
      <div className="border-t border-[var(--border-subtle)] pt-5 space-y-3">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">KULÜP BONUSLARI</span>
          <h3 className="k-posta text-base sm:text-lg text-[var(--text-primary)]">
            Yönetici Puan Bonusları (son {bonuslar.length})
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Panelden gönderilen + puanlar sporcunun ÖDÜLLERİM kısmında bekler;
            sporcu topladığında kartına işlenir. Toplanmış bonus bile geri
            alınabilir: önce harcanmamış puandan, yetmezse en yüksek
            yeteneklerden (20 tabanına kadar) telafi edilir.
          </p>
        </div>

        {bonusHata && (
          <div className="p-3 rounded-2xl bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-xs font-extrabold">
            {bonusHata}
          </div>
        )}
        {bonusSonuc && (
          <div className="p-3 rounded-2xl bg-[var(--status-info-bg)] text-[var(--text-primary)] text-xs font-extrabold">
            {bonusSonuc}
          </div>
        )}

        {bonusYukleniyor ? (
          <div
            role="status"
            className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 space-y-2"
          >
            <div className="k-iskelet h-4 w-1/3" />
            <div className="k-iskelet h-4 w-2/3" />
            <div className="k-iskelet h-4 w-1/2" />
            <p className="pt-1 text-center text-xs font-bold text-[var(--text-secondary)]">
              Bonus bankası kulüpten getiriliyor…
            </p>
          </div>
        ) : bonuslar.length === 0 && !bonusHata ? (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs font-bold text-[var(--text-secondary)]">
            Henüz kulüp bonusu gönderilmemiş. Sporcular sekmesindeki + butonu
            buraya düşer.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[var(--border-subtle)]">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="bg-[var(--bg-subtle)] text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="p-3 font-black">Tarih</th>
                  <th className="p-3 font-black">Oyuncu</th>
                  <th className="p-3 font-black">Puan</th>
                  <th className="p-3 font-black">Açıklama</th>
                  <th className="p-3 font-black">Durum</th>
                  <th className="p-3 font-black">Ekleyen</th>
                  {yoneticiMi && <th className="p-3 font-black text-right">Geri Al</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {bonuslar.map((b) => (
                  <tr key={b.id} className="align-middle">
                    <td className="p-3 whitespace-nowrap text-[var(--text-secondary)]">
                      {b.created_at
                        ? new Date(b.created_at).toLocaleString("tr-TR")
                        : "—"}
                    </td>
                    <td className="p-3 font-bold text-[var(--text-primary)] whitespace-nowrap">
                      {b.oyuncu_adi}
                    </td>
                    <td className="p-3 font-black text-[var(--status-success-text)] whitespace-nowrap">
                      +{b.puan}
                    </td>
                    <td className="p-3 text-[var(--text-secondary)] max-w-[220px] break-words">
                      {b.aciklama || "—"}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {b.alindi ? (
                        <span className="k-etiket k-etiket--lacivert">
                          Alındı
                        </span>
                      ) : (
                        <span className="k-etiket k-etiket--uyari">
                          Bekliyor
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-[var(--text-secondary)] whitespace-nowrap">
                      {b.created_by || "—"}
                    </td>
                    {yoneticiMi && (
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          disabled={geriAlinanId === b.id}
                          onClick={() => void bonusGeriAl(b)}
                          title="Bu bonusu geri al"
                          className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-[11px] font-extrabold cursor-pointer transition disabled:opacity-50 disabled:cursor-wait"
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="w-3.5 h-3.5"
                            aria-hidden="true"
                          >
                            <path d="M3 6h18" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            <line x1="10" y1="11" x2="10" y2="17" />
                            <line x1="14" y1="11" x2="14" y2="17" />
                          </svg>
                          {geriAlinanId === b.id ? "Alınıyor..." : "Geri Al"}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
