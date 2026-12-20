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

/**
 * K1: club_messages silmeleri artık /api/admin/record personel ucundan geçer
 * (AttendanceReport.tsx kanonik desen). Bildirim GÖNDERİMİ zaten /api/push
 * üzerinden sunucuda yazılıyor; Storage upload'ları bilinçli olarak yerinde.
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
  islem: "delete" | "sil-toplu";
  filtre: Record<string, unknown>;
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

// Bildirimin gideceği taraf: sporcu cihazları / veli cihazları / ikisi.
// "herkes" varsayılan = bu alan eklenmeden önceki davranış (tüm cihazlar).
const KITLE_OPTIONS = [
  { value: "sporcu", label: "Sporcular" },
  { value: "veli", label: "Veliler" },
  { value: "herkes", label: "Herkes" },
] as const;
type NotifKitle = (typeof KITLE_OPTIONS)[number]["value"];
const kitleEtiket = (k: NotifKitle) =>
  KITLE_OPTIONS.find((o) => o.value === k)?.label || k;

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
  const [notifKitle, setNotifKitle] = useState<NotifKitle>("herkes");
  const [notifTitle, setNotifTitle] = useState("");
  const [notifBody, setNotifBody] = useState("");
  const [notifImageUrl, setNotifImageUrl] = useState("");
  const [notifSound, setNotifSound] = useState<string>("default");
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
    // Kulaklık/tarayıcı önizlemesi: telefonundaki gerçek ses kanalının
    // simülasyonu değil, referans ton. Gerçek ses cihazda çalar.
    playTonePreview(notifSound);
  }

  async function uploadContentImage(file: File) {
    setUploadingMedia(true);
    try {
      const ext = (file.name.split(".").pop() || "bin").toLowerCase();
      const path = `notifications/content/${Date.now()}-${Math.random()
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
            setNotifImageUrl(data.publicUrl);
            onFeedback(
              "Bildirim görseli yüklendi — bildirimin büyük görsel alanında görünecek."
            );
            return;
          }
        }
      }

      onFeedback(
        "Görsel yüklenemedi: Lütfen Supabase Storage bucket izinlerini kontrol edin veya doğrudan https:// görsel bağlantısı girin."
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
    // Android durum simgesi sistem tarafından çizilir; foto ikon gönderilemez.
    // Kulüp logosu yalnız pano/uygulama içi liste gösterimi için taşınır.
    const resolvedIcon = DEFAULT_CLUB_LOGO_URL;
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
        kitle: notifKitle,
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
    // Teslimat makbuzu: "gönderildi" ile "ulaştı" farklı şeylerdir.
    const d = pushRes.delivered ?? 0;
    const u = pushRes.undelivered ?? 0;
    const p = pushRes.pendingReceipt ?? 0;
    if (d > 0) sayim.push(`${d} teslim alındı`);
    if (u > 0) sayim.push(`${u} teslim EDİLMEDİ`);
    if (p > 0) sayim.push(`${p} makbuz bekliyor`);

    await onLogActivity(
      "Bildirim Gönderimi",
      `[${kitleEtiket(notifKitle)} • ${groups.join(", ")}] ${notifTitle.trim()} • Ses: ${activeSoundValue} • ${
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
        `Seçili hedefte (${kitleEtiket(notifKitle)} • ${groups.join(
          ", "
        )}) hiç kayıtlı cihaz bulunamadı. Olası nedenler: (1) sporcular mobil uygulamada bildirim izni verip giriş yapmadı, (2) token kayıtlarının yaş grubu (age_group) seçtiğiniz grupla eşleşmiyor, (3) kitle "Veliler" seçiliyse henüz veli olarak kayıtlı cihaz yok.` +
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

    // K1: Tek id'li silme uçta `delete` + filtre.id ile yapılır (sil-toplu'ya
    // gerek yok). Optimistik kaldırma ve snapshot'a dönüş aynen korundu.
    const sil = await adminYaz({
      table: "club_messages",
      islem: "delete",
      filtre: { id },
    });
    if (!sil.ok) {
      setHistoryMessages(snapshot);
      onFeedback("Bildirim silinemedi, geri alındı: " + sil.error);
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

    // K1: "Tümünü temizle" uca taşındı. Uç kapağı 500 id/çağrı (MAKS_TOPLU_ID);
    // fetchHistory son 50 kaydı yüklediği için bugün tek parça gider, ama
    // liste büyürse diye 500'lük parçalara bölünür. İlk başarısız parçada
    // durulur ve snapshot'a dönülür (eski davranış korunur).
    let temizlikHatasi: string | null = null;
    for (let i = 0; i < ids.length; i += 500) {
      const parca = await adminYaz({
        table: "club_messages",
        islem: "sil-toplu",
        filtre: { ids: ids.slice(i, i + 500) },
      });
      if (!parca.ok) {
        temizlikHatasi = parca.error || null;
        break;
      }
    }
    setClearingAll(false);

    if (temizlikHatasi) {
      setHistoryMessages(snapshot);
      onFeedback("Geçmiş bildirimler temizlenemedi, geri alındı: " + temizlikHatasi);
      return;
    }

    await onLogActivity(
      "Bildirimleri Temizle",
      `${ids.length} geçmiş bildirim/duyuru temizlendi.`
    );
  }

  const activeSoundLabel =
    SOUND_OPTIONS.find((s) => s.value === notifSound)?.label || notifSound;
  const effectiveIconSrc = DEFAULT_CLUB_LOGO_URL;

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
                Bildirimde kulüp logosu ve seçtiğin ses kullanılır; istersen
                büyük görsel de ekleyebilirsin.
              </p>
            </div>
            <span className="k-etiket k-etiket--lacivert">
              Hedef: {kitleEtiket(notifKitle)} — {notifTargetGroups.join(", ")}
            </span>
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-2">Alıcı Tarafı:</label>
            <div className="flex flex-wrap gap-1.5">
              {KITLE_OPTIONS.map((k) => {
                const selected = notifKitle === k.value;
                return (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    key={k.value}
                    onClick={() => setNotifKitle(k.value)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                      selected
                        ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)] shadow-2xs"
                        : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {k.label}
                  </motion.button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[10px] font-semibold leading-snug text-[var(--text-muted)]">
              Veliler uygulamada kendi cihazlarını "veli" olarak kaydettiğinde
              buradan ayrır; eski kayıtlar sporcu sayılır. "Herkes" iki tarafın
              tümüne gider. Personel (antrenör/yönetici) cihazları Veliler
              dışındaki gönderimleri her zaman almaya devam eder.
            </p>
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-2">Yaş Grubu:</label>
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
                      if (f) void uploadContentImage(f);
                    }}
                  />
                </label>
              </div>
            </div>
            <input
              type="text"
              value={notifImageUrl}
              onChange={(e) => setNotifImageUrl(e.target.value)}
              placeholder="Maç afişi, duyuru görseli... (boş bırakılırsa yalnız başlık/mesaj gider)"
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
              Görsel; Android bildiriminin büyük görsel alanında, mobil
              uygulamanın Duyurular listesinde ve kulüp arşivinde gösterilir.
              Yatay (16:9) görseller en iyi sonucu verir.
            </p>
          </div>

          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-4 space-y-2.5">
            <label className="k-koz text-[10px] block">
              Bildirim Sesi (Telefondaki uygulama kanalı üzerinden çalar)
            </label>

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

            <p className="w-full text-[10px] font-semibold leading-snug text-[var(--text-muted)]">
              Sesler uygulamanın telefonuna gömülü kanallarından çalar; listedeki
              dört ses güncel uygulama sürümünün hepsinde hazırdır. Eski sürümlü
              cihazlar varsayılan telefon sesiyle çalar. (Android mimarisi
              gereği telefondan bağımsız özel ses dosyası gönderilemez.)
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
              <span>
                Hedef: {kitleEtiket(notifKitle)} — {notifTargetGroups.join(", ")}
              </span>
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
                        ? "border-[var(--status-warning-text)]/40 bg-[var(--status-warning-bg)]/30"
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
