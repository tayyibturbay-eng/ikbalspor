"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { AGE_GROUPS, Coach, UserRole } from "@/types/club";
import { sendPushViaApi } from "@/lib/club-utils";
import { SPRING } from "@/lib/motion";
import { useOnay } from "@/components/ui/OnayDialog";

const supabase = createClient();
const DEFAULT_CLUB_LOGO_URL = "https://www.ikbalspor.com/logo-square.png";

interface ClubMessageRow {
  id: string;
  body?: string | null;
  message_text?: string | null;
  age_group?: string | null;
  sender_name?: string | null;
  created_at?: string | null;
  image_url?: string | null;
  icon_url?: string | null;
  sound_key?: string | null;
}

interface NotificationsTabProps {
  role: UserRole;
  adminName: string;
  activeCoach: Coach | null;
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
}

const SOUND_OPTIONS = [
  {
    value: "default",
    label: "Varsayılan Bildirim Sesi",
    freq: 740,
    type: "sine" as OscillatorType,
  },
  {
    value: "whistle_alert",
    label: "Düdük & Tribün Sesi",
    freq: 880,
    type: "triangle" as OscillatorType,
  },
  {
    value: "chime_soft",
    label: "Yumuşak Kulüp Sinyali",
    freq: 660,
    type: "sine" as OscillatorType,
  },
  {
    value: "urgent_horn",
    label: "Acil Maç / Duyuru Uyarısı",
    freq: 520,
    type: "sawtooth" as OscillatorType,
  },
] as const;

export function NotificationsTab({
  role,
  adminName,
  activeCoach,
  onFeedback,
  onLogActivity,
}: NotificationsTabProps) {
  const { onay } = useOnay();
  const [notifTargetGroups, setNotifTargetGroups] = useState<string[]>(["Tümü"]);
  const [notifTitle, setNotifTitle] = useState("");
  const [notifBody, setNotifBody] = useState("");
  const [notifIconUrl, setNotifIconUrl] = useState(DEFAULT_CLUB_LOGO_URL);
  const [notifImageUrl, setNotifImageUrl] = useState("");
  const [notifSound, setNotifSound] = useState<string>("default");
  const [customAudioUrl, setCustomAudioUrl] = useState<string>("");
  const [uploadingMedia, setUploadingMedia] = useState<boolean>(false);
  const [notifSaveAnnouncement, setNotifSaveAnnouncement] = useState(true);
  const [notifSending, setNotifSending] = useState(false);

  const [historyMessages, setHistoryMessages] = useState<ClubMessageRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);

    const tam = await supabase
      .from("club_messages")
      .select(
        "id, body, message_text, age_group, sender_name, created_at, image_url, icon_url, sound_key"
      )
      .order("created_at", { ascending: false })
      .limit(50);

    let data: ClubMessageRow[] | null = tam.data as ClubMessageRow[] | null;
    let error = tam.error;
    if (error) {
      const sade = await supabase
        .from("club_messages")
        .select("id, body, message_text, age_group, sender_name, created_at")
        .order("created_at", { ascending: false })
        .limit(50);
      data = sade.data as ClubMessageRow[] | null;
      error = sade.error;
    }
    setHistoryLoading(false);
    if (!error && data) {
      setHistoryMessages(data as ClubMessageRow[]);
    }
  }, []);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  function playTonePreview(soundKey: string) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const selected =
        SOUND_OPTIONS.find((s) => s.value === soundKey) || SOUND_OPTIONS[0];
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = selected.type;
      osc.frequency.value = selected.freq;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch {
      // sessiz geç
    }
  }

  function handlePreviewSound() {
    if (customAudioUrl.trim()) {
      try {
        const audio = new Audio(customAudioUrl.trim());
        void audio.play().catch(() => {
          playTonePreview(notifSound);
        });
        return;
      } catch {
        // fallback
      }
    }
    playTonePreview(notifSound);
  }

  async function uploadOrCreateLink(
    file: File,
    folder: "images" | "sounds" | "content"
  ) {
    setUploadingMedia(true);
    try {
      const ext = (file.name.split(".").pop() || "bin").toLowerCase();
      const path = `notifications/${folder}/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}.${ext}`;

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
            if (folder === "images") {
              setNotifIconUrl(data.publicUrl);
              onFeedback("Özel bildirim ikonu yüklendi ve uygulanacak.");
            } else if (folder === "content") {
              setNotifImageUrl(data.publicUrl);
              onFeedback(
                "Bildirim görseli yüklendi — içerikte büyük görsel olarak görünecek."
              );
            } else {
              setCustomAudioUrl(data.publicUrl);
              onFeedback(
                "Ses dosyası yüklendi ve genel HTTPS bağlantısı oluşturuldu."
              );
            }
            return;
          }
        }
      }

      onFeedback(
        "Medya yüklenemedi: Lütfen Supabase Storage bucket izinlerini kontrol edin veya doğrudan https:// görsel bağlantısı girin."
      );
    } finally {
      setUploadingMedia(false);
    }
  }

  async function handleSendCustomPush(e: React.FormEvent) {
    e.preventDefault();
    if (!notifTitle.trim() || !notifBody.trim()) {
      onFeedback("Lütfen bildirim başlığı ve mesajını yazın.");
      return;
    }
    setNotifSending(true);
    const groups = notifTargetGroups.length === 0 ? ["Tümü"] : notifTargetGroups;
    const resolveSiteUrl = (u: string) =>
      u.startsWith("/") ? `https://www.ikbalspor.com${u}` : u;
    const resolvedIcon = resolveSiteUrl(
      notifIconUrl.trim() || DEFAULT_CLUB_LOGO_URL
    );
    const resolvedContent = notifImageUrl.trim()
      ? resolveSiteUrl(notifImageUrl.trim())
      : resolvedIcon;
    const activeSoundValue = notifSound || "default";
    const senderName =
      role === "coach" && activeCoach
        ? activeCoach.full_name
        : adminName || "Yönetici";

    const { data: sessionData } = await supabase.auth.getSession();
    let accessToken = sessionData.session?.access_token;
    if (!accessToken) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      accessToken = refreshed.session?.access_token;
    }

    let coachStaffSession: string | undefined;
    try {
      const rawCoach = localStorage.getItem("ikbal_coach");
      if (rawCoach) {
        const parsed = JSON.parse(rawCoach) as {
          staffSession?: string;
          staffToken?: string;
        };
        coachStaffSession = parsed.staffSession || parsed.staffToken;
      }
    } catch {
      // yoksay
    }

    const pushRes = await sendPushViaApi(
      groups,
      notifTitle.trim(),
      notifBody.trim(),
      {
        imageUrl: resolvedContent,
        iconUrl: resolvedIcon,
        sound: activeSoundValue,
        announce: notifSaveAnnouncement,
        senderName,
        ...(accessToken ? { accessToken } : {}),
        ...(coachStaffSession ? { staffSession: coachStaffSession } : {}),
      }
    );

    if (notifSaveAnnouncement && !pushRes.error) {
      await fetchHistory();
    }

    const sayim = [`${pushRes.sentCount}/${pushRes.total} cihaz`];
    if (pushRes.failed > 0) sayim.push(`${pushRes.failed} başarısız`);
    if (pushRes.rejected > 0) sayim.push(`${pushRes.rejected} reddedildi`);
    if (pushRes.removedInvalid > 0)
      sayim.push(`${pushRes.removedInvalid} ölü kayıt temizlendi`);

    await onLogActivity(
      "Bildirim Gönderimi",
      `[${groups.join(", ")}] ${notifTitle.trim()} • Ses: ${activeSoundValue} • ${
        pushRes.error ? `HATA: ${pushRes.error}` : sayim.join(" · ")
      }`
    );
    setNotifSending(false);

    const duyuruNotu =
      notifSaveAnnouncement && !pushRes.error ? " Duyuru kaydedildi." : "";
    if (pushRes.error) {
      onFeedback(`Bildirim gönderilemedi: ${pushRes.error}${duyuruNotu}`);
    } else if (pushRes.total === 0) {
      onFeedback(
        `Seçili hedefte (${groups.join(
          ", "
        )}) hiç kayıtlı cihaz bulunamadı. İki olası neden: (1) sporcular mobil uygulamada bildirim izni verip giriş yapmadı, (2) token kayıtlarının yaş grubu (age_group) seçtiğiniz grupla eşleşmiyor.` +
          duyuruNotu +
          (pushRes.uyari ? ` Uyarı: ${pushRes.uyari}` : "")
      );
    } else {
      onFeedback(
        `Bildirim: ${sayim.join(" · ")}.${
          pushRes.uyari ? ` Uyarı: ${pushRes.uyari}` : ""
        }${duyuruNotu}`
      );
      if (pushRes.sentCount > 0) {
        setNotifTitle("");
        setNotifBody("");
      }
    }
  }

  async function handleDeleteMessage(id: string) {
    // Yıkıcı işlem: OnaySaglayıcı (useOnay) deseni — PlayersTab örneği.
    const tamam = await onay("Bu bildirim/duyuru kalıcı olarak silinsin mi?", {
      baslik: "Bildirimi Sil",
      olumluMetin: "Evet, Sil",
    });
    if (!tamam) return;

    const snapshot = historyMessages;
    setHistoryMessages((prev) => prev.filter((m) => m.id !== id));
    onFeedback("Bildirim silindi.");

    const { error } = await supabase.from("club_messages").delete().eq("id", id);
    if (error) {
      setHistoryMessages(snapshot);
      onFeedback("Bildirim silinemedi, geri alındı: " + error.message);
      return;
    }
    await onLogActivity("Bildirim Silme", `Geçmiş bildirim silindi (#${id})`);
  }

  async function handleClearAllMessages() {
    if (historyMessages.length === 0) return;

    // Toplu temizlik geri alınamaz — önce onay sorulur.
    const tamam = await onay(
      `Geçmişteki tüm bildirim/duyurular (${historyMessages.length} kayıt) kalıcı olarak silinecek. Onaylıyor musunuz?`,
      { baslik: "Tümünü Temizle", olumluMetin: `Evet, ${historyMessages.length} kaydı sil` }
    );
    if (!tamam) return;

    const snapshot = historyMessages;
    const ids = historyMessages.map((m) => m.id);

    setClearingAll(true);
    setHistoryMessages([]);
    onFeedback("Tüm geçmiş bildirimler temizlendi.");

    const { error } = await supabase.from("club_messages").delete().in("id", ids);
    setClearingAll(false);

    if (error) {
      setHistoryMessages(snapshot);
      onFeedback("Geçmiş bildirimler temizlenemedi, geri alındı: " + error.message);
      return;
    }

    await onLogActivity(
      "Bildirimleri Temizle",
      `${ids.length} geçmiş bildirim/duyuru temizlendi.`
    );
  }

  const activeSoundLabel =
    SOUND_OPTIONS.find((s) => s.value === notifSound)?.label || notifSound;
  const effectiveIconSrc = notifIconUrl.trim() || DEFAULT_CLUB_LOGO_URL;

  return (
    <div className="space-y-6 max-w-5xl text-[var(--text-primary)] tabular-nums">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSendCustomPush}
          className="lg:col-span-7 k-artik p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <span className="k-koz text-[10px] block">ANLIK İLETİŞİM</span>
              <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
                İsteğe Bağlı Anlık Bildirim Gönder
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Öntanımlı olarak kulüp logosu kullanılır; isteğe bağlı özel
                ikon eklerseniz uygulama ikonu yerine bu görsel uygulanır.
              </p>
            </div>
            <span className="k-etiket k-etiket--lacivert">
              Hedef: {notifTargetGroups.join(", ")}
            </span>
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-2">Hedef Kitle:</label>
            <div className="flex flex-wrap gap-1.5">
              {["Tümü", ...AGE_GROUPS].map((g) => {
                const selected = notifTargetGroups.includes(g);
                return (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    key={g}
                    onClick={() => {
                      if (g === "Tümü") {
                        setNotifTargetGroups(["Tümü"]);
                      } else {
                        const withoutAll = notifTargetGroups.filter(
                          (x) => x !== "Tümü"
                        );
                        const next = selected
                          ? withoutAll.filter((x) => x !== g)
                          : [...withoutAll, g];
                        setNotifTargetGroups(next.length === 0 ? ["Tümü"] : next);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                      selected
                        ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)] shadow-2xs"
                        : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {g === "Çorum Süper Amatör Ligi" ? "SAL" : g}
                  </motion.button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-1.5">
              Bildirim Başlığı *
            </label>
            <input
              type="text"
              required
              placeholder="Örn: Antrenman Saati Değişikliği"
              value={notifTitle}
              onChange={(e) => setNotifTitle(e.target.value)}
              className="k-alan font-bold"
            />
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-1.5">
              Bildirim Mesajı *
            </label>
            <textarea
              rows={3}
              required
              placeholder="Sporculara iletmek istediğiniz mesajı yazın..."
              value={notifBody}
              onChange={(e) => setNotifBody(e.target.value)}
              className="k-alan"
            />
          </div>

          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="k-koz text-[10px]">
                Bildirim İkonu (Öntanımlı: Kulüp Logosu • İsteğe Bağlı Görsel)
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNotifIconUrl(DEFAULT_CLUB_LOGO_URL)}
                  className="k-buton k-buton--hayalet !py-1 !px-2.5 !text-[11px]"
                >
                  Kulüp Logosu
                </button>
                <label className="k-buton k-buton--lacivert !py-1 !px-2.5 !text-[11px]">
                  {uploadingMedia ? "Yükleniyor..." : "İkon Görseli Yükle"}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadOrCreateLink(f, "images");
                    }}
                  />
                </label>
              </div>
            </div>
            <input
              type="text"
              value={notifIconUrl}
              onChange={(e) => setNotifIconUrl(e.target.value)}
              placeholder="https://www.ikbalspor.com/logo-square.png"
              className="k-alan !py-2 text-xs font-semibold"
            />
          </div>

          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="k-koz text-[10px]">
                Bildirim Görseli — İçerik (Opsiyonel)
              </label>
              <div className="flex items-center gap-2">
                {notifImageUrl && (
                  <button
                    type="button"
                    onClick={() => setNotifImageUrl("")}
                    className="k-buton k-buton--hayalet !py-1 !px-2.5 !text-[11px]"
                  >
                    Kaldır
                  </button>
                )}
                <label className="k-buton k-buton--lacivert !py-1 !px-2.5 !text-[11px]">
                  {uploadingMedia ? "Yükleniyor..." : "Görsel Yükle"}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadOrCreateLink(f, "content");
                    }}
                  />
                </label>
              </div>
            </div>
            <input
              type="text"
              value={notifImageUrl}
              onChange={(e) => setNotifImageUrl(e.target.value)}
              placeholder="Maç afişi, duyuru görseli... (boş bırakılırsa ikon kullanılır)"
              className="k-alan !py-2 text-xs font-semibold"
            />
            {notifImageUrl && (
              <div className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-white p-2 w-fit max-w-full">
                <img
                  src={notifImageUrl}
                  alt="Bildirim görseli önizleme"
                  className="max-h-28 object-contain"
                />
              </div>
            )}
            <p className="w-full text-[10px] font-semibold leading-snug text-[var(--text-muted)]">
              Görsel; Android bildiriminin genişlenen içeriğinde, mobil
              uygulamanın Duyurular listesinde ve kulüp arşivinde gösterilir.
            </p>
          </div>

          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="k-koz text-[10px]">
                Bildirim Sesi (Varsayılan: Telefon Bildirim Sesi)
              </label>
              <label className="k-buton k-buton--lacivert !py-1 !px-2.5 !text-[11px]">
                {uploadingMedia ? "Yükleniyor..." : "Ses Yükle & Link Al"}
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadOrCreateLink(f, "sounds");
                  }}
                />
              </label>
            </div>

            <div className="flex gap-2">
              <select
                value={notifSound}
                onChange={(e) => setNotifSound(e.target.value)}
                className="flex-1 k-alan !py-2 text-xs font-bold"
              >
                {SOUND_OPTIONS.map((snd) => (
                  <option key={snd.value} value={snd.value}>
                    {snd.label}
                  </option>
                ))}
              </select>
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={handlePreviewSound}
                className="k-buton k-buton--lacivert !py-2 !px-4 !text-xs shrink-0"
              >
                Sesi Dinle
              </motion.button>
            </div>

            <input
              type="text"
              value={customAudioUrl}
              onChange={(e) => setCustomAudioUrl(e.target.value)}
              placeholder="İsteğe bağlı özel ses dosyası linki (yükleyince otomatik oluşur)"
              className="k-alan !py-2 text-xs font-semibold"
            />
            <p className="w-full text-[10px] font-semibold leading-snug text-[var(--text-muted)]">
              Telefonlarda seçilen ses kanalı üzerinden bildirim gönderilir;
              uygulama derlemesi tarafında ses dosyaları ve kanal ayarlarını da
              birlikte güncelleyeceğiz.
            </p>
          </div>

          <label className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={notifSaveAnnouncement}
              onChange={(e) => setNotifSaveAnnouncement(e.target.checked)}
              className="accent-[var(--brand-red)]"
            />
            Uygulama ve web sitesindeki Duyurular bölümüne de kaydet
          </label>

          <motion.button
            whileTap={{ scale: 0.98 }}
            type="submit"
            disabled={notifSending}
            className="k-buton k-buton--kirmizi !px-6 !py-3 !text-sm"
          >
            {notifSending ? "Gönderiliyor..." : "Bildirimi Gönder"}
          </motion.button>
        </form>

        <aside className="lg:col-span-5 k-artik p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="k-koz text-[10px] text-[var(--brand-red)]">
              Canlı Bildirim İkon Önizleme
            </span>
            <span className="text-[11px] font-bold text-[var(--text-muted)]">
              {activeSoundLabel}
            </span>
          </div>

          <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-4 space-y-3 shadow-xs">
            <div className="flex items-start gap-3">
              <img
                src={effectiveIconSrc}
                alt="Bildirim ikonu"
                className="w-12 h-12 rounded-xl object-cover bg-white border border-[var(--border-subtle)] shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold text-[var(--text-muted)]">
                  <span>ÇORUM İKBAL SPOR KULÜBÜ</span>
                  <span>Şimdi</span>
                </div>
                <div className="text-sm font-black text-[var(--text-primary)] mt-0.5 break-words">
                  {notifTitle.trim() || "Bildirim Başlığı Burada Görünür"}
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-1 whitespace-pre-line break-words">
                  {notifBody.trim() ||
                    "Sporculara ve velilere gidecek bildirim metni burada önizlenir."}
                </p>
                {notifImageUrl && (
                  <img
                    src={notifImageUrl}
                    alt="Bildirim görseli önizleme"
                    className="mt-2 w-full max-h-32 rounded-xl object-cover border border-[var(--border-subtle)]"
                  />
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] font-bold text-[var(--text-muted)]">
              <span>Hedef: {notifTargetGroups.join(", ")}</span>
              <span>Ses: {notifSound}</span>
            </div>
          </div>
        </aside>
      </div>

      <div className="k-artik p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="k-koz text-[10px] block">KAYIT ARŞİVİ</span>
            <h3 className="k-posta text-lg text-[var(--text-primary)]">
              Geçmiş Bildirimler, Duyurular &amp; Gelen Mesajlar (
              {historyMessages.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchHistory}
              disabled={historyLoading}
              className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-xs"
            >
              {historyLoading ? "Yenileniyor..." : "Yenile"}
            </button>
            <button
              type="button"
              onClick={handleClearAllMessages}
              disabled={clearingAll || historyMessages.length === 0}
              className="k-buton k-buton--kirmizi !py-1.5 !px-3.5 !text-xs"
            >
              {clearingAll ? "Temizleniyor..." : "Tamamını Temizle"}
            </button>
          </div>
        </div>

        {historyMessages.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)] py-4 text-center">
            Henüz kayıtlı geçmiş bildirim veya duyuru bulunmuyor.
          </p>
        ) : (
          <div className="space-y-2.5">
            <AnimatePresence initial={false}>
              {historyMessages.map((msg) => {
                const text = (msg.body || msg.message_text || "").trim();
                const isContactMsg =
                  msg.age_group === "Admin" ||
                  text.startsWith("İletişim Mesajı");
                return (
                  <motion.div
                    layout
                    key={msg.id}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={SPRING.yumusak}
                    className={`flex items-start justify-between gap-3 p-4 rounded-2xl border ${
                      isContactMsg
                        ? "border-amber-400/60 bg-[var(--status-warning-bg)]/30"
                        : "border-[var(--border-subtle)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[var(--text-muted)] mb-1">
                        <span
                          className={`k-etiket ${
                            isContactMsg
                              ? "k-etiket--tehlike"
                              : "k-etiket--lacivert"
                          }`}
                        >
                          {isContactMsg
                            ? "Gelen Mesaj"
                            : msg.age_group || "Tümü"}
                        </span>
                        <span>{msg.sender_name || "Yönetici"}</span>
                        {msg.created_at && (
                          <span>
                            {new Date(msg.created_at).toLocaleString("tr-TR")}
                          </span>
                        )}
                      </div>
                      <div className="flex items-start gap-3">
                        {msg.image_url && (
                          <img
                            src={msg.image_url}
                            alt="Bildirim görseli"
                            className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 rounded-xl object-cover border border-[var(--border-subtle)] bg-white"
                          />
                        )}
                        <p className="text-xs font-semibold text-[var(--text-primary)] whitespace-pre-line break-words flex-1">
                          {text || "(İçerik yok)"}
                        </p>
                      </div>
                      {(msg.sound_key || msg.icon_url) && (
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] font-bold text-[var(--text-muted)]">
                          {msg.sound_key && (
                            <span className="k-etiket k-etiket--lacivert">
                              Ses: {msg.sound_key}
                            </span>
                          )}
                          {msg.icon_url && (
                            <span className="inline-flex items-center gap-1">
                              <img
                                src={msg.icon_url}
                                alt=""
                                className="w-4 h-4 rounded bg-white border border-[var(--border-subtle)] object-contain"
                              />
                              özel ikon
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMessage(msg.id)}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer transition"
                    >
                      Sil
                    </button>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
}
