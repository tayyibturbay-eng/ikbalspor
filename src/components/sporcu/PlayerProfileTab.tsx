"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { Player } from "@/types/club";
import { DueDisplayItem } from "./PlayerDuesTab";
import { aidatDonemEtiketi } from "@/lib/aidat";
import { OTURUM_YOK_MESAJI, sporcuIstem } from "@/lib/player-api";
import SmartImage from "@/components/ui/SmartImage";

const supabase = createClient();

function makeAvatarSvg(bg: string, accent: string, emoji: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="${accent}"/></linearGradient></defs><rect width="120" height="120" rx="60" fill="url(#g)"/><circle cx="60" cy="60" r="54" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="3"/><text x="60" y="75" font-size="54" text-anchor="middle">${emoji}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// data-URL'den gerçek SVG metnini geri çıkarır (hazır avatarların depolamaya
// yüklenebilmesi için; route photo_url'e yalnız http(s)|null kabul eder).
function avatarSvgGovdesi(dataUrl: string): string {
  const virgul = dataUrl.indexOf(",");
  if (virgul < 0) return "";
  try {
    return decodeURIComponent(dataUrl.slice(virgul + 1));
  } catch {
    return "";
  }
}

const PRESET_AVATARS = [
  { id: "futbolcu", label: "Futbolcu", url: makeAvatarSvg("#02274c", "#a60514", "⚽") },
  { id: "kaleci", label: "Kaleci", url: makeAvatarSvg("#0f766e", "#02274c", "🧤") },
  { id: "yildiz", label: "Yıldız", url: makeAvatarSvg("#b45309", "#02274c", "⭐") },
  { id: "kupa", label: "Şampiyon", url: makeAvatarSvg("#a60514", "#7f1d1d", "🏆") },
  { id: "aslan", label: "Aslan", url: makeAvatarSvg("#1e3a8a", "#3b82f6", "🦁") },
  { id: "kartal", label: "Atik", url: makeAvatarSvg("#334155", "#02274c", "⚡") },
];

interface PlayerProfileTabProps {
  player: Player;
  setPlayer: React.Dispatch<React.SetStateAction<Player | null>>;
  overdueCount: number;
  currentMonthItem?: DueDisplayItem;
}

export function PlayerProfileTab({
  player,
  setPlayer,
  overdueCount,
  currentMonthItem,
}: PlayerProfileTabProps) {
  const [eskiPin, setEskiPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [pinSaving, setPinSaving] = useState(false);
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoMsg, setPhotoMsg] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  // K2 §c-5: sporcu paneli artık kendi satırını anon view'dan (players_halka)
  // okuyor ve view bilinçli olarak PII taşımıyor → player.license_no artık
  // boş gelir. Kendi PII'miz (license_no, parent_phone) tek seferliğine,
  // imzalı sporcu oturumuyla /api/player/record "kendi-kolonlar" dalından
  // alınır (hedef id sunucuda token'dan çözülür; istemci id göndermez).
  // Okuma yoksa/başarısızsa state null kalır → licence_no "Belirtilmemiş"
  // fallback'ini göstermeye devam eder.
  const [kendiKolonlar, setKendiKolonlar] = useState<{
    license_no: string | null;
    parent_phone: string | null;
  } | null>(null);

  useEffect(() => {
    let iptal = false;
    sporcuIstem("kendi-kolonlar").then((sonuc) => {
      if (iptal || !sonuc.ok) return;
      setKendiKolonlar({
        license_no:
          typeof sonuc.license_no === "string" && sonuc.license_no
            ? sonuc.license_no
            : null,
        parent_phone:
          typeof sonuc.parent_phone === "string" && sonuc.parent_phone
            ? sonuc.parent_phone
            : null,
      });
    });
    return () => {
      iptal = true;
    };
  }, []);

  async function savePlayerPhoto(
    url: string | null,
    successText: string,
    hazirAvatar?: { id: string; svg: string }
  ) {
    setPhotoMsg(null);
    const prevPhoto = player.photo_url;
    setPlayer({ ...player, photo_url: url });
    window.dispatchEvent(new Event("ikbal-auth-changed"));
    setPhotoMsg({ ok: true, text: successText });

    // K1: players.photo_url artık tarayıcıdan publishable anahtarla
    // güncellenmiyor; DB yazması /api/player/record "profil" işlemiyle,
    // imzalı sporcu oturumuyla yapılıyor (hedef daima token sahibi).
    // Depolama (jersey-photos) K1 kapsamı dışı — yükleme aynı kalıyor.
    let kaliciUrl = url;

    if (hazirAvatar && hazirAvatar.svg) {
      // Sunucu whitelist'i photo_url'e yalnız http(s) | null kabul eder; hazır
      // avatarların data-URL'i listeye girmez. Görseli depolamaya yükleyip
      // kalıcı https adresi gönderiyoruz — görünüm eskisiyle birebir aynı.
      const dosyaYolu = `player-avatars/${player.id}-avatar-${hazirAvatar.id}.svg`;
      const { error: yuklemeHata } = await supabase.storage
        .from("jersey-photos")
        .upload(dosyaYolu, new Blob([hazirAvatar.svg], { type: "image/svg+xml" }), {
          contentType: "image/svg+xml",
          upsert: true,
        });
      if (yuklemeHata) {
        setPlayer({ ...player, photo_url: prevPhoto });
        window.dispatchEvent(new Event("ikbal-auth-changed"));
        setPhotoMsg({ ok: false, text: "Yükleme hatası: " + yuklemeHata.message });
        return;
      }
      const { data: pub } = supabase.storage
        .from("jersey-photos")
        .getPublicUrl(dosyaYolu);
      kaliciUrl = pub.publicUrl;
    }

    const sonuc = await sporcuIstem("profil", { photo_url: kaliciUrl });

    if (!sonuc.ok) {
      setPlayer({ ...player, photo_url: prevPhoto });
      window.dispatchEvent(new Event("ikbal-auth-changed"));
      setPhotoMsg({
        ok: false,
        text:
          sonuc.durum === 401
            ? OTURUM_YOK_MESAJI
            : "Fotoğraf kaydedilemedi, geri alındı: " +
              (sonuc.error || "bilinmeyen hata"),
      });
      return;
    }

    if (kaliciUrl !== url) {
      // Yüklenen hazır avatarın kalıcı (https) adresini arayüzde de göster.
      setPlayer({ ...player, photo_url: kaliciUrl });
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setPhotoMsg({
        ok: false,
        text: "Fotoğraf boyutu en fazla 4 MB olabilir.",
      });
      return;
    }

    setPhotoUploading(true);
    setPhotoMsg(null);
    const ext = file.name.split(".").pop() || "jpg";
    const filePath = `player-avatars/${player.id}-${Date.now()}.${ext}`;

    const { error: uploadErr } = await supabase.storage
      .from("jersey-photos")
      .upload(filePath, file, { upsert: true });

    if (uploadErr) {
      setPhotoMsg({ ok: false, text: "Yükleme hatası: " + uploadErr.message });
      setPhotoUploading(false);
      return;
    }

    const { data: pub } = supabase.storage
      .from("jersey-photos")
      .getPublicUrl(filePath);
    await savePlayerPhoto(pub.publicUrl, "Profil fotoğrafınız güncellendi.");
    setPhotoUploading(false);
  }

  async function handlePinChange(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newPin.trim();
    const cleanOld = eskiPin.trim();
    if (!cleanOld) {
      setPinMsg({
        ok: false,
        text: "Güvenlik için önce mevcut PIN'inizi girin.",
      });
      return;
    }
    if (!/^\d{4,8}$/.test(cleaned)) {
      setPinMsg({
        ok: false,
        text: "Yeni PIN 4-8 haneli rakamlardan oluşmalıdır.",
      });
      return;
    }

    setPinSaving(true);
    try {
      // PIN değişimi YALNIZCA sunucu tarafında: update_player_pin_rpc eski PIN'i
      // bcrypt hash üzerinden doğrular. Tarayıcının players.player_pin kolonuna
      // doğrudan yazdığı eski yedek akış kaldırıldı (kolon yazma yetkisi de kapalı).
      const { data, error } = await supabase.rpc("update_player_pin_rpc", {
        p_player_id: player.id,
        p_old_pin: cleanOld,
        p_new_pin: cleaned,
      });

      if (error) {
        const kod = (error as { code?: string } | null)?.code || "";
        setPinMsg({
          ok: false,
          text:
            kod === "PGRST202"
              ? "PIN değiştirme servisi yapılandırılmamış. Kulüp yönetiminin Supabase SQL panelinde supabase/migrations/20261201120000_guvenlik_faz1.sql dosyasını çalıştırması gerekiyor."
              : "PIN güncellenemedi. Lütfen tekrar deneyin.",
        });
        return;
      }

      const sonuc = (data ?? {}) as { ok?: boolean; error?: string };
      if (!sonuc.ok) {
        setPinMsg({ ok: false, text: sonuc.error || "Mevcut PIN doğrulanamadı." });
        return;
      }

      setPlayer({ ...player, player_pin: "***", pin_changed: true });
      setEskiPin("");
      setNewPin("");
      setPinMsg({ ok: true, text: "PIN kodunuz başarıyla güncellendi." });
    } catch {
      setPinMsg({
        ok: false,
        text: "Sunucuya bağlanılamadı, PIN güncellenemedi.",
      });
    } finally {
      setPinSaving(false);
    }
  }

  return (
    <div className="k-artik p-6 space-y-6 text-[var(--text-primary)] tabular-nums">
      <div className="space-y-0.5">
        <span className="k-koz text-[10px] block">HESAP &amp; GÜVENLİK</span>
        <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
          Bilgilerim, Profil Fotoğrafı &amp; PIN
        </h2>
      </div>

      <div className="p-5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-20 h-20 rounded-2xl bg-[var(--brand-navy)] text-white overflow-hidden flex items-center justify-center border-2 border-[var(--border-subtle)] shadow-md shrink-0">
              {player.photo_url ? (
                <SmartImage
                  src={player.photo_url}
                  alt={player.full_name}
                  width={80}
                  height={80}
                  sizes="80px"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-3xl font-black">
                  {player.full_name.charAt(0).toUpperCase()}
                </span>
              )}
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-[var(--text-primary)]">
                Profil Fotoğrafı veya Avatar
              </h3>
              <p className="text-xs font-medium text-[var(--text-secondary)] mt-0.5">
                Kendi fotoğrafınızı yükleyebilir veya aşağıdaki hazır
                avatarlardan birini seçebilirsiniz.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="k-buton k-buton--lacivert !py-2.5 !px-4 !text-xs">
              {photoUploading ? "Yükleniyor..." : "Fotoğraf Yükle"}
              <input
                type="file"
                accept="image/*"
                onChange={handlePhotoUpload}
                disabled={photoUploading}
                className="hidden"
              />
            </label>
            {player.photo_url && (
              <button
                type="button"
                onClick={() =>
                  savePlayerPhoto(null, "Profil fotoğrafı kaldırıldı.")
                }
                className="k-buton k-buton--hayalet !py-2.5 !px-3.5 !text-xs"
              >
                Kaldır
              </button>
            )}
          </div>
        </div>

        <div>
          <p className="k-koz text-[10px] mb-2">
            Hazır Avatarlar (Tek tıkla seçin):
          </p>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
            {PRESET_AVATARS.map((av) => {
              const selected = player.photo_url === av.url;
              return (
                <motion.button
                  whileTap={{ scale: 0.95 }}
                  key={av.id}
                  type="button"
                  onClick={() =>
                    savePlayerPhoto(av.url, `${av.label} avatarı seçildi.`, {
                      id: av.id,
                      svg: avatarSvgGovdesi(av.url),
                    })
                  }
                  className={`flex flex-col items-center gap-1.5 p-2.5 rounded-2xl border transition cursor-pointer ${
                    selected
                      ? "bg-[var(--bg-surface)] border-[var(--brand-red)] ring-2 ring-[var(--brand-red)]/30 shadow-xs"
                      : "bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--brand-navy)]"
                  }`}
                >
                  <SmartImage
                    src={av.url}
                    alt={av.label}
                    width={48}
                    height={48}
                    sizes="48px"
                    className="w-12 h-12 rounded-full"
                  />
                  <span className="text-[11px] font-extrabold text-[var(--text-primary)]">
                    {av.label}
                  </span>
                </motion.button>
              );
            })}
          </div>
        </div>

        {photoMsg && (
          <div
            className={`text-xs font-extrabold ${
              photoMsg.ok
                ? "text-[var(--status-success-text)]"
                : "text-[var(--status-danger-text)]"
            }`}
          >
            {photoMsg.text}
          </div>
        )}
      </div>

      <div className="grid sm:grid-cols-3 gap-3 text-sm">
        <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
          <span className="k-koz text-[10px] block mb-1">Ad Soyad</span>
          <span className="font-extrabold text-[var(--text-primary)]">
            {player.full_name}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
          <span className="k-koz text-[10px] block mb-1">Lisans No</span>
          <span className="font-extrabold text-[var(--text-primary)]">
            {/* K2 §c-5: önce sunucudan gelen kendi değerimiz; prop eski/
                doldurulmamışsa "Belirtilmemiş" fallback'i korunur. */}
            {kendiKolonlar?.license_no || player.license_no || "Belirtilmemiş"}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
          <span className="k-koz text-[10px] block mb-1">Aidat Özeti</span>
          {overdueCount > 0 ? (
            <span className="font-extrabold text-[var(--status-danger-text)]">
              Gecikti ({overdueCount} ay)
            </span>
          ) : currentMonthItem?.state === "paid" ? (
            <span className="font-extrabold text-[var(--status-success-text)]">
              {aidatDonemEtiketi(currentMonthItem.monthLabel)}: Ödendi
            </span>
          ) : (
            <span className="font-extrabold text-[var(--status-warning-text)]">
              {currentMonthItem?.monthLabel
                ? aidatDonemEtiketi(currentMonthItem.monthLabel)
                : "Güncel Dönem"}
              : Ödenmedi
            </span>
          )}
        </div>
      </div>

      <form onSubmit={handlePinChange} className="space-y-3 max-w-sm">
        <label className="k-koz text-[10px] block">
          PIN Değiştir (güvenlik için mevcut PIN gerekir)
        </label>
        <input
          type="password"
          inputMode="numeric"
          value={eskiPin}
          onChange={(e) => setEskiPin(e.target.value)}
          placeholder="Mevcut PIN..."
          className="k-alan"
          autoComplete="current-password"
        />
        <div className="flex gap-2">
          <input
            type="password"
            inputMode="numeric"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            placeholder="Yeni PIN..."
            className="k-alan flex-1"
            autoComplete="new-password"
          />
          <motion.button
            whileTap={{ scale: 0.96 }}
            type="submit"
            disabled={pinSaving}
            className="k-buton k-buton--lacivert !px-5 disabled:opacity-60"
          >
            {pinSaving ? "Doğrulanıyor..." : "Güncelle"}
          </motion.button>
        </div>
        {pinMsg && (
          <div
            className={`text-xs font-extrabold ${
              pinMsg.ok
                ? "text-[var(--status-success-text)]"
                : "text-[var(--status-danger-text)]"
            }`}
          >
            {pinMsg.text}
          </div>
        )}
      </form>

      <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-bold">
        <span className="k-koz text-[10px]">YASAL HAKLARINIZ</span>
        <Link
          href="/hesap-silme"
          className="text-[var(--brand-red)] hover:underline"
        >
          Hesap &amp; Veri Silme Talebi →
        </Link>
        <Link
          href="/gizlilik-politikasi"
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          Gizlilik Politikası
        </Link>
        <Link
          href="/iletisim"
          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          İletişim
        </Link>
      </div>
    </div>
  );
}