"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useOnay } from "@/components/ui/OnayDialog";
import { Iskelet } from "@/components/ikbal/Motion";
import { PlayerSearchInput } from "@/components/admin/PlayerPicker";
import { createClient } from "@/lib/supabase/client";
import { SPRING } from "@/lib/motion";

const supabase = createClient();

type SessionRow = {
  id: string;
  title: string;
  session_date: string;
  is_active: boolean;
};

type AttendanceRow = {
  id: string;
  session_id: string;
  player_id: string;
};

type PlayerRow = {
  id: string;
  full_name: string;
  age_group: string;
};

/**
 * Yetkili /api/* çağrıları için kimlik başlıkları (RequestsTab deseni).
 * Antrenörler HttpOnly `ikbal_staff` çerezini tarayıcı otomatik gönderir;
 * Supabase Auth ile giriş yapan yönetici için access token Bearer eklenir.
 * FAZ 2 revoke takvimi ilerledikçe istemci anon yazmaları bitecek; yoklama
 * düzenleme/silme bu yüzden baştan /api/admin/record üzerinden yazılır.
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

const TARIH_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function AttendanceReport({
  isAdmin = false,
  onSessionDeleted,
  onLogActivity,
}: {
  isAdmin?: boolean;
  onSessionDeleted?: () => void;
  onLogActivity?: (action: string, details: string) => Promise<void>;
}) {
  const { onay, bildirim } = useOnay();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [groupFilter, setGroupFilter] = useState("Tümü");
  const [loading, setLoading] = useState(true);

  // Geçmiş oturum düzenleme arayüzü
  const [duzenleId, setDuzenleId] = useState<string | null>(null);
  const [baslik, setBaslik] = useState("");
  const [tarih, setTarih] = useState("");
  const [kaydediyor, setKaydediyor] = useState(false);
  const [toggleBusy, setToggleBusy] = useState<string | null>(null);
  const [rosterArama, setRosterArama] = useState("");

  const loadReport = async () => {
    const [sRes, aRes, pRes] = await Promise.all([
      supabase
        .from("prayer_sessions")
        .select("*")
        .order("session_date", { ascending: false }),
      supabase.from("prayer_attendance").select("*"),
      supabase
        .from("players")
        .select("id, full_name, age_group")
        .order("full_name"),
    ]);
    if (sRes.data) setSessions(sRes.data as SessionRow[]);
    if (aRes.data) setAttendance(aRes.data as AttendanceRow[]);
    if (pRes.data) setPlayers(pRes.data as PlayerRow[]);
    setLoading(false);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      const [sRes, aRes, pRes] = await Promise.all([
        supabase
          .from("prayer_sessions")
          .select("*")
          .order("session_date", { ascending: false }),
        supabase.from("prayer_attendance").select("*"),
        supabase
          .from("players")
          .select("id, full_name, age_group")
          .order("full_name"),
      ]);
      if (!active) return;
      if (sRes.data) setSessions(sRes.data as SessionRow[]);
      if (aRes.data) setAttendance(aRes.data as AttendanceRow[]);
      if (pRes.data) setPlayers(pRes.data as PlayerRow[]);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, []);

  function duzenleAc(sess: SessionRow) {
    if (duzenleId === sess.id) {
      setDuzenleId(null);
      return;
    }
    setDuzenleId(sess.id);
    setBaslik(sess.title);
    setTarih(sess.session_date);
    setRosterArama("");
  }

  async function kaydetOturum(sess: SessionRow) {
    if (kaydediyor) return;
    const yeniBaslik = baslik.trim();
    const yeniTarih = tarih.trim();
    if (!yeniBaslik) {
      bildirim("Oturum başlığı boş olamaz.");
      return;
    }
    if (!TARIH_REGEX.test(yeniTarih)) {
      bildirim("Tarih YYYY-AA-GG biçiminde olmalı.");
      return;
    }
    if (yeniBaslik === sess.title && yeniTarih === sess.session_date) {
      setDuzenleId(null);
      return;
    }
    setKaydediyor(true);
    const res = await adminYaz({
      table: "prayer_sessions",
      islem: "update",
      veri: { title: yeniBaslik, session_date: yeniTarih },
      filtre: { id: sess.id },
    });
    setKaydediyor(false);
    if (!res.ok) {
      bildirim("Oturum güncellenemedi: " + (res.error || "bilinmeyen hata"));
      return;
    }
    setSessions((prev) =>
      prev.map((x) =>
        x.id === sess.id ? { ...x, title: yeniBaslik, session_date: yeniTarih } : x
      )
    );
    await onLogActivity?.(
      "Yoklama Düzenleme",
      `"${sess.title}" (${sess.session_date}) → "${yeniBaslik}" (${yeniTarih}) olarak güncellendi.`
    );
    bildirim("Oturum güncellendi.");
    setDuzenleId(null);
  }

  async function gecmisKatilimToggle(sess: SessionRow, player: PlayerRow) {
    const satir = attendance.find(
      (a) => a.session_id === sess.id && a.player_id === player.id
    );
    const anahtar = `${sess.id}:${player.id}`;
    if (toggleBusy) return;
    setToggleBusy(anahtar);
    const res = satir
      ? await adminYaz({
          table: "prayer_attendance",
          islem: "delete",
          filtre: { id: satir.id },
        })
      : await adminYaz({
          table: "prayer_attendance",
          islem: "insert",
          veri: { session_id: sess.id, player_id: player.id },
        });
    setToggleBusy(null);
    if (!res.ok) {
      bildirim("Katılım güncellenemedi: " + (res.error || "bilinmeyen hata"));
      return;
    }
    await onLogActivity?.(
      "Yoklama Düzenleme",
      `${player.full_name} — "${sess.title}" (${sess.session_date}) ${
        satir ? "katılmadı" : "katıldı"
      } olarak düzeltildi.`
    );
    await loadReport();
    onSessionDeleted?.();
  }

  async function handleDeleteSession(sess: SessionRow) {
    if (!isAdmin) return;
    if (
      !(await onay(
        `"${sess.title}" (${sess.session_date}) etkinliğini ve bu etkinliğe ait tüm yoklama kayıtlarını kalıcı olarak silmek istediğinize emin misiniz?`,
        { baslik: "Etkinliği Sil", olumluMetin: "Evet, Sil" }
      ))
    )
      return;

    setKaydediyor(true);
    // /api/admin/record tek satır siler: önce katılım satırları, sonra oturum.
    // Bir satır silinemezse oturumu silmeden dur — yarım silme yerine eksik
    // silme görünür kalır ve kullanıcı tekrar deneyebilir.
    const satirlar = attendance.filter((a) => a.session_id === sess.id);
    for (const a of satirlar) {
      const r = await adminYaz({
        table: "prayer_attendance",
        islem: "delete",
        filtre: { id: a.id },
      });
      if (!r.ok) {
        setKaydediyor(false);
        bildirim(`Yoklama kayıtlarından biri silinemedi: ${r.error || "?"} — oturum silinmedi.`);
        await loadReport();
        return;
      }
    }
    const res = await adminYaz({
      table: "prayer_sessions",
      islem: "delete",
      filtre: { id: sess.id },
    });
    setKaydediyor(false);
    if (!res.ok) {
      bildirim("Etkinlik silinemedi: " + (res.error || "bilinmeyen hata"));
      await loadReport();
      return;
    }

    await onLogActivity?.(
      "Yoklama Silme",
      `"${sess.title}" (${sess.session_date}) ve ${satirlar.length} katılım kaydı silindi.`
    );
    setDuzenleId(null);
    await loadReport();
    onSessionDeleted?.();
  }

  const leaderboard = useMemo(() => {
    const totalSessions = sessions.length;
    if (totalSessions === 0) return [];
    return players
      .filter((p) => groupFilter === "Tümü" || p.age_group === groupFilter)
      .map((p) => {
        const count = attendance.filter((a) => a.player_id === p.id).length;
        const pct = Math.round((count / totalSessions) * 100);
        return { player: p, count, totalSessions, pct };
      })
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);
  }, [sessions, attendance, players, groupFilter]);

  const ageGroups = useMemo(() => {
    const set = new Set(players.map((p) => p.age_group));
    return ["Tümü", ...Array.from(set)];
  }, [players]);

  if (loading) {
    return (
      <div className="k-artik p-5 space-y-3">
        <Iskelet className="h-6 w-56" radius={10} />
        <div className="grid sm:grid-cols-3 gap-2.5">
          {[1, 2, 3].map((n) => (
            <Iskelet key={n} className="h-14 w-full" radius={14} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-[var(--text-primary)] tabular-nums">
      <div className="k-artik p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div className="space-y-0.5">
            <span className="k-koz text-[10px] block">DEVAMLILIK ANALİZİ</span>
            <h3 className="k-posta text-lg text-[var(--text-primary)]">
              Düzenli Katılım Sıralaması
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Toplam {sessions.length} etkinlik üzerinden %80 ve üzeri katılım
              sağlayanlar Düzenli Katılımcı olarak işaretlenir.
            </p>
          </div>
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="k-alan !w-auto !py-1.5 text-xs font-bold"
          >
            {ageGroups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        {leaderboard.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Henüz katılım kaydı bulunmuyor.
          </p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {leaderboard.map((item, idx) => (
              <div
                key={item.player.id}
                className={`p-3.5 rounded-2xl border flex items-center justify-between text-xs ${
                  item.pct >= 80
                    ? "bg-[var(--status-warning-bg)]/55 border-amber-400"
                    : "bg-[var(--bg-subtle)] border-[var(--border-subtle)]"
                }`}
              >
                <div className="min-w-0">
                  <span className="font-black text-[var(--brand-ink)] mr-1.5">
                    #{idx + 1}
                  </span>
                  <strong className="text-[var(--text-primary)]">
                    {item.player.full_name}
                  </strong>
                  <span className="text-[var(--text-muted)] ml-1">
                    ({item.player.age_group})
                  </span>
                  {item.pct >= 80 && (
                    <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 font-extrabold text-[10px]">
                      Düzenli Katılımcı
                    </span>
                  )}
                </div>
                <div className="font-extrabold text-[var(--brand-red)] shrink-0">
                  {item.count}/{item.totalSessions} (%{item.pct})
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="k-artik p-5 sm:p-6 space-y-3.5">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">YOKLAMA GEÇMİŞİ</span>
          <h3 className="k-posta text-lg text-[var(--text-primary)]">
            Geçmiş Etkinlikler ({sessions.length})
          </h3>
          {isAdmin && (
            <p className="text-xs text-[var(--text-secondary)]">
              Yanlış kaydı düzeltmek için bir etkinliği aç: başlık ve tarihi
              güncelleyebilir, sporcunun gelişini değiştirebilirsin. Her değişiklik
              işlemler kaydına yazılır.
            </p>
          )}
        </div>
        {sessions.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Kayıtlı etkinlik yok.
          </p>
        ) : (
          <div className="space-y-2.5">
            <AnimatePresence initial={false}>
              {sessions.map((s) => {
                const sessAtt = attendance.filter((a) => a.session_id === s.id);
                const names = sessAtt
                  .map(
                    (a) => players.find((p) => p.id === a.player_id)?.full_name
                  )
                  .filter(Boolean);
                const acik = duzenleId === s.id;
                const presentIds = new Set(sessAtt.map((a) => a.player_id));
                const roster = players.filter((p) =>
                  p.full_name.toLowerCase().includes(rosterArama.toLowerCase())
                );
                return (
                  <motion.div
                    layout
                    key={s.id}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={SPRING.yumusak}
                    className="p-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] space-y-1.5"
                  >
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <div className="text-sm flex flex-wrap items-center gap-2">
                        <strong className="text-[var(--text-primary)]">
                          {s.title}
                        </strong>
                        <span className="text-xs text-[var(--text-muted)]">
                          ({s.session_date})
                        </span>
                        {s.is_active && (
                          <span className="k-etiket k-etiket--basari">
                            Aktif
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="k-etiket k-etiket--lacivert">
                          {sessAtt.length} Katılımcı
                        </span>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => duzenleAc(s)}
                              className="px-3 py-1 rounded-xl bg-[var(--brand-navy)] hover:opacity-85 text-white text-xs font-extrabold cursor-pointer transition"
                            >
                              {acik ? "Kapat" : "Düzenle"}
                            </button>
                            <button
                              type="button"
                              disabled={kaydediyor}
                              onClick={() => handleDeleteSession(s)}
                              className="px-3 py-1 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer transition disabled:opacity-50"
                            >
                              Sil
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {names.length > 0 && !acik && (
                      <p className="text-xs text-[var(--text-secondary)]">
                        {names.join(", ")}
                      </p>
                    )}

                    {isAdmin && acik && (
                      <div className="space-y-2.5 pt-1.5 border-t border-[var(--border-subtle)]">
                        <div className="flex flex-wrap gap-2 items-end">
                          <label className="flex-1 min-w-[180px] space-y-1">
                            <span className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wide block">
                              Etkinlik Adı
                            </span>
                            <input
                              value={baslik}
                              onChange={(e) => setBaslik(e.target.value)}
                              className="k-alan !py-1.5 text-xs font-bold"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] font-extrabold text-[var(--text-muted)] uppercase tracking-wide block">
                              Tarih
                            </span>
                            <input
                              type="date"
                              value={tarih}
                              onChange={(e) => setTarih(e.target.value)}
                              className="k-alan !w-auto !py-1.5 text-xs font-bold"
                            />
                          </label>
                          <button
                            type="button"
                            disabled={kaydediyor}
                            onClick={() => kaydetOturum(s)}
                            className="px-4 py-2 rounded-xl bg-[var(--brand-navy)] hover:opacity-85 text-white text-xs font-extrabold cursor-pointer transition disabled:opacity-50"
                          >
                            {kaydediyor ? "Kaydediliyor…" : "Kaydet"}
                          </button>
                        </div>

                        <div className="flex flex-wrap justify-between items-center gap-2">
                          <span className="text-xs font-extrabold text-[var(--text-primary)]">
                            Katılım düzeltmesi ({presentIds.size} / {players.length})
                          </span>
                          {/* ORTAK arama kutusu (PlayerPicker modülü) */}
                          <PlayerSearchInput
                            value={rosterArama}
                            onChange={setRosterArama}
                            placeholder="İsim ara..."
                            className="!w-44 !py-1.5 text-xs"
                          />
                        </div>
                        <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                          {roster.map((p) => {
                            const ok = presentIds.has(p.id);
                            const anahtar = `${s.id}:${p.id}`;
                            const busy = toggleBusy === anahtar;
                            return (
                              <div
                                key={p.id}
                                className={`px-3.5 py-2 rounded-xl text-xs flex justify-between items-center transition-colors ${
                                  ok
                                    ? "bg-[var(--status-success-bg)]/65 font-extrabold"
                                    : "bg-[var(--bg-subtle)]"
                                }`}
                              >
                                <span className="text-[var(--text-primary)]">
                                  {p.full_name}{" "}
                                  <span className="text-[var(--text-muted)] font-semibold">
                                    ({p.age_group})
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  disabled={toggleBusy !== null}
                                  onClick={() => gecmisKatilimToggle(s, p)}
                                  className={`px-3 py-1 rounded-xl text-xs font-extrabold cursor-pointer transition disabled:opacity-50 ${
                                    ok
                                      ? "bg-emerald-700 text-white"
                                      : "bg-[var(--brand-navy)] text-white"
                                  }`}
                                >
                                  {busy
                                    ? "…"
                                    : ok
                                      ? "✓ Geldi"
                                      : "Geldi İşaretle"}
                                </button>
                              </div>
                            );
                          })}
                          {roster.length === 0 && (
                            <p className="text-xs text-[var(--text-secondary)]">
                              Aramayla eşleşen sporcu yok.
                            </p>
                          )}
                        </div>
                      </div>
                    )}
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
