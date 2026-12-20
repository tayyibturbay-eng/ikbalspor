"use client";

// src/components/admin/DocumentsTab.tsx
//
// BELGE MERKEZİ (yönetim paneli) — mobil Belge Merkezi'nin masaüstü karşılığı.
// Tüm okuma/yazma /api/documents üzerinden (staff çerezi otomatik gider);
// tablolarda anon erişim olmadığı için burada doğrudan supabase yazma KULLANILMAZ.

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  DOC_CATALOG,
  DOC_CATEGORIES,
  categoryLabel,
  docLabel,
  type DocumentRequest,
  type PlayerDocument,
} from "@/lib/documents";
import { PlayerPicker } from "@/components/admin/PlayerPicker";

interface DocumentsTabProps {
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
}

type SporcuSecenek = { id: string; full_name: string; age_group: string };

const supabase = createClient();

async function documentsIstem<T extends Record<string, unknown> = Record<string, unknown>>(
  islem: string,
  veri: Record<string, unknown> = {}
): Promise<T & { ok: boolean; error?: string }> {
  // personeliDogrula üç kimliği de kabul eder: ikbal_staff çerezi (cookie),
  // x-staff-session ve Supabase Bearer. Masaüstü admin girişi SADECE Supabase
  // tarayıcı oturumu açar (ikbal_staff çerezi YOK) — bu yüzden Bearer şarttır;
  // TasksTab ile aynı desen kullanılır.
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    // oturum yok; aşağıdaki x-staff-session veya çerezi dener
  }
  try {
    const rawCoach = localStorage.getItem("ikbal_coach");
    if (rawCoach) {
      const parsed = JSON.parse(rawCoach) as { staffSession?: string; staffToken?: string };
      const st = parsed.staffSession || parsed.staffToken;
      if (st) headers["x-staff-session"] = st;
    }
  } catch {
    // yoksay
  }
  const res = await fetch("/api/documents", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ islem, ...veri }),
  });
  const data = (await res.json().catch(() => null)) as
    | (T & { ok: boolean; error?: string })
    | null;
  if (res.status === 401) {
    return {
      ok: false,
      error:
        "Oturum süresi dolmuş. Sayfayı yenileyip yönetim paneline tekrar giriş yaptıktan sonra bir kez daha deneyin.",
    } as never;
  }
  return data ?? ({ ok: false, error: `Sunucu yanıt vermedi (HTTP ${res.status}).` } as never);
}

// /api/documents "liste" yanıtı satırlara players(full_name) embed'i ekler;
// tiplerde bu alan yok, o yüzden kesişim tipiyle okuyoruz.
type SatirIsim = (DocumentRequest | PlayerDocument) & {
  players?: { full_name?: string } | { full_name?: string }[] | null;
};

function isimBelirle(p: SatirIsim): string {
  const j = p.players;
  if (Array.isArray(j)) return j[0]?.full_name || "Sporcu";
  return j?.full_name || "Sporcu";
}

// club-documents bucket'ı PRIVATE (KVKK — çocukların sağlık/kimlik dosyaları
// herkese açık linklerde durmasın). Belge adresi artık her tıklamada
// /api/documents "url-al" ile 900 sn imzalı olarak alınır; client tarafında
// getPublicUrl KULLANILMAZ.

const DOC_DURUM: Record<string, { label: string; cls: string }> = {
  yuklendi: { label: "İnceleniyor", cls: "bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] border-[var(--status-warning-text)]/30" },
  onaylandi: { label: "Onaylı", cls: "bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-text)]/30" },
  reddedildi: { label: "Reddedildi", cls: "bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-text)]/30" },
};

const DUGME =
  "px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

// expires_at (date) → liste rozeti. Gün, BİTİŞ GÜNÜ dahil olacak şekilde
// takvim günü olarak değerlendirilir; 30 gün içindekiler kehribar, geçenler
// kırmızı vurgulanır (mobil PlayerDocumentsScreen ile aynı eşikler).
function sureRozet(expiresAt: string | null): { metin: string; cls: string } | null {
  if (!expiresAt) return null;
  const p = expiresAt.slice(0, 10).split("-").map(Number);
  if (p.length !== 3 || p.some((x) => !Number.isFinite(x))) return null;
  const bitis = new Date(p[0], p[1] - 1, p[2]);
  const n = new Date();
  const bugun = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  const gun = Math.round((bitis.getTime() - bugun.getTime()) / 86400000);
  if (gun < 0)
    return {
      metin: `Süresi dolmuş (${expiresAt.slice(0, 10)})`,
      cls: "bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-text)]/30",
    };
  if (gun <= 30)
    return {
      metin: gun === 0 ? "Bugün son gün" : `${gun} gün kaldı`,
      cls: "bg-[var(--status-warning-bg)] text-[var(--status-warning-text)] border-[var(--status-warning-text)]/30",
    };
  return {
    metin: `${gun} gün kaldı`,
    cls: "bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-text)]/30",
  };
}

export function DocumentsTab({ onFeedback, onLogActivity }: DocumentsTabProps) {
  const [talepler, setTalepler] = useState<DocumentRequest[]>([]);
  const [belgeler, setBelgeler] = useState<PlayerDocument[]>([]);
  const [sporcular, setSporcular] = useState<SporcuSecenek[]>([]);
  const [durum, setDurum] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Yeni talep formu (sporcuAra/filtre artık ORTAK PlayerPicker içinde)
  const [sporcuId, setSporcuId] = useState("");
  const [kategori, setKategori] = useState<string>(DOC_CATEGORIES[0].key);
  const [docSecim, setDocSecim] = useState<string[]>([...DOC_CATEGORIES[0].docKeys]);
  const [notText, setNotText] = useState("");

  // Satır bazlı red gerekçesi
  const [redSatir, setRedSatir] = useState<string | null>(null);
  const [redNot, setRedNot] = useState("");

  // Satır bazlı Süre Sonu taslağı (documentId → "YYYY-MM-DD"; "" = kaldırılacak)
  const [sureTaslak, setSureTaslak] = useState<Record<string, string>>({});

  // İmzalı URL'i istenen belge satırı (buton "beklerken" görünümü)
  const [belgeAcilan, setBelgeAcilan] = useState<string | null>(null);

  const yukle = useCallback(async () => {
    const [liste, sp] = await Promise.all([
      documentsIstem<{ talepler?: DocumentRequest[]; belgeler?: PlayerDocument[] }>("liste"),
      // K2 §a: sporcu SEÇİM listesi yalnız id/full_name/age_group istiyor
      // (PlayerPicker + talep gönderim mesajı) — PII yok, hiç license_no/
      // parent_phone okunmuyor → decision: players_halka view'ı yeterli,
      // GET /api/admin/players'a GEREK YOK. Kolonlar açık yazılır; sıra ve
      // limit(400) eskisi gibi.
      supabase
        .from("players_halka")
        .select("id, full_name, age_group")
        .order("full_name")
        .limit(400),
    ]);
    if (!liste.ok) {
      setDurum(liste.error || "Belge listesi alınamadı.");
      return;
    }
    setDurum(null);
    setTalepler(liste.talepler ?? []);
    setBelgeler(liste.belgeler ?? []);
    setSporcular((sp.data as SporcuSecenek[] | null) ?? []);
  }, []);

  useEffect(() => {
    void yukle();
  }, [yukle]);

  const bekleyenTalepler = talepler.filter((t) => t.status === "bekliyor");
  const incelemeBekleyen = belgeler.filter((b) => b.status === "yuklendi");

  function kategoriDegistir(key: string) {
    setKategori(key);
    const kat = DOC_CATEGORIES.find((c) => c.key === key);
    setDocSecim(kat ? [...kat.docKeys] : []);
  }

  async function talepGonder(e: React.FormEvent) {
    e.preventDefault();
    if (!sporcuId) {
      onFeedback("Önce sporcu seçin.");
      return;
    }
    if (docSecim.length === 0) {
      onFeedback("En az bir belge türü işaretleyin.");
      return;
    }
    setBusy(true);
    const sonuc = await documentsIstem("talep-ac", {
      playerId: sporcuId,
      category: kategori,
      docTypes: docSecim,
      note: notText.trim() || null,
    });
    setBusy(false);
    if (!sonuc.ok) {
      onFeedback("Talep oluşturulamadı: " + (sonuc.error || "bilinmeyen hata"));
      return;
    }
    const isim = sporcular.find((s) => s.id === sporcuId)?.full_name || "";
    onFeedback(`Belge talebi gönderildi → ${isim}`);
    void onLogActivity(
      "Belge Talebi",
      `${isim} için ${categoryLabel(kategori)} talebi (${docSecim.length} belge)`
    );
    setNotText("");
    await yukle();
  }

  async function isle(govde: Record<string, unknown>, geri: string) {
    setBusy(true);
    const sonuc = await documentsIstem(String(govde.islem), govde);
    setBusy(false);
    if (!sonuc.ok) {
      onFeedback("İşlem başarısız: " + (sonuc.error || "bilinmeyen hata"));
      return;
    }
    // Sunucu "uyar" (örn. geçmişe ayarlanan süre sonu) bilgi mesajına eklenir.
    const uyar = typeof sonuc.uyar === "string" ? " " + sonuc.uyar : "";
    onFeedback(geri + uyar);
    await yukle();
  }

  // "url-al" → 900 sn imzalı URL. Sekme, kullanıcı jestiyle SENKRON açılır
  // (tarayıcı popup koruması await sonrası window.open'ı engeller); imzalı
  // adres gelince yönlendirilir, hata çıkarsa boş sekme kapatılır.
  async function belgeAc(b: PlayerDocument, indirme: boolean) {
    setBelgeAcilan(b.id);
    const pencere = window.open("", "_blank");
    try {
      const sonuc = await documentsIstem<{ url?: string; onizlemeler?: string[] }>("url-al", {
        documentId: b.id,
        ...(indirme ? { ad: b.file_name || `${docLabel(b.doc_type)}.pdf` } : {}),
      });
      if (!sonuc.ok || typeof sonuc.url !== "string" || !sonuc.url) {
        pencere?.close();
        onFeedback("Belge açılamadı: " + (sonuc.error || "bağlantı oluşturulamadı."));
        return;
      }
      try {
        if (pencere) pencere.opener = null;
      } catch {
        // tarayıcı izin vermese de sorun değil
      }
      if (pencere) pencere.location.href = sonuc.url;
      else window.open(sonuc.url, "_blank", "noopener,noreferrer");
    } catch {
      pencere?.close();
      onFeedback("Belge bağlantısı oluşturulamadı.");
    } finally {
      setBelgeAcilan(null);
    }
  }

  return (
    <div className="space-y-5">
      {durum ? (
        <div className="k-artik p-4 border border-[var(--status-danger-text)]/40 bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-xs font-extrabold flex items-center justify-between gap-3">
          <span>{durum}</span>
          <button type="button" className={DUGME + " border-[var(--status-danger-text)]/60 text-[var(--status-danger-text)]"} onClick={() => void yukle()}>
            Tekrar Dene
          </button>
        </div>
      ) : null}

      {/* Yeni talep */}
      <form onSubmit={talepGonder} className="k-artik p-5 sm:p-6 space-y-4">
        <div>
          <span className="k-koz text-[10px] block">/EVRAK TALEP SİSTEMİ</span>
          <h2 className="k-posta text-lg text-[var(--text-primary)]">Sporcudan Belge İste</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="k-koz text-[10px] block mb-1">Sporcu Seç</label>
            {/* ORTAK PlayerPicker (eski: el yazımı arama + 8'li çip listesi) */}
            <PlayerPicker
              players={sporcular}
              value={sporcuId}
              onChange={setSporcuId}
              placeholder="isim veya yaş grubu..."
              className="w-full"
            />
          </div>
          <div>
            <label className="k-koz text-[10px] block mb-1">Kategori</label>
            <div className="flex flex-wrap gap-1.5">
              {DOC_CATEGORIES.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => kategoriDegistir(c.key)}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border transition-colors cursor-pointer ${
                    kategori === c.key
                      ? "bg-[var(--brand-red)] text-white border-[var(--brand-red)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--brand-red)]"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <label className="k-koz text-[10px] block mb-1 mt-3">
              Belgeler ({docSecim.length}/{DOC_CATALOG.length})
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DOC_CATALOG.map((d) => {
                const sel = docSecim.includes(d.key);
                return (
                  <button
                    key={d.key}
                    type="button"
                    title={d.desc}
                    onClick={() =>
                      setDocSecim((prev) =>
                        prev.includes(d.key) ? prev.filter((k) => k !== d.key) : [...prev, d.key]
                      )
                    }
                    className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border transition-colors cursor-pointer ${
                      sel
                        ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"
                        : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div>
          <label className="k-koz text-[10px] block mb-1">Ek Not (isteğe bağlı)</label>
          <textarea
            value={notText}
            onChange={(e) => setNotText(e.target.value)}
            placeholder="Örn: Eksik imzalar tamamlandı, cuma gününe kadar yükleyin."
            rows={2}
            className="k-alan text-xs font-semibold w-full"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2.5 rounded-2xl bg-[var(--brand-red)] text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
        >
          Belge Talebini Gönder
        </button>
      </form>

      {/* Bekleyen talepler */}
      <div className="k-artik p-5 sm:p-6">
        <h3 className="k-posta text-base text-[var(--text-primary)] mb-3">
          Bekleyen Talepler ({bekleyenTalepler.length})
        </h3>
        {bekleyenTalepler.length === 0 ? (
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            Bekleyen belge talebi yok.
          </p>
        ) : (
          <div className="space-y-3">
            {bekleyenTalepler.map((t) => (
              <div
                key={t.id}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-extrabold text-[var(--text-primary)]">
                    {isimBelirle(t)}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[var(--brand-red)]/15 text-[var(--brand-red)] border border-[var(--brand-red)]/40">
                    {categoryLabel(t.category)}
                  </span>
                  <span className="text-[10px] font-bold text-[var(--text-muted)]">
                    {new Date(t.created_at).toLocaleString("tr-TR")} · {t.requested_by}
                  </span>
                </div>
                {t.note ? (
                  <p className="text-xs font-semibold text-[var(--text-secondary)] mt-1">{t.note}</p>
                ) : null}
                <p className="text-[11px] font-semibold text-[var(--text-muted)] mt-1">
                  {t.doc_types.map(docLabel).join(" • ")}
                </p>
                <div className="flex gap-2 mt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void isle({ islem: "talep-karar", requestId: t.id, durum: "tamamlandi" }, "Talep tamamlandı olarak işaretlendi.")
                    }
                    className={DUGME + " bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-text)]/40"}
                  >
                    Tamamlandı
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void isle({ islem: "talep-karar", requestId: t.id, durum: "kapatildi" }, "Talep kapatıldı.")
                    }
                    className={DUGME + " bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]"}
                  >
                    Kapat
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* İnceleme kuyruğu */}
      <div className="k-artik p-5 sm:p-6">
        <h3 className="k-posta text-base text-[var(--text-primary)] mb-3">
          Yüklenen Belgeler — İnceleme ({incelemeBekleyen.length} bekliyor)
        </h3>
        {belgeler.length === 0 ? (
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            Henüz belge yüklenmedi. Sporcular mobil “Belgelerim” ekranından yükler.
          </p>
        ) : (
          <div className="space-y-3">
            {belgeler.map((b) => {
              const durumBilgi = DOC_DURUM[b.status] ?? {
                label: b.status,
                cls: "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]",
              };
              const sureBilgi = sureRozet(b.expires_at);
              const sureDeger = sureTaslak[b.id] ?? b.expires_at ?? "";
              return (
                <div
                  key={b.id}
                  className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-[var(--text-primary)]">
                      {isimBelirle(b)} · {docLabel(b.doc_type)}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${durumBilgi.cls}`}>
                      {durumBilgi.label}
                    </span>
                    {sureBilgi ? (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${sureBilgi.cls}`}
                        title="Belgenin süre sonu (opsiyonel)"
                      >
                        {sureBilgi.metin}
                      </span>
                    ) : null}
                    <span className="text-[10px] font-bold text-[var(--text-muted)]">
                      {new Date(b.created_at).toLocaleString("tr-TR")} · {b.uploaded_by}
                    </span>
                  </div>
                  {b.status === "reddedildi" && b.admin_note ? (
                    <p className="text-[11px] font-bold text-[var(--status-danger-text)] mt-1">{b.admin_note}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-2 mt-2">
                    <button
                      type="button"
                      disabled={belgeAcilan === b.id}
                      onClick={() => void belgeAc(b, false)}
                      title="Yeni sekmede 900 sn geçerli imzalı bağlantıyla açılır"
                      className={DUGME + " bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] inline-flex items-center"}
                    >
                      {belgeAcilan === b.id ? "Açılıyor…" : "PDF'i Aç"}
                    </button>
                    {/* Sunucu imzayı content-disposition ile üretir (ad paramı);
                        cross-origin'de indirme yine sekmeye düşerse title bildirir. */}
                    <button
                      type="button"
                      disabled={belgeAcilan === b.id}
                      onClick={() => void belgeAc(b, true)}
                      title="PDF cihazına indirilir; inemezse yeni sekmede açılır"
                      className={DUGME + " bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] inline-flex items-center"}
                    >
                      İndir
                    </button>
                    {b.status !== "onaylandi" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void isle({ islem: "belge-karar", documentId: b.id, karar: "onaylandi" }, "Belge onaylandı.");
                          void onLogActivity("Belge Onayı", `${isimBelirle(b)} — ${docLabel(b.doc_type)}`);
                        }}
                        className={DUGME + " bg-[var(--status-success-bg)] text-[var(--status-success-text)] border-[var(--status-success-text)]/40"}
                      >
                        Onayla
                      </button>
                    ) : null}
                    {b.status !== "reddedildi" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRedSatir(redSatir === b.id ? null : b.id);
                          setRedNot("");
                        }}
                        className={DUGME + " bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-text)]/40"}
                      >
                        Reddet
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`"${docLabel(b.doc_type)}" kaydı ve PDF'i kalıcı silinsin mi?`)) return;
                        void isle({ islem: "belge-sil", documentId: b.id }, "Belge silindi.");
                        void onLogActivity("Belge Silme", `${isimBelirle(b)} — ${docLabel(b.doc_type)}`);
                      }}
                      className={DUGME + " bg-[var(--bg-surface)] text-[var(--status-danger-text)] border-[var(--status-danger-text)]/40"}
                    >
                      Sil
                    </button>
                  </div>
                  {/* Belge düzenleme — Süre Sonu (opsiyonel). Boş tarih = tanımsız;
                      "belge-sure" sunucusu boş stringle kolonu temizler. */}
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <label
                      htmlFor={`sure-${b.id}`}
                      className="k-koz text-[10px]"
                    >
                      Süre Sonu (opsiyonel)
                    </label>
                    <input
                      id={`sure-${b.id}`}
                      type="date"
                      value={sureDeger}
                      onChange={(e) =>
                        setSureTaslak((prev) => ({ ...prev, [b.id]: e.target.value }))
                      }
                      className="k-alan px-2 py-1.5 text-xs font-semibold [color-scheme:dark] w-auto"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void isle(
                          { islem: "belge-sure", documentId: b.id, expiresAt: sureDeger },
                          sureDeger ? `Süre sonu kaydedildi: ${sureDeger}.` : "Süre sonu kaldırıldı (süre tanımsız)."
                        );
                        void onLogActivity(
                          "Belge Süresi",
                          `${isimBelirle(b)} — ${docLabel(b.doc_type)}: ${sureDeger || "kaldırıldı"}`
                        );
                      }}
                      className={DUGME + " bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"}
                    >
                      Kaydet
                    </button>
                    {b.expires_at ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setSureTaslak((prev) => ({ ...prev, [b.id]: "" }));
                          void isle(
                            { islem: "belge-sure", documentId: b.id, expiresAt: "" },
                            "Süre sonu kaldırıldı (süre tanımsız)."
                          );
                          void onLogActivity(
                            "Belge Süresi",
                            `${isimBelirle(b)} — ${docLabel(b.doc_type)}: kaldırıldı`
                          );
                        }}
                        className={DUGME + " bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]"}
                      >
                        Kaldır
                      </button>
                    ) : null}
                  </div>
                  {redSatir === b.id ? (
                    <div className="flex gap-2 mt-2">
                      <input
                        value={redNot}
                        onChange={(e) => setRedNot(e.target.value)}
                        placeholder="Red gerekçesi (sporcuya gösterilir)..."
                        className="k-alan text-xs font-semibold flex-1"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void isle(
                            { islem: "belge-karar", documentId: b.id, karar: "reddedildi", adminNote: redNot.trim() },
                            "Belge reddedildi."
                          )
                        }
                        className={DUGME + " bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-[var(--status-danger-text)]/50"}
                      >
                        Gerekçeyle Reddet
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
