"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { useOnay } from "@/components/ui/OnayDialog";
import { SPRING } from "@/lib/motion";

const supabase = createClient();

/**
 * K1 (SIRA 3, 20.12): tarayıcıdan doğrudan PostgREST yazmaları kapandı —
 * insert/update/delete artık /api/admin/record üzerinden (personel yetkisi
 * sunucuda doğrulanır; anon anahtar herkese açıktır). Okumalar bilinçli olarak
 * anon kaldı (RLS SELECT politikaları sürüyor); storage upload'u da anon
 * politikle çalışmaya devam eder. Desen AttendanceReport.tsx ile birebir aynı.
 */
async function personelBasliklari(): Promise<Record<string, string>> {
  const basliklar: Record<string, string> = { "Content-Type": "application/json" };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) basliklar.Authorization = `Bearer ${token}`;
  return basliklar;
}

async function adminYaz(params: {
  table: string;
  islem: "insert" | "update" | "delete";
  veri?: Record<string, unknown>;
  filtre?: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/admin/record", {
      method: "POST",
      headers: await personelBasliklari(),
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

interface SponsorRow {
  id: string;
  title: string;
  company_name?: string | null;
  logo_url?: string | null;
  description?: string | null;
  link_url?: string | null;
  display_order?: number | null;
  is_active?: boolean | null;
  created_at?: string | null;
}

interface SponsorsTabProps {
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
}

const ROL_SECENEKLERI = [
  "Ana Sponsor",
  "Forma Sponsoru",
  "Antrenman Malzemeleri",
  "Tesis & Lojistik Destek",
  "Genç Takımlar Destek Paketi",
  "Diğer",
] as const;

const BOS_FORM = {
  roleChoice: "Ana Sponsor",
  customRole: "",
  company_name: "",
  logo_url: "",
  description: "",
  link_url: "",
  display_order: "0",
};

export function SponsorsTab({ onFeedback, onLogActivity }: SponsorsTabProps) {
  const { onay } = useOnay();
  const azaltilmis = useReducedMotion();

  const [sponsors, setSponsors] = useState<SponsorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ ...BOS_FORM });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const fetchSponsors = useCallback(async () => {
    const { data, error } = await supabase
      .from("sponsors")
      .select("*")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (!error && data) setSponsors(data as SponsorRow[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void fetchSponsors();
  }, [fetchSponsors]);

  function resolveRoleTitle(): string {
    if (form.roleChoice === "Diğer") {
      return form.customRole.trim();
    }
    return form.roleChoice.trim();
  }

  async function uploadLogo(file: File) {
    setUploading(true);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      const path = `sponsors/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}.${ext}`;
      for (const bucket of ["club-media", "avatars"]) {
        const { error } = await supabase.storage.from(bucket).upload(path, file, {
          upsert: true,
          contentType: file.type || undefined,
        });
        if (!error) {
          const { data } = supabase.storage.from(bucket).getPublicUrl(path);
          if (data?.publicUrl) {
            setForm((f) => ({ ...f, logo_url: data.publicUrl }));
            onFeedback("Logo yüklendi — kaydetmeyi unutmayın.");
            return;
          }
        }
      }
      onFeedback(
        "Logo yüklenemedi; doğrudan https:// görsel bağlantısı da girebilirsiniz."
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const finalTitle = resolveRoleTitle();
    if (!finalTitle) {
      onFeedback("Lütfen kutu rolünü seçin veya 'Diğer' için özel başlık yazın.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: finalTitle,
        company_name: form.company_name.trim() || null,
        logo_url: form.logo_url.trim() || null,
        description: form.description.trim() || null,
        link_url: form.link_url.trim() || null,
        display_order: Number(form.display_order) || 0,
      };

      if (editingId) {
        // K1 → /api/admin/record: update hedefi filtre.id (uuid).
        const res = await adminYaz({
          table: "sponsors",
          islem: "update",
          veri: payload,
          filtre: { id: editingId },
        });
        if (!res.ok) {
          onFeedback("Sponsor güncellenemedi: " + (res.error || "bilinmeyen hata"));
          return;
        }
        await onLogActivity("Sponsor Güncelleme", payload.title);
      } else {
        // K1 → /api/admin/record: insert satır döndürmez; liste zaten
        // fetchSponsors() ile baştan okunuyor, ek okuma gerekmez.
        const res = await adminYaz({
          table: "sponsors",
          islem: "insert",
          veri: payload,
        });
        if (!res.ok) {
          // 42P01 (tablo yok) mesajı uç "…(42P01)." içinde taşır — eski
          // kurulum-uyarısı metni korunur.
          onFeedback(
            "Sponsor eklenemedi: " +
              ((res.error || "").includes("42P01")
                ? "sponsors tablosu yok — supabase/updates-2026-11-27.sql dosyasını SQL Editör'de çalıştırın."
                : res.error || "bilinmeyen hata")
          );
          return;
        }
        await onLogActivity("Sponsor Ekleme", payload.title);
      }

      setForm({ ...BOS_FORM });
      setEditingId(null);
      onFeedback(
        editingId ? "Sponsor kutusu güncellendi." : "Yeni sponsor kutusu eklendi."
      );
      await fetchSponsors();
    } finally {
      setSaving(false);
    }
  }

  function startEdit(s: SponsorRow) {
    const matchedPreset = ROL_SECENEKLERI.find(
      (opt) => opt !== "Diğer" && opt === s.title
    );
    setEditingId(s.id);
    setForm({
      roleChoice: matchedPreset || "Diğer",
      customRole: matchedPreset ? "" : s.title || "",
      company_name: s.company_name || "",
      logo_url: s.logo_url || "",
      description: s.description || "",
      link_url: s.link_url || "",
      display_order: String(s.display_order ?? 0),
    });
  }

  async function toggleActive(s: SponsorRow) {
    const next = s.is_active === false;
    // K1 → /api/admin/record: tek kolon update.
    const res = await adminYaz({
      table: "sponsors",
      islem: "update",
      veri: { is_active: next },
      filtre: { id: s.id },
    });
    if (!res.ok) {
      onFeedback("Durum değiştirilemedi: " + (res.error || "bilinmeyen hata"));
      return;
    }
    onFeedback(
      next
        ? `"${s.title}" sayfada yeniden görünecek.`
        : `"${s.title}" sayfada gizlendi.`
    );
    await fetchSponsors();
  }

  async function removeSponsor(s: SponsorRow) {
    if (
      !(await onay(`"${s.title}" sponsor kutusu silinsin mi?`, {
        baslik: "Sponsor Kutusunu Sil",
        olumluMetin: "Evet, Sil",
      }))
    )
      return;
    // K1 → /api/admin/record: tek satır silme, hedef filtre.id.
    const res = await adminYaz({
      table: "sponsors",
      islem: "delete",
      filtre: { id: s.id },
    });
    if (!res.ok) {
      onFeedback("Silinemedi: " + (res.error || "bilinmeyen hata"));
      return;
    }
    if (editingId === s.id) {
      setEditingId(null);
      setForm({ ...BOS_FORM });
    }
    onFeedback("Sponsor kutusu silindi.");
    await onLogActivity("Sponsor Silme", s.title);
    await fetchSponsors();
  }

  return (
    <div className="space-y-6 text-[var(--text-primary)] tabular-nums">
      <form onSubmit={handleSave} className="k-artik p-5 sm:p-6 space-y-4">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">/SPONSORLUK SAYFASI</span>
          <h2 className="k-posta text-lg text-[var(--text-primary)]">
            {editingId ? "Sponsor Kutusunu Düzenle" : "Yeni Sponsor Kutusu Ekle"}
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Eklediğiniz kutular sitedeki sponsorluk bölümünde sırasına göre
            görünür; boş kalan roller kurumsal şablon olarak kalır.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="k-koz text-[10px] block">
              Kutu Rolü / Başlığı *
            </label>
            <select
              value={form.roleChoice}
              onChange={(e) =>
                setForm({
                  ...form,
                  roleChoice: e.target.value,
                  customRole: e.target.value === "Diğer" ? form.customRole : "",
                })
              }
              className="k-alan font-bold"
            >
              {ROL_SECENEKLERI.map((rol) => (
                <option key={rol} value={rol}>
                  {rol}
                </option>
              ))}
            </select>

            {form.roleChoice === "Diğer" && (
              <input
                type="text"
                required
                value={form.customRole}
                onChange={(e) => setForm({ ...form, customRole: e.target.value })}
                placeholder="Özel rol / başlık yazın (örn: Stadyum & Saha Sponsoru)"
                className="k-alan font-semibold text-xs"
              />
            )}
          </div>

          <div className="space-y-1">
            <label className="k-koz text-[10px] block">Firma Adı</label>
            <input
              value={form.company_name}
              onChange={(e) => setForm({ ...form, company_name: e.target.value })}
              className="k-alan font-semibold"
              placeholder="Örn: XYZ İnşaat A.Ş."
            />
          </div>

          <div className="space-y-1">
            <label className="k-koz text-[10px] block">Sıra</label>
            <input
              type="number"
              min={0}
              value={form.display_order}
              onChange={(e) =>
                setForm({ ...form, display_order: e.target.value })
              }
              className="k-alan font-bold"
            />
          </div>

          <div className="space-y-1">
            <label className="k-koz text-[10px] block">
              Web Sitesi (opsiyonel)
            </label>
            <input
              type="url"
              value={form.link_url}
              onChange={(e) => setForm({ ...form, link_url: e.target.value })}
              className="k-alan text-xs font-semibold"
              placeholder="https://..."
            />
          </div>
        </div>

        <textarea
          rows={2}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Kısa açıklama (örn: forma göğüs reklamı, 2026–2027 sezonu)"
          className="k-alan text-xs"
        />

        <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="k-koz text-[10px]">Sponsor Logosu</label>
            <label className="k-buton k-buton--lacivert !py-1 !px-2.5 !text-[11px]">
              {uploading ? "Yükleniyor..." : "Logo Yükle"}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadLogo(f);
                }}
              />
            </label>
          </div>
          <input
            type="url"
            value={form.logo_url}
            onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
            placeholder="https://... (yükleyince otomatik dolar)"
            className="k-alan !py-2 text-xs font-semibold"
          />
          {form.logo_url && (
            <div className="h-16 rounded-xl bg-white border border-[var(--border-subtle)] flex items-center justify-center p-2 overflow-hidden w-fit max-w-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={form.logo_url}
                alt="Logo önizleme"
                className="max-h-full max-w-full object-contain"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <motion.button
            whileTap={{ scale: 0.98 }}
            type="submit"
            disabled={saving || uploading}
            className="k-buton k-buton--kirmizi !px-5 !py-2.5"
          >
            {saving
              ? "Kaydediliyor..."
              : editingId
              ? "Değişiklikleri Kaydet"
              : "Kutuyu Ekle"}
          </motion.button>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm({ ...BOS_FORM });
              }}
              className="k-buton k-buton--hayalet !py-2.5 !px-4"
            >
              Düzenlemeyi Bırak
            </button>
          )}
        </div>
      </form>

      <div className="k-artik p-5 sm:p-6 space-y-3">
        <h3 className="k-posta text-lg text-[var(--text-primary)]">
          Mevcut Kutular ({sponsors.length})
        </h3>
        {loading ? (
          <div className="space-y-2" role="status" aria-label="Sponsorlar yükleniyor">
            <div className="h-16 rounded-xl k-iskelet" />
            <div className="h-16 rounded-xl k-iskelet" />
            <div className="h-16 w-2/3 rounded-xl k-iskelet" />
          </div>
        ) : sponsors.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Henüz sponsor eklenmemiş. Yukarıdaki formdan ilk sponsor kutusunu
            ekleyin.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            <AnimatePresence initial={false}>
              {sponsors.map((s) => (
                <motion.div
                  layout
                  key={s.id}
                  initial={azaltilmis ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={SPRING.yumusak}
                  className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center gap-3 text-sm"
                >
                  <div className="h-11 w-16 shrink-0 rounded-lg bg-white border border-[var(--border-subtle)] flex items-center justify-center p-1 overflow-hidden">
                    {s.logo_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={s.logo_url}
                        alt={s.company_name || s.title}
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <span className="text-[9px] font-bold text-[var(--text-muted)]">
                        logo yok
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="truncate">
                        {s.company_name || "—"}
                      </strong>
                      <span className="k-etiket k-etiket--lacivert">
                        {s.title}
                      </span>
                      <span className="text-[10px] font-bold text-[var(--text-muted)]">
                        sıra {s.display_order ?? 0}
                      </span>
                      {s.is_active === false && (
                        <span className="k-etiket k-etiket--tehlike">gizli</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleActive(s)}
                      className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-xs"
                    >
                      {s.is_active === false ? "Göster" : "Gizle"}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(s)}
                      className="k-buton k-buton--lacivert !py-1.5 !px-3 !text-xs"
                    >
                      Düzenle
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeSponsor(s)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer transition"
                    >
                      Sil
                    </button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}