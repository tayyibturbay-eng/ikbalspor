"use client";

// src/components/admin/DocumentsTab.tsx
//
// BELGE MERKEZİ (yönetim paneli) — mobil Belge Merkezi'nin masaüstü karşılığı.
// Tüm okuma/yazma /api/documents üzerinden (staff çerezi otomatik gider);
// tablolarda anon erişim olmadığı için burada doğrudan supabase yazma KULLANILMAZ.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  DOC_CATALOG,
  DOC_CATEGORIES,
  categoryLabel,
  docLabel,
  type DocumentRequest,
  type PlayerDocument,
} from "@/lib/documents";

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

function belgeUrl(storagePath: string): string {
  const { data } = supabase.storage.from("club-documents").getPublicUrl(storagePath);
  return data.publicUrl;
}

const DOC_DURUM: Record<string, { label: string; cls: string }> = {
  yuklendi: { label: "İnceleniyor", cls: "bg-amber-400/15 text-amber-300 border-amber-400/40" },
  onaylandi: { label: "Onaylı", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40" },
  reddedildi: { label: "Reddedildi", cls: "bg-rose-500/15 text-rose-300 border-rose-500/40" },
};

const DUGME =
  "px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

export function DocumentsTab({ onFeedback, onLogActivity }: DocumentsTabProps) {
  const [talepler, setTalepler] = useState<DocumentRequest[]>([]);
  const [belgeler, setBelgeler] = useState<PlayerDocument[]>([]);
  const [sporcular, setSporcular] = useState<SporcuSecenek[]>([]);
  const [durum, setDurum] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Yeni talep formu
  const [sporcuAra, setSporcuAra] = useState("");
  const [sporcuId, setSporcuId] = useState("");
  const [kategori, setKategori] = useState<string>(DOC_CATEGORIES[0].key);
  const [docSecim, setDocSecim] = useState<string[]>([...DOC_CATEGORIES[0].docKeys]);
  const [notText, setNotText] = useState("");

  // Satır bazlı red gerekçesi
  const [redSatir, setRedSatir] = useState<string | null>(null);
  const [redNot, setRedNot] = useState("");

  const yukle = useCallback(async () => {
    const [liste, sp] = await Promise.all([
      documentsIstem<{ talepler?: DocumentRequest[]; belgeler?: PlayerDocument[] }>("liste"),
      supabase
        .from("players")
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

  const filtreliSporcular = useMemo(() => {
    const q = sporcuAra.trim().toLocaleLowerCase("tr-TR");
    const liste = q
      ? sporcular.filter(
          (s) =>
            s.full_name.toLocaleLowerCase("tr-TR").includes(q) ||
            (s.age_group || "").toLocaleLowerCase("tr-TR").includes(q)
        )
      : sporcular;
    return liste.slice(0, 8);
  }, [sporcular, sporcuAra]);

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
    onFeedback(geri);
    await yukle();
  }

  return (
    <div className="space-y-5">
      {durum ? (
        <div className="k-artik p-4 border border-rose-500/40 bg-rose-950/30 text-rose-200 text-xs font-extrabold flex items-center justify-between gap-3">
          <span>{durum}</span>
          <button type="button" className={DUGME + " border-rose-400/60 text-rose-100"} onClick={() => void yukle()}>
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
            <label className="k-koz text-[10px] block mb-1">Sporcu Ara</label>
            <input
              value={sporcuAra}
              onChange={(e) => setSporcuAra(e.target.value)}
              placeholder="isim veya yaş grubu..."
              className="k-alan font-semibold"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {filtreliSporcular.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSporcuId(s.id)}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border transition-colors cursor-pointer ${
                    sporcuId === s.id
                      ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                  }`}
                >
                  {s.full_name} ({s.age_group})
                </button>
              ))}
              {sporcular.length > 0 && filtreliSporcular.length === 0 ? (
                <span className="text-[10px] font-bold text-[var(--text-muted)]">
                  Eşleşen sporcu yok
                </span>
              ) : null}
            </div>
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
                    className={DUGME + " bg-emerald-600/20 text-emerald-300 border-emerald-500/50"}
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
                cls: "bg-white/5 text-[var(--text-secondary)] border-[var(--border-subtle)]",
              };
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
                    <span className="text-[10px] font-bold text-[var(--text-muted)]">
                      {new Date(b.created_at).toLocaleString("tr-TR")} · {b.uploaded_by}
                    </span>
                  </div>
                  {b.status === "reddedildi" && b.admin_note ? (
                    <p className="text-[11px] font-bold text-rose-300 mt-1">{b.admin_note}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-2 mt-2">
                    <a
                      href={belgeUrl(b.storage_path)}
                      target="_blank"
                      rel="noreferrer"
                      className={DUGME + " bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] inline-flex items-center"}
                    >
                      PDF'i Aç
                    </a>
                    {/* Cross-origin bucket'ta download attribute sessizce
                        yok sayılabilir; tarayıcı sekmede açar — title bildirir. */}
                    <a
                      href={belgeUrl(b.storage_path)}
                      target="_blank"
                      rel="noreferrer"
                      download={b.file_name || `${docLabel(b.doc_type)}.pdf`}
                      title="PDF cihazına indirilir; inemezse yeni sekmede açılır"
                      className={DUGME + " bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] inline-flex items-center"}
                    >
                      İndir
                    </a>
                    {b.status !== "onaylandi" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void isle({ islem: "belge-karar", documentId: b.id, karar: "onaylandi" }, "Belge onaylandı.");
                          void onLogActivity("Belge Onayı", `${isimBelirle(b)} — ${docLabel(b.doc_type)}`);
                        }}
                        className={DUGME + " bg-emerald-600/20 text-emerald-300 border-emerald-500/50"}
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
                        className={DUGME + " bg-rose-600/20 text-rose-300 border-rose-500/50"}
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
                      className={DUGME + " bg-[var(--bg-surface)] text-rose-300 border-rose-500/40"}
                    >
                      Sil
                    </button>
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
                        className={DUGME + " bg-rose-600/30 text-rose-200 border-rose-500/60"}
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
