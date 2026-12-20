"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Player, PrayerAttendance, PrayerSession } from "@/types/club";
import { QRCodeSVG } from "qrcode.react";
import { OTURUM_YOK_MESAJI, sporcuIstem } from "@/lib/player-api";

type RepPlayer = Player & {
  representative_group?: string | null;
  secondary_age_group?: string | null;
};

interface PlayerQrTabProps {
  player: RepPlayer;
  allSessions: PrayerSession[];
  attendances: PrayerAttendance[];
  setAttendances: React.Dispatch<React.SetStateAction<PrayerAttendance[]>>;
  teamPlayers: Player[];
  playerAttendedCount: number;
}

export function PlayerQrTab({
  player,
  allSessions,
  attendances,
  setAttendances,
  teamPlayers,
  playerAttendedCount,
}: PlayerQrTabProps) {
  const [scanning, setScanning] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [qrStatus, setQrStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const scannerRef = useRef<{
    stop: () => Promise<void>;
    clear: () => void;
  } | null>(null);
  const mountedRef = useRef(true);

  async function stopScanner() {
    if (scannerRef.current) {
      const currentScanner = scannerRef.current;
      scannerRef.current = null;
      try {
        await currentScanner.stop();
        currentScanner.clear();
      } catch {
        // yoksay
      }
    }
    if (mountedRef.current) {
      setScanning(false);
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void stopScanner();
    };
  }, []);

  const activeSessions = useMemo(
    () => allSessions.filter((s) => s.is_active),
    [allSessions]
  );

  const representativePlayers = useMemo(() => {
    const repScope = player.representative_group || player.age_group;
    if (!repScope || repScope === "Tümü") {
      return teamPlayers;
    }
    return teamPlayers.filter((tp) => {
      const ext = tp as RepPlayer;
      return tp.age_group === repScope || ext.secondary_age_group === repScope;
    });
  }, [teamPlayers, player]);

  async function startScanner() {
    setQrStatus(null);
    setScanning(true);
    setTimeout(async () => {
      if (!mountedRef.current) return;
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (!mountedRef.current) return;
        const qr = new Html5Qrcode("qr-reader");
        scannerRef.current = qr;
        await qr.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          async (decodedText) => {
            await stopScanner();
            await submitQrCheckIn(decodedText);
          },
          () => {}
        );
      } catch {
        if (mountedRef.current) {
          setScanning(false);
          setQrStatus({
            ok: false,
            text: "Kamera açılamadı. Tarayıcı kamera iznini onaylayın veya aşağıdaki alana QR kod metnini yazın.",
          });
        }
      }
    }, 100);
  }

  async function submitQrCheckIn(rawToken: string) {
    const token = rawToken.trim();
    if (!token) {
      setQrStatus({ ok: false, text: "Geçersiz QR kod." });
      return;
    }

    // K2 §c-5: token→aktif oturum bakımı artık sunucuda (/api/player/record
    // islem="aktif-oturum") — prayer_sessions anon SELECT'i FAZ 2'de kapanıyor.
    // Eski hâl: `.eq("qr_token").eq("is_active", true)` anon okuması; sorgu
    // sıklığı (her tarama/manuel onayda BİR istek) ve QR payload'ının
    // anlamı (qr_token yalnız okunur) BİREBİR korunur — mobil check-in
    // aynı token'ı tüketir.
    const arama = await sporcuIstem("aktif-oturum", { qrToken: token });
    const sess =
      arama.ok && arama.session && typeof arama.session === "object"
        ? (arama.session as unknown as PrayerSession)
        : null;

    if (!sess) {
      setQrStatus({
        ok: false,
        text:
          arama.durum === 401
            ? OTURUM_YOK_MESAJI
            : arama.error || "Bu QR oturumu aktif değil veya bulunamadı.",
      });
      return;
    }

    const already = attendances.some(
      (a) => a.session_id === sess.id && a.player_id === player.id
    );
    if (already) {
      setQrStatus({
        ok: true,
        text: `"${sess.title}" için yoklamanız zaten kayıtlı.`,
      });
      return;
    }

    const snapshot = attendances;
    const tempId = `temp-att-${Date.now()}`;
    const optimisticAtt = {
      id: tempId,
      session_id: sess.id,
      player_id: player.id,
      checked_in_at: new Date().toISOString(),
    } as PrayerAttendance;

    setAttendances((prev) => [...prev, optimisticAtt]);
    setManualToken("");
    setQrStatus({
      ok: true,
      text: `Harika! "${sess.title}" yoklamanız başarıyla alındı.`,
    });

    // FAZ 2: kimlik gövdeden değil sunucunun verdiği imzalı oturumdan alınır.
    // Eskiden buraya player_id yazılıyordu; yayındaki anahtarla herhangi biri
    // başka bir sporcunun adına yoklama yazabiliyordu.
    const sonuc = await sporcuIstem("yoklama", { sessionId: sess.id });

    if (!sonuc.ok) {
      setAttendances(snapshot);
      setQrStatus({
        ok: false,
        text:
          sonuc.durum === 401
            ? OTURUM_YOK_MESAJI
            : "Yoklama kaydedilemedi, geri alındı: " +
              (sonuc.error || "bilinmeyen hata"),
      });
      return;
    }

    const inserted = sonuc.attendance as PrayerAttendance | undefined;
    if (inserted) {
      setAttendances((prev) =>
        prev.map((a) => (a.id === tempId ? (inserted as PrayerAttendance) : a))
      );
    }
  }

  async function markTeammatePresent(sessionId: string, targetPlayerId: string) {
    const exists = attendances.some(
      (a) => a.session_id === sessionId && a.player_id === targetPlayerId
    );
    if (exists) return;

    const snapshot = attendances;
    const tempId = `temp-rep-${Date.now()}-${targetPlayerId}`;
    const optimisticAtt = {
      id: tempId,
      session_id: sessionId,
      player_id: targetPlayerId,
      checked_in_at: new Date().toISOString(),
    } as PrayerAttendance;

    setAttendances((prev) => [...prev, optimisticAtt]);

    // Takım arkadaşı işaretleme bugünkü ürün davranışıdır (sporcu panelinde
    // "arkadaşımı işaretle"). Korundu; ancak uç artık yalnızca AKTİF bir yoklama
    // oturumuna yazıma izin veriyor ve işlem imzalı sporcu oturumuyla yapılıyor.
    // Ürün kararı: bunun yalnızca antrenör yetkisi olması istenirse
    // /api/player/record içindeki "takim-yoklama" personeliDogrula'ya bağlanır.
    const sonuc = await sporcuIstem("takim-yoklama", {
      sessionId,
      playerId: targetPlayerId,
    });

    if (!sonuc.ok) {
      setAttendances(snapshot);
      setQrStatus({
        ok: false,
        text:
          sonuc.durum === 401
            ? OTURUM_YOK_MESAJI
            : "Oyuncu yoklaması kaydedilemedi: " + (sonuc.error || "bilinmeyen hata"),
      });
      return;
    }

    const inserted = sonuc.attendance as PrayerAttendance | undefined;
    if (inserted) {
      setAttendances((prev) =>
        prev.map((a) => (a.id === tempId ? (inserted as PrayerAttendance) : a))
      );
    }
  }

  return (
    <div className="space-y-6 tabular-nums">
      <div className="k-artik p-6 space-y-4">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">ANTRENMAN &amp; KATILIM</span>
          <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
            Tarayıcıdan QR Yoklama Okut
          </h2>
        </div>
        <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
          Kamerayı açıp hocanızın veya temsilcinin gösterdiği QR kodu okutun.
        </p>

        {!scanning ? (
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={startScanner}
            className="k-buton k-buton--lacivert w-full sm:w-auto !px-6 !py-3.5 !text-sm"
          >
            Kamerayı Aç ve QR Okut
          </motion.button>
        ) : (
          <div className="space-y-3">
            <div
              id="qr-reader"
              className="w-full max-w-sm mx-auto overflow-hidden rounded-2xl border border-[var(--border-strong)]"
            />
            <button
              type="button"
              onClick={stopScanner}
              className="k-buton k-buton--hayalet"
            >
              Kamerayı Kapat
            </button>
          </div>
        )}

        <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2">
          <label className="k-koz text-[10px] block">
            Kamera açılmazsa QR kod metnini buraya yazabilirsiniz:
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder="QR kod metni..."
              className="k-alan flex-1"
            />
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              onClick={() => submitQrCheckIn(manualToken)}
              className="k-buton k-buton--kirmizi !px-5"
            >
              Onayla
            </motion.button>
          </div>
        </div>

        {qrStatus && (
          <div
            className={`p-3.5 rounded-2xl text-xs sm:text-sm font-extrabold ${
              qrStatus.ok
                ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
                : "bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]"
            }`}
          >
            {qrStatus.text}
          </div>
        )}
      </div>

      <div className="k-artik p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <span className="k-koz text-[10px] block">KATILIM GEÇMİŞİM</span>
            <h3 className="k-posta text-lg text-[var(--text-primary)]">
              Geçmiş Etkinlik Katılım Durumum
            </h3>
          </div>
          <span className="k-etiket k-etiket--lacivert">
            Katılım: {playerAttendedCount} / {allSessions.length} Etkinlik
          </span>
        </div>

        {allSessions.length === 0 ? (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-6 text-center space-y-1">
            <p className="text-sm font-extrabold text-[var(--text-primary)]">
              Henüz kayıtlı etkinlik bulunmuyor.
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              Katılım alınan oturumlar burada listelenecek.
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {allSessions.map((sess) => {
              const attended = attendances.some(
                (a) => a.session_id === sess.id && a.player_id === player.id
              );
              return (
                <div
                  key={sess.id}
                  className={`flex items-center justify-between p-3.5 rounded-2xl border ${
                    attended
                      ? "bg-[var(--status-success-bg)]/50 border-[var(--status-success-text)]/25"
                      : "bg-[var(--status-danger-bg)]/45 border-[var(--status-danger-text)]/25"
                  }`}
                >
                  <div>
                    <div className="font-extrabold text-sm text-[var(--text-primary)]">
                      {sess.title}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      Tarih: {sess.session_date}{" "}
                      {sess.is_active ? "• (Aktif)" : ""}
                    </div>
                  </div>
                  <span
                    className={`k-etiket ${
                      attended ? "k-etiket--basari" : "k-etiket--tehlike"
                    }`}
                  >
                    {attended ? "✓ Katıldı" : "Katılmadı"}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {player.is_representative && (
        <div className="k-artik p-6 space-y-4">
          <div className="space-y-0.5">
            <span className="k-koz text-[10px] text-[var(--brand-red)] block">
              SAHA GÖREVLİSİ YETKİSİ
            </span>
            <h3 className="k-posta text-lg text-[var(--brand-red)]">
              Temsilci Yoklama Paneli (
              {player.representative_group || "Tüm Takım"})
            </h3>
          </div>
          {activeSessions.length === 0 ? (
            <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-6 text-center">
              <p className="text-sm font-bold text-[var(--text-secondary)]">
                Şu anda aktif bir QR oturumu bulunmuyor.
              </p>
            </div>
          ) : (
            activeSessions.map((sess) => {
              const sessAtt = attendances.filter(
                (a) => a.session_id === sess.id
              );
              return (
                <div
                  key={sess.id}
                  className="p-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <div className="font-extrabold text-[var(--text-primary)]">
                        {sess.title}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        Tarih: {sess.session_date} • Gelen: {sessAtt.length} kişi
                      </div>
                    </div>
                    <div className="bg-white p-3 rounded-2xl border border-slate-200 self-start shadow-2xs">
                      <QRCodeSVG value={sess.qr_token} size={140} />
                    </div>
                  </div>

                  <div>
                    <div className="k-koz text-[10px] mb-2">
                      Manuel Geldi İşaretle (
                      {player.representative_group || "Tüm Takım"}):
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                      {representativePlayers.map((tp) => {
                        const ok = sessAtt.some((a) => a.player_id === tp.id);
                        return (
                          <div
                            key={tp.id}
                            className="flex items-center justify-between bg-[var(--bg-surface)] px-3 py-2 rounded-xl border border-[var(--border-subtle)] text-xs"
                          >
                            <span className="font-bold text-[var(--text-primary)]">
                              {tp.full_name} ({tp.age_group})
                            </span>
                            {ok ? (
                              <span className="k-etiket k-etiket--basari">
                                ✓ Geldi
                              </span>
                            ) : (
                              <motion.button
                                whileTap={{ scale: 0.95 }}
                                type="button"
                                onClick={() =>
                                  markTeammatePresent(sess.id, tp.id)
                                }
                                className="k-buton k-buton--lacivert !py-1 !px-2.5 !text-xs"
                              >
                                Geldi İşaretle
                              </motion.button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}