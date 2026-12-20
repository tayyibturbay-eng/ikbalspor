"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { Coach, UserRole } from "@/types/club";
import { EASE, SPRING } from "@/lib/motion";
import { isEnvanterMediaRow } from "@/lib/club-utils";

const supabase = createClient();

/**
 * K1: club_messages yazmaları (paylaşım insert'i ve silme) artık
 * /api/admin/record personel ucundan geçer (AttendanceReport.tsx kanonik
 * desen). Storage upload'ları bilinçli olarak yerinde kaldı — uç yalnız
 * tablo yazmalarını kapsar.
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
  islem: "insert" | "delete";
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

export type MediaCategory = "Antrenman" | "Maç Günü";
export type MediaFilterCategory = "Tümü" | MediaCategory;

export interface ClubMediaPost {
  id: string;
  body?: string | null;
  message_text?: string | null;
  age_group?: string | null;
  sender_name?: string | null;
  image_url?: string | null;
  created_at?: string | null;
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function parseMediaCategory(raw?: string | null): MediaCategory | null {
  const val = (raw || "").trim();
  if (
    val.includes("[MEDYA:Maç Günü]") ||
    val.toLowerCase().includes("maç günü")
  ) {
    return "Maç Günü";
  }
  if (
    val.includes("[MEDYA:Antrenman]") ||
    val.toLowerCase().includes("antrenman")
  ) {
    return "Antrenman";
  }
  return null;
}

export function extractMediaItemDetails(item: ClubMediaPost): {
  category: MediaCategory;
  captionTitle: string;
  captionDesc: string;
  mediaUrl: string | null;
  mediaDate: string | null;
} {
  const rawContent = (item.body || item.message_text || "").trim();
  const category: MediaCategory =
    parseMediaCategory(rawContent) ||
    parseMediaCategory(item.age_group) ||
    "Antrenman";

  const dateTagMatch = rawContent.match(/\[TARIH:(\d{4}-\d{2}-\d{2})\]/i);
  const mediaDate = dateTagMatch?.[1] || item.created_at?.slice(0, 10) || null;

  const directImg = (item.image_url || "").trim();
  const urlMatch = rawContent.match(/https?:\/\/\S+/i);
  const mediaUrl =
    directImg || urlMatch?.[0]?.replace(/[),.;]+$/, "") || null;

  const cleanLines = rawContent
    .replace(/\[MEDYA:(?:Antrenman|Maç Günü)\]/gi, "")
    .replace(/\[TARIH:\d{4}-\d{2}-\d{2}\]/gi, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\b(?:Görsel|Resim|Fotoğraf|Kategori|Tarih)\s*:.*$/gim, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const captionTitle = cleanLines[0] || `${category} Paylaşımı`;
  const captionDesc = cleanLines.length > 1 ? cleanLines.slice(1).join(" ") : "";

  return {
    category,
    captionTitle,
    captionDesc,
    mediaUrl,
    mediaDate,
  };
}

interface MediaTabProps {
  role: UserRole;
  adminName: string;
  activeCoach: Coach | null;
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
}

export function MediaTab({
  role,
  adminName,
  activeCoach,
  onFeedback,
  onLogActivity,
}: MediaTabProps) {
  const azaltilmis = useReducedMotion();

  const [selectedCategory, setSelectedCategory] =
    useState<MediaCategory>("Antrenman");
  const [filterCategory, setFilterCategory] =
    useState<MediaFilterCategory>("Tümü");
  const [title, setTitle] = useState("");
  const [mediaDate, setMediaDate] = useState<string>(() => getTodayIsoDate());
  const [description, setDescription] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mediaPosts, setMediaPosts] = useState<ClubMediaPost[]>([]);

  const loadMediaPosts = useCallback(async () => {
    const res = await supabase
      .from("club_messages")
      .select(
        "id, body, message_text, age_group, sender_name, image_url, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(80);

    let rows = res.data as ClubMediaPost[] | null;
    if (res.error) {
      const fallback = await supabase
        .from("club_messages")
        .select("id, body, message_text, age_group, sender_name, created_at")
        .order("created_at", { ascending: false })
        .limit(80);
      rows = fallback.data as ClubMediaPost[] | null;
    }

    const onlyMedia = (rows || []).filter((row) => {
      const txt = `${row.body || ""} ${row.message_text || ""} ${
        row.age_group || ""
      }`;
      if (isEnvanterMediaRow(`${row.body || ""} ${row.message_text || ""}`, row.age_group)) {
        return false;
      }
      return txt.includes("[MEDYA:") || txt.startsWith("Medya •");
    });
    setMediaPosts(onlyMedia);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMediaPosts();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMediaPosts]);

  async function handleFileUpload(file: File) {
    setUploading(true);
    try {
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
      const path = `media/${
        selectedCategory === "Maç Günü" ? "match-day" : "training"
      }/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      for (const bucket of ["club-media", "avatars"]) {
        const { error } = await supabase.storage
          .from(bucket)
          .upload(path, file, {
            upsert: true,
            contentType: file.type || undefined,
          });
        if (!error) {
          const { data } = supabase.storage.from(bucket).getPublicUrl(path);
          if (data?.publicUrl) {
            setImageUrl(data.publicUrl);
            onFeedback("Medya dosyası yüklendi ve bağlantı hazırlandı.");
            return;
          }
        }
      }

      onFeedback(
        "Görsel yüklenemedi: Storage izinlerini kontrol edin veya doğrudan https:// görsel bağlantısı girin."
      );
    } finally {
      setUploading(false);
    }
  }

  async function handlePublishMedia(e: React.FormEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanUrl = imageUrl.trim();
    const effectiveDate = mediaDate.trim() || getTodayIsoDate();

    if (!cleanTitle) {
      onFeedback("Lütfen medya başlığı girin.");
      return;
    }
    if (!cleanUrl) {
      onFeedback("Lütfen bir görsel yükleyin veya görsel bağlantısı girin.");
      return;
    }

    setSubmitting(true);
    try {
      const author =
        role === "coach" && activeCoach
          ? activeCoach.full_name
          : adminName || "Yönetici";
      const tag = `[MEDYA:${selectedCategory}]`;
      const dateTag = `[TARIH:${effectiveDate}]`;
      const combinedBody = [
        `${tag} ${dateTag} ${cleanTitle}`,
        description.trim() || null,
        `Görsel: ${cleanUrl}`,
      ]
        .filter(Boolean)
        .join("\n");

      const createdAtIso = `${effectiveDate}T12:00:00.000Z`;

      // K1: Insert uca taşındı (tüm kolonlar TABLO_KOLONLARI.club_messages
      // beyaz listesinde). Eski "image_url kolonu yoksa onsuz tekrar dene"
      // basamağı aynen korundu. Uç satır döndürmez; arşiv zaten loadMediaPosts
      // ile en baştan okunuyor, dönen satır kullanılmıyordu.
      const ilk = await adminYaz({
        table: "club_messages",
        islem: "insert",
        veri: {
          body: combinedBody,
          message_text: combinedBody,
          age_group: `Medya • ${selectedCategory}`,
          sender_name: author,
          image_url: cleanUrl,
          created_at: createdAtIso,
        },
      });

      if (!ilk.ok) {
        const yedek = await adminYaz({
          table: "club_messages",
          islem: "insert",
          veri: {
            body: combinedBody,
            message_text: combinedBody,
            age_group: `Medya • ${selectedCategory}`,
            sender_name: author,
            created_at: createdAtIso,
          },
        });
        if (!yedek.ok) {
          onFeedback("Medya paylaşılamadı: " + yedek.error);
          return;
        }
      }

      await onLogActivity(
        "Medya Paylaşımı",
        `[${selectedCategory}] (${effectiveDate}) ${cleanTitle} (${cleanUrl})`
      );
      onFeedback(
        `${selectedCategory} kategorisinde (${effectiveDate}) medya içeriği yayınlandı.`
      );
      setTitle("");
      setMediaDate(getTodayIsoDate());
      setDescription("");
      setImageUrl("");
      await loadMediaPosts();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeletePost(postId: string) {
    const snapshot = mediaPosts;
    setMediaPosts((prev) => prev.filter((p) => p.id !== postId));
    // K1: Tek id'li silme — uçta `delete` + filtre.id karşılığı (tek satır,
    // sil-toplu gerekmez). Optimistik kaldırma ve snapshot'a dönüş korundu.
    const sil = await adminYaz({
      table: "club_messages",
      islem: "delete",
      filtre: { id: postId },
    });
    if (!sil.ok) {
      setMediaPosts(snapshot);
      onFeedback("İçerik silinemedi: " + sil.error);
      return;
    }
    onFeedback("Medya içeriği silindi.");
  }

  const filteredPosts = mediaPosts.filter((p) => {
    if (filterCategory === "Tümü") return true;
    return extractMediaItemDetails(p).category === filterCategory;
  });

  return (
    <div className="space-y-6 text-[var(--text-primary)] tabular-nums">
      <form onSubmit={handlePublishMedia} className="k-artik p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <span className="k-koz text-[10px] !text-[var(--brand-red)] block">
              MEDYA YÖNETİMİ
            </span>
            <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
              Medya Sayfasına İçerik Ekle
            </h2>
          </div>
          <span className="k-etiket k-etiket--lacivert">
            Seçili Kategori: {selectedCategory}
          </span>
        </div>

        <div className="space-y-1.5">
          <label className="k-koz text-[10px] block">
            Yükleme Kategorisi Seçin
          </label>
          <div className="flex flex-wrap gap-2">
            {(["Antrenman", "Maç Günü"] as const).map((cat) => {
              const active = selectedCategory === cat;
              return (
                <motion.button
                  key={cat}
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-4 py-2 rounded-xl text-xs font-black border cursor-pointer transition-colors ${
                    active
                      ? "bg-[var(--brand-red)] text-white border-[var(--brand-red)] shadow-xs"
                      : "bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-strong)] hover:border-[var(--brand-navy)]"
                  }`}
                >
                  {cat}
                </motion.button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <label className="k-koz text-[10px] block mb-1.5">Başlık *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                selectedCategory === "Maç Günü"
                  ? "Örn: Hafta Sonu Maç Günü Kareleri"
                  : "Örn: Nazmi Avluca Takım İdmanı"
              }
              className="k-alan font-bold"
            />
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-1.5">
              Paylaşım Tarihi (Varsayılan: Bugün)
            </label>
            <input
              type="date"
              value={mediaDate}
              onChange={(e) => setMediaDate(e.target.value || getTodayIsoDate())}
              className="k-alan font-bold"
            />
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-1.5">
              Görsel URL veya Yükleme *
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://... veya dosya yükleyin"
                className="k-alan font-semibold"
              />
              <label className="k-buton k-buton--lacivert shrink-0">
                {uploading ? "Yükleniyor..." : "Dosya Seç"}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileUpload(f);
                  }}
                />
              </label>
            </div>
          </div>
        </div>

        <div>
          <label className="k-koz text-[10px] block mb-1.5">
            Kısa Açıklama (Opsiyonel)
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Antrenman veya maç günü paylaşımına ilişkin kısa not..."
            className="k-alan"
          />
        </div>

        {imageUrl.trim() && (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-3 flex items-center gap-3">
            <img
              src={imageUrl.trim()}
              alt="Medya önizleme"
              className="w-16 h-16 rounded-xl object-cover border border-[var(--border-subtle)] bg-white shrink-0"
            />
            <div className="min-w-0 text-xs">
              <div className="font-black text-[var(--text-primary)]">
                Görsel Önizleme ({selectedCategory} •{" "}
                {mediaDate.trim() || getTodayIsoDate()})
              </div>
              <div className="text-[var(--text-secondary)] truncate">
                {imageUrl.trim()}
              </div>
            </div>
          </div>
        )}

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          disabled={submitting || uploading}
          className="k-buton k-buton--kirmizi !px-6 !py-3 !text-sm"
        >
          {submitting
            ? "Paylaşılıyor..."
            : `${selectedCategory} Kategorisinde Paylaş`}
        </motion.button>
      </form>

      <div className="k-artik p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="k-koz text-[10px] block">YAYINLANAN MEDYA</span>
            <h3 className="k-posta text-lg text-[var(--text-primary)]">
              Medya Arşivi ({filteredPosts.length})
            </h3>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(["Tümü", "Antrenman", "Maç Günü"] as const).map((btn) => {
              const active = filterCategory === btn;
              return (
                <button
                  key={btn}
                  type="button"
                  onClick={() => setFilterCategory(btn)}
                  className={`relative px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? "text-white"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {active && !azaltilmis && (
                    <motion.span
                      layoutId="admin-medya-filtre-pil"
                      transition={SPRING.yumusak}
                      className="absolute inset-0 rounded-xl bg-[var(--brand-navy)]"
                    />
                  )}
                  {active && azaltilmis && (
                    <span className="absolute inset-0 rounded-xl bg-[var(--brand-navy)]" />
                  )}
                  <span className="relative z-10">{btn}</span>
                </button>
              );
            })}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {filteredPosts.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs font-bold text-[var(--text-secondary)]">
              Bu kategoride henüz medya paylaşımı yok.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredPosts.map((post) => {
                const details = extractMediaItemDetails(post);
                return (
                  <motion.div
                    layout
                    key={post.id}
                    initial={azaltilmis ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.25, ease: EASE.yumusak }}
                    className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] overflow-hidden flex flex-col justify-between"
                  >
                    <div>
                      {details.mediaUrl ? (
                        <img
                          src={details.mediaUrl}
                          alt={details.captionTitle}
                          className="w-full h-44 object-cover bg-[var(--brand-deep)]"
                        />
                      ) : (
                        <div className="w-full h-44 bg-[var(--brand-navy)] text-[var(--brand-amber)] flex items-center justify-center text-xs font-black">
                          {details.category}
                        </div>
                      )}
                      <div className="p-4 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="k-etiket k-etiket--tehlike">
                            {details.category}
                          </span>
                          {details.mediaDate && (
                            <span className="text-[11px] font-bold text-[var(--text-muted)]">
                              {details.mediaDate.slice(0, 10)}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-black text-[var(--text-primary)] pt-0.5">
                          {details.captionTitle}
                        </div>
                        {details.captionDesc && (
                          <p className="text-xs text-[var(--text-secondary)] line-clamp-2">
                            {details.captionDesc}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="px-3.5 pb-3.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleDeletePost(post.id)}
                        className="px-3 py-1 rounded-lg bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer"
                      >
                        Sil
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}