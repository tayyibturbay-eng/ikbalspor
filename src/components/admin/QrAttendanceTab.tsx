"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import {
  Player,
  PrayerAttendance,
  PrayerSession,
  UserRole,
} from "@/types/club";
import { AttendanceReport } from "@/components/admin/AttendanceReport";
import { PlayerSearchInput } from "@/components/admin/PlayerPicker";
import { QRCodeSVG } from "qrcode.react";
import { useOnay } from "@/components/ui/OnayDialog";

const supabase = createClient();

/**
 * K1: Tarayıcının anon anahtarla doğrudan yazması kaldırıldı — tüm yazmalar
 * /api/admin/record personel ucundan geçer (AttendanceReport.tsx kanonik
 * desen). E-posta ile giriş yapan yöneticinin Supabase token'ı Bearer eklenir;
 * antrenörün HttpOnly `ikbal_staff` çerezini tarayıcı otomatik gönderir.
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
  islem: "insert" | "delete" | "sil-toplu" | "kapat-aktif";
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

/**
 * K2 OKUMA GÖÇÜ (§c-2): anon anahtar prayer_sessions/prayer_attendance
 * SELECT'ini kaybettiğinde bu sekme YALNIZ bu uçtan beslenir — adminYaz'ın
 * GET kardeşi. GET /api/admin/prayer-sessions oturumları created_at desc
 * döner; "sessions[0] = en yeni oturum" varsayımı (latestSession mantığı)
 * korunur. Filtreler: ?session_id= katılımları yalnız o oturuma indirger
 * (eski .eq("session_id", ...) kalıbının uç karşılığı), ?gun=YYYY-AA-GG
 * yalnız o tarihin oturumlarını getirir. Yanıt: { ok, veriler, katilimlar,
 * toplamOturum, toplamKatilim }.
 */
async function yoklamaOku(filtre?: {
  session_id?: string;
  gun?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  veriler: PrayerSession[];
  katilimlar: PrayerAttendance[];
}> {
  try {
    const q = new URLSearchParams();
    if (filtre?.session_id) q.set("session_id", filtre.session_id);
    if (filtre?.gun) q.set("gun", filtre.gun);
    const soru = q.toString();
    const res = await fetch(`/api/admin/prayer-sessions${soru ? `?${soru}` : ""}`, {
      headers: await personelBasliklari(),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      veriler?: PrayerSession[];
      katilimlar?: PrayerAttendance[];
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `Yoklama verisi okunamadı (HTTP ${res.status}).`,
        veriler: [],
        katilimlar: [],
      };
    }
    return {
      ok: true,
      veriler: data.veriler ?? [],
      katilimlar: data.katilimlar ?? [],
    };
  } catch {
    return {
      ok: false,
      error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.",
      veriler: [],
      katilimlar: [],
    };
  }
}

interface QrAttendanceTabProps {
  role: UserRole;
  players: Player[];
  sessions: PrayerSession[];
  attendance: PrayerAttendance[];
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
  onRefreshQr: () => Promise<void>;
}

export function QrAttendanceTab({
  role,
  players,
  sessions,
  attendance,
  onFeedback,
  onLogActivity,
  onRefreshQr,
}: QrAttendanceTabProps) {
  const { onay } = useOnay();
  const [newSessionTitle, setNewSessionTitle] = useState("Kulüp Yoklaması");
  const [newSessionDate, setNewSessionDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [qrSearch, setQrSearch] = useState("");
  const [localAttendanceDelta, setLocalAttendanceDelta] = useState<{
    added: PrayerAttendance[];
    removedKeys: string[];
  }>({ added: [], removedKeys: [] });
  const [closedSessionIds, setClosedSessionIds] = useState<string[]>([]);
  const [closingSession, setClosingSession] = useState(false);

  // Canlı güncelleme artık admin kabuğunun TEK realtime aboneliğinden gelir:
  // (panel)/admin sayfası prayer_sessions/prayer_attendance satırlarını tek
  // tek merge edip sessions/attendance prop'larına yansıtıyor. Buradaki ikinci
  // kanal her olayda refreshQr'la iki tam sorgu attırıyordu → kaldırıldı.

  const effectiveAttendance = useMemo(() => {
    const removed = new Set(localAttendanceDelta.removedKeys);
    const base = attendance.filter(
      (a) => !removed.has(`${a.session_id}:${a.player_id}`)
    );
    const merged = [...base];
    for (const item of localAttendanceDelta.added) {
      const exists = merged.some(
        (x) => x.session_id === item.session_id && x.player_id === item.player_id
      );
      if (!exists && !removed.has(`${item.session_id}:${item.player_id}`)) {
        merged.push(item);
      }
    }
    return merged;
  }, [attendance, localAttendanceDelta]);

  const effectiveSessions = useMemo(
    () =>
      sessions.map((s) =>
        closedSessionIds.includes(s.id) ? { ...s, is_active: false } : s
      ),
    [sessions, closedSessionIds]
  );

  const activeSession = useMemo(
    () => effectiveSessions.find((s) => s.is_active) || null,
    [effectiveSessions]
  );

  // 3 sn'lik setInterval ile tam tazeleme kaldırıldı: oturum açıkken gelen
  // her katılım, admin'in realtime aboneliğiyle tek satır olarak prop'lara
  // düşüyor; liste zaten canlı. onRefreshQr yalnız kullanıcı eylemlerinde
  // (oluştur/kapat/işaretle) çağrılıyor.

  const latestSession = activeSession || effectiveSessions[0] || null;

  const checkedInIds = useMemo(
    () =>
      new Set(
        effectiveAttendance
          .filter((a) => latestSession && a.session_id === latestSession.id)
          .map((a) => a.player_id)
      ),
    [effectiveAttendance, latestSession]
  );

  async function createQrSession(e: React.FormEvent) {
    e.preventDefault();

    if (role !== "admin") {
      const lastTs = Number(
        localStorage.getItem("ikbal_last_qr_created_at") || "0"
      );
      const diffMs = Date.now() - lastTs;
      const oneHourMs = 60 * 60 * 1000;
      if (lastTs > 0 && diffMs < oneHourMs) {
        const kalanDakika = Math.ceil((oneHourMs - diffMs) / 60000);
        onFeedback(
          `Güvenlik nedeniyle yeni QR kod oluşturmak için ${kalanDakika} dakika beklemelisiniz.`
        );
        return;
      }
    }

    if (
      !(await onay(
        "Yeni bir QR yoklama oturumu oluşturmak istediğinize emin misiniz? Mevcut aktif QR kodu kapatılacaktır.",
        {
          baslik: "Yeni Yoklama Oturumu",
          olumluMetin: "Evet, Oluştur",
          tehlikeli: false,
        }
      ))
    )
      return;

    const token = `IKB-QR-${Date.now().toString(36).toUpperCase()}`;
    const chosenDate = newSessionDate || new Date().toISOString().slice(0, 10);

    // K1: "tüm aktif oturumları kapat" adımı sunucunun `kapat-aktif` dalına
    // taşındı; hedefi sunucu seçer ve eski
    // .update({is_active:false}).eq("is_active",true) ile birebir aynıdır.
    // Sıra korunur: önce eski kapatılır, sonra yenisi açılır (race'te en son
    // açılan kazanır — eskisi gibi).
    const deact = await adminYaz({ table: "prayer_sessions", islem: "kapat-aktif" });
    if (!deact.ok) {
      onFeedback("Eski QR oturumu kapatılamadı: " + deact.error);
      return;
    }

    // K1: Aynı kolonlar (title/qr_token/session_date/is_active) uca yazılır.
    // Uç satır döndürmez; eski kod da dönen satırı kullanmıyordu — oturum
    // satırı realtime + onRefreshQr ile zaten ekrana düşüyor.
    const ins = await adminYaz({
      table: "prayer_sessions",
      islem: "insert",
      veri: {
        title: newSessionTitle.trim() || "Kulüp Yoklaması",
        qr_token: token,
        session_date: chosenDate,
        is_active: true,
      },
    });

    if (!ins.ok) {
      onFeedback("QR oluşturma hatası: " + ins.error);
      return;
    }

    if (role !== "admin") {
      localStorage.setItem("ikbal_last_qr_created_at", String(Date.now()));
    }

    setClosedSessionIds([]);
    await onLogActivity(
      "QR Yoklama Başlatma",
      `${newSessionTitle} (${chosenDate})`
    );
    onFeedback("Yeni QR yoklama oturumu oluşturuldu.");
    await onRefreshQr();
  }

  async function closeActiveSession() {
    if (!activeSession) return;
    if (
      !(await onay("Etkinliği sonlandırmak istediğinize emin misiniz?", {
        baslik: "Yoklamayı Sonlandır",
        olumluMetin: "Evet, Sonlandır",
      }))
    )
      return;

    setClosingSession(true);
    // K1: Kapatma sunucunun `kapat-aktif` dalına taşındı. Eski kod yalnız
    // görünen oturumu .eq("id", ...) ile kapatıyordu; panel + mobil akışının
    // değişmezliği "en fazla bir aktif oturum"dur (yeni QR açılırken tüm
    // aktifler kapatılır), bu yüzden aktif olanı kapatmak görünen oturumu
    // kapatmakla aynıdır — üstelik eşzamanlı iki "yeni QR" yarışında kalan
    // ikinci aktif satır da burada temizlenir.
    const kapatma = await adminYaz({
      table: "prayer_sessions",
      islem: "kapat-aktif",
    });
    setClosingSession(false);

    if (!kapatma.ok) {
      onFeedback("Yoklama kapatılamadı: " + kapatma.error);
      return;
    }

    setClosedSessionIds((prev) =>
      prev.includes(activeSession.id) ? prev : [...prev, activeSession.id]
    );
    await onLogActivity(
      "QR Yoklama Kapatma",
      `${activeSession.title} (${activeSession.session_date}) sonlandırıldı.`
    );
    onFeedback("Yoklama oturumu sonlandırıldı.");
    await onRefreshQr();
  }

  async function toggleManualAttendance(
    sessionId: string,
    player: Player,
    isPresent: boolean
  ) {
    const key = `${sessionId}:${player.id}`;
    if (isPresent) {
      setLocalAttendanceDelta((prev) => ({
        added: prev.added.filter(
          (a) => !(a.session_id === sessionId && a.player_id === player.id)
        ),
        removedKeys: prev.removedKeys.includes(key)
          ? prev.removedKeys
          : [...prev.removedKeys, key],
      }));
      // K1: Uç yalnız id listesiyle siliyor — satır id'leri toplandıktan sonra
      // `sil-toplu`'ya verilir. Satır yoksa eski delete de no-op'tu; boş liste
      // gönderilmez. Yazma başarısızsa iyimser satır geri alınır.
      // K2: id'leri toplayan anon okuma artık yok — yoklamaOku({session_id})
      // eski .eq("session_id", ...) kalıbının uç karşılığıdır (? katılımlar
      // yalnız bu oturumla sınırlı); player_id filtresi istemcide kalır.
      // Uç hata verirse hiçbir id bilinemez → silme denenmez, iyimser satır
      // geri alınır (eski anon okuma da başarısız olsaydı aynı sonuca düşerdi).
      const okuma = await yoklamaOku({ session_id: sessionId });
      if (!okuma.ok) {
        setLocalAttendanceDelta((prev) => ({
          added: prev.added,
          removedKeys: prev.removedKeys.filter((k) => k !== key),
        }));
        onFeedback("Yoklama kaydı silinemedi: " + okuma.error);
        return;
      }
      const silinecekIds = okuma.katilimlar
        .filter((a) => a.player_id === player.id)
        .map((a) => a.id);
      if (silinecekIds.length > 0) {
        const sil = await adminYaz({
          table: "prayer_attendance",
          islem: "sil-toplu",
          filtre: { ids: silinecekIds },
        });
        if (!sil.ok) {
          setLocalAttendanceDelta((prev) => ({
            added: prev.added,
            removedKeys: prev.removedKeys.filter((k) => k !== key),
          }));
          onFeedback("Yoklama kaydı silinemedi: " + sil.error);
          return;
        }
      }
      await onLogActivity(
        "Yoklama İptal",
        `${player.full_name} yoklamadan çıkarıldı.`
      );
    } else {
      const nowIso = new Date().toISOString();
      const tempId = `temp-${sessionId}-${player.id}`;
      setLocalAttendanceDelta((prev) => ({
        added: [
          ...prev.added,
          {
            id: tempId,
            session_id: sessionId,
            player_id: player.id,
            checked_in_at: nowIso,
          },
        ],
        removedKeys: prev.removedKeys.filter((k) => k !== key),
      }));
      // K1: Insert uca taşındı; uç satır döndürmez ama listeye eklenen satır
      // zaten iyimser temp satırla çiziliyor, gerçek satır realtime ile gelir.
      const ekle = await adminYaz({
        table: "prayer_attendance",
        islem: "insert",
        veri: { session_id: sessionId, player_id: player.id },
      });
      if (!ekle.ok) {
        // Yazma reddedildiyse iyimser satır listede kalmamalı.
        setLocalAttendanceDelta((prev) => ({
          added: prev.added.filter((a) => a.id !== tempId),
          removedKeys: prev.removedKeys,
        }));
        onFeedback("Yoklama kaydedilemedi: " + ekle.error);
        return;
      }
      await onLogActivity(
        "Yoklama İşaretleme",
        `${player.full_name} Geldi olarak işaretlendi.`
      );
    }
    await onRefreshQr();
  }

  return (
    <div className="space-y-6 text-[var(--text-primary)] tabular-nums">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="k-artik p-5 sm:p-6 space-y-4">
          <div className="space-y-0.5">
            <span className="k-koz text-[10px] block">CANLI QR OTURUMU</span>
            <h2 className="k-posta text-lg text-[var(--text-primary)]">
              Yoklama Kodu Oluştur &amp; Yönet
            </h2>
          </div>

          <form onSubmit={createQrSession} className="space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <input
                value={newSessionTitle}
                onChange={(e) => setNewSessionTitle(e.target.value)}
                placeholder="Yoklama Başlığı"
                className="k-alan flex-1 min-w-[180px] font-bold"
              />
              <input
                type="date"
                value={newSessionDate}
                onChange={(e) => setNewSessionDate(e.target.value)}
                className="k-alan !w-auto font-bold"
              />
            </div>
            <motion.button
              whileTap={{ scale: 0.98 }}
              type="submit"
              className="k-buton k-buton--lacivert w-full !py-2.5"
            >
              Yeni QR Oluştur
            </motion.button>
          </form>

          {activeSession ? (
            <div className="flex flex-col items-center p-5 bg-[var(--bg-subtle)] rounded-2xl border border-[var(--border-subtle)] space-y-3">
              <div className="text-center space-y-1">
                <span className="k-etiket k-etiket--basari">Aktif Yoklama</span>
                <p className="font-black text-base text-[var(--text-primary)]">
                  {activeSession.title}
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Tarih: {activeSession.session_date}
                </p>
              </div>
              <div className="bg-white p-4 rounded-2xl border border-[var(--border-subtle)] shadow-xs">
                <QRCodeSVG value={activeSession.qr_token} size={200} />
              </div>
              <p className="text-xs font-mono font-bold text-[var(--text-muted)]">
                {activeSession.qr_token}
              </p>
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={closingSession}
                onClick={closeActiveSession}
                className="k-buton k-buton--kirmizi w-full !py-2.5"
              >
                {closingSession
                  ? "Kapatılıyor..."
                  : "Yoklamayı Kapat / Etkinliği Sonlandır"}
              </motion.button>
            </div>
          ) : (
            <div className="text-center py-8 px-4 bg-[var(--bg-subtle)] rounded-2xl border border-dashed border-[var(--border-strong)] space-y-1">
              <p className="text-xs font-extrabold text-[var(--text-primary)]">
                Şu anda aktif bir QR yoklama oturumu bulunmuyor.
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                Yeni oturum açmak için yukarıdan &ldquo;Yeni QR Oluştur&rdquo;
                butonuna basın.
              </p>
            </div>
          )}
        </div>

        <div className="k-artik p-5 sm:p-6 space-y-3.5">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <span className="k-koz text-[10px] block">ANLIK LİSTE</span>
              <h3 className="k-posta text-lg text-[var(--text-primary)]">
                Yoklama Listesi ({checkedInIds.size} / {players.length})
              </h3>
            </div>
            {/* ORTAK arama kutusu (PlayerPicker modülü); liste filtresi aynı kalır */}
            <PlayerSearchInput
              value={qrSearch}
              onChange={setQrSearch}
              placeholder="İsim ara..."
              className="!w-44 !py-1.5 text-xs"
            />
          </div>
          <div className="space-y-1.5 max-h-96 overflow-y-auto">
            {players
              .filter((p) =>
                p.full_name.toLowerCase().includes(qrSearch.toLowerCase())
              )
              .map((p) => {
                const ok = checkedInIds.has(p.id);
                return (
                  <div
                    key={p.id}
                    className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm flex justify-between items-center transition-colors ${
                      ok
                        ? "bg-[var(--status-success-bg)]/65 text-[var(--text-primary)] font-extrabold"
                        : "bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                    }`}
                  >
                    <span>
                      {p.full_name}{" "}
                      <span className="text-xs text-[var(--text-muted)] font-semibold">
                        ({p.age_group})
                      </span>
                    </span>
                    {activeSession && (
                      <motion.button
                        whileTap={{ scale: 0.95 }}
                        type="button"
                        onClick={() =>
                          toggleManualAttendance(activeSession.id, p, ok)
                        }
                        className={`px-3 py-1 rounded-xl text-xs font-extrabold cursor-pointer transition ${
                          ok
                            ? "bg-[var(--brand-success-hover)] text-white"
                            : "bg-[var(--brand-navy)] text-white"
                        }`}
                      >
                        {ok ? "✓ Geldi" : "Geldi İşaretle"}
                      </motion.button>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      </div>

      <AttendanceReport
        isAdmin={role === "admin"}
        onSessionDeleted={onRefreshQr}
        onLogActivity={onLogActivity}
      />
    </div>
  );
}