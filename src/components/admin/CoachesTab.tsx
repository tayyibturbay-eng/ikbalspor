"use client";

import React, { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { AGE_GROUPS, Coach } from "@/types/club";
import { useOnay } from "@/components/ui/OnayDialog";
import { SPRING } from "@/lib/motion";

const supabase = createClient();

interface CoachesTabProps {
  coaches: Coach[];
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
  onRefreshCoaches: () => Promise<void>;
}

export function CoachesTab({
  coaches,
  onFeedback,
  onLogActivity,
  onRefreshCoaches,
}: CoachesTabProps) {
  const { onay } = useOnay();
  const [newCoach, setNewCoach] = useState({
    full_name: "",
    coach_code: "",
    // Boş bırakılırsa aşağıda kriptografik rastgele şifre üretilir.
    // Sabit "1234" varsayılanı kaldırıldı: JS paketinde yayınlanıyordu ve
    // değiştirilmeyen her antrenör hesabı bu şifreyle açılıyordu.
    pin: "",
    phone: "",
    assigned_groups: ["Tümü"] as string[],
  });
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [optimisticGroups, setOptimisticGroups] = useState<
    Record<string, string[]>
  >({});

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    full_name: "",
    coach_code: "",
    pin: "",
    phone: "",
    is_active: true,
    is_admin: true,
  });
  const [savingEdit, setSavingEdit] = useState(false);

  function startCoachEdit(c: Coach) {
    setEditingId(c.id);
    setEditForm({
      full_name: c.full_name || "",
      coach_code: c.coach_code || "",
      pin: c.pin || "",
      phone: c.phone || "",
      is_active: c.is_active !== false,
      // Kolon migration'sı henüz koşmamışsa undefined → yönetici sayılır
      // (yoneticiMi'nin fail-open'ı ile BİREBİR aynı geçiş davranışı).
      is_admin: c.is_admin !== false,
    });
  }

  /**
   * ANTRENÖR ŞİFRE YAZIMI (19.12 Y1 kapanışı): admin_reset_coach_pin_rpc
   * anahtarla istemciden çağrılabiliyor ve Supabase'e kayıt olan HERKES'e
   * açıktı; EXECUTE yetkisi migration 20261219180000 ile geri alındı.
   * Yazım artık /api/admin/coach-pin ucunda (yalnız yönetici + hız sınırı).
   */
  async function antrenorSifreYaz(
    coachId: string,
    yeniSifre: string
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch("/api/admin/coach-pin", {
        method: "POST",
        headers,
        body: JSON.stringify({ coach_id: coachId, new_pin: yeniSifre }),
      });
      const sonuc = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (res.status === 401) {
        return {
          ok: false,
          error: "Oturumunuz düşmüş — panele yeniden giriş yapın.",
        };
      }
      if (!res.ok || !sonuc?.ok) {
        return {
          ok: false,
          error:
            sonuc?.error || `sunucuya ulaşılamadı (HTTP ${res.status}).`,
        };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "ağ hatası" };
    }
  }

  async function saveCoachEdit(c: Coach) {
    if (savingEdit) return;
    if (!editForm.full_name.trim()) {
      onFeedback("Ad Soyad boş bırakılamaz.");
      return;
    }
    setSavingEdit(true);
    try {
      const govde: Record<string, unknown> = {
        full_name: editForm.full_name.trim(),
        coach_code:
          editForm.coach_code.trim().toUpperCase() || c.coach_code,
        // pin burada YOK: istemcinin coaches.pin yazma yetkisi kaldırıldı,
        // şifre değişimi aşağıdaki uçla (bcrypt hash kasa RPC'sinde) yapılır.
        phone: editForm.phone.trim() || null,
        is_active: editForm.is_active,
        is_admin: editForm.is_admin,
      };
      let { error } = await supabase
        .from("coaches")
        .update(govde)
        .eq("id", c.id);
      if (error && /is_admin/.test(error.message || "")) {
        // migration 20261219180000 henüz koşmamış: rol kolonunu düşürüp
        // dene (PlayersTab'daki welcome_bonus_claimed kalıbının koç hali).
        delete govde.is_admin;
        ({ error } = await supabase
          .from("coaches")
          .update(govde)
          .eq("id", c.id));
      }
      if (error) {
        onFeedback("Antrenör güncellenemedi: " + error.message);
        return;
      }

      const yeniSifre = editForm.pin.trim();
      if (yeniSifre) {
        const sifreSonuc = await antrenorSifreYaz(c.id, yeniSifre);
        if (!sifreSonuc.ok) {
          onFeedback(
            `${editForm.full_name.trim()} güncellendi, ancak şifre değiştirilemedi: ${
              sifreSonuc.error || "bilinmeyen hata"
            }`
          );
        } else {
          onFeedback(`${editForm.full_name.trim()} için şifre güncellendi.`);
        }
      }
      await onLogActivity(
        "Antrenör Düzenleme",
        `${editForm.full_name.trim()} (${
          editForm.coach_code.trim().toUpperCase() || c.coach_code
        }) — ${editForm.is_active ? "aktif" : "pasif"}`
      );
      onFeedback(`${editForm.full_name.trim()} güncellendi.`);
      setEditingId(null);
      await onRefreshCoaches();
    } finally {
      setSavingEdit(false);
    }
  }

  async function toggleCoachActive(c: Coach) {
    const next = c.is_active === false;
    const { error } = await supabase
      .from("coaches")
      .update({ is_active: next })
      .eq("id", c.id);
    if (error) {
      onFeedback("Durum değiştirilemedi: " + error.message);
      return;
    }
    onFeedback(
      next
        ? `${c.full_name} aktifleştirildi — giriş yapabilir.`
        : `${c.full_name} pasife alındı — girişi engellendi.`
    );
    await onLogActivity(
      "Antrenör Durum",
      `${c.full_name} ${next ? "aktifleştirildi" : "pasife alındı"}.`
    );
    await onRefreshCoaches();
  }

  const visibleCoaches = coaches.filter((c) => !deletedIds.includes(c.id));

  function toggleGroup(group: string) {
    setNewCoach((prev) => {
      if (group === "Tümü") {
        return { ...prev, assigned_groups: ["Tümü"] };
      }
      const withoutAll = prev.assigned_groups.filter((g) => g !== "Tümü");
      const exists = withoutAll.includes(group);
      const next = exists
        ? withoutAll.filter((g) => g !== group)
        : [...withoutAll, group];
      return {
        ...prev,
        assigned_groups: next.length > 0 ? next : ["Tümü"],
      };
    });
  }

  async function updateCoachGroups(coach: Coach, nextGroup: string) {
    const groups = nextGroup === "Tümü" ? ["Tümü"] : [nextGroup];
    setOptimisticGroups((prev) => ({ ...prev, [coach.id]: groups }));
    onFeedback(
      `${coach.full_name} grubu "${groups.join(", ")}" olarak güncellendi.`
    );

    const { error } = await supabase
      .from("coaches")
      .update({ assigned_groups: groups })
      .eq("id", coach.id);
    if (error) {
      setOptimisticGroups((prev) => {
        const copy = { ...prev };
        delete copy[coach.id];
        return copy;
      });
      onFeedback("Grup güncellenemedi: " + error.message);
      return;
    }
    await onLogActivity(
      "Antrenör / Temsilci Grubu",
      `${coach.full_name} grubu "${groups.join(", ")}" yapıldı.`
    );
    await onRefreshCoaches();
  }

  async function addCoach(e: React.FormEvent) {
    e.preventDefault();
    const code =
      newCoach.coach_code.trim().toUpperCase() ||
      `ANT-${Math.floor(1000 + Math.random() * 9000)}`;
    const groupsToSave =
      newCoach.assigned_groups.length > 0 ? newCoach.assigned_groups : ["Tümü"];

    // Şifre boşsa kriptografik rastgele 6 haneli değer üretilir (sabit "1234" yerine).
    const sifre =
      newCoach.pin.trim() ||
      String(
        100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)
      );

    const { error } = await supabase.from("coaches").insert({
      full_name: newCoach.full_name.trim(),
      coach_code: code,
      pin: sifre,
      phone: newCoach.phone.trim() || null,
      assigned_groups: groupsToSave,
      is_active: true,
    });
    if (error) {
      onFeedback("Antrenör eklenemedi: " + error.message);
      return;
    }
    await onLogActivity(
      "Antrenör Ekleme",
      `${newCoach.full_name} (${code}) — Kapsam: ${groupsToSave.join(", ")}`
    );
    onFeedback(
      `${newCoach.full_name} eklendi (Kod: ${code}, Şifre: ${sifre}, Kapsam: ${groupsToSave.join(
        ", "
      )}). Şifreyi antrenörle paylaşın.`
    );
    setNewCoach({
      full_name: "",
      coach_code: "",
      pin: "",
      phone: "",
      assigned_groups: ["Tümü"],
    });
    await onRefreshCoaches();
  }

  async function deleteCoach(coach: Coach) {
    if (
      !(await onay(
        `${coach.full_name} adlı kişiyi silmek istediğinize emin misiniz?`,
        { baslik: "Kaydı Sil", olumluMetin: "Evet, Sil", tehlikeli: true }
      ))
    )
      return;

    setDeletedIds((prev) => [...prev, coach.id]);
    onFeedback(`${coach.full_name} silindi.`);

    const { error } = await supabase.from("coaches").delete().eq("id", coach.id);
    if (error) {
      setDeletedIds((prev) => prev.filter((id) => id !== coach.id));
      onFeedback("Silme hatası, geri alındı: " + error.message);
      return;
    }

    await onLogActivity("Antrenör Silme", `${coach.full_name} silindi.`);
    await onRefreshCoaches();
    setDeletedIds((prev) => prev.filter((id) => id !== coach.id));
  }

  return (
    <div className="space-y-6 text-[var(--text-primary)] tabular-nums">
      <form onSubmit={addCoach} className="k-artik p-5 sm:p-6 space-y-4">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">TEKNİK EKİP KAYDI</span>
          <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
            Yeni Antrenör / Temsilci Ekle (Önyüklü: Tüm Takım)
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            required
            placeholder="Ad Soyad"
            value={newCoach.full_name}
            onChange={(e) =>
              setNewCoach({ ...newCoach, full_name: e.target.value })
            }
            className="k-alan font-bold"
          />
          <input
            placeholder="Kod (Boşsa ANT-XXXX)"
            value={newCoach.coach_code}
            onChange={(e) =>
              setNewCoach({ ...newCoach, coach_code: e.target.value })
            }
            className="k-alan uppercase font-mono font-bold"
          />
          <input
            placeholder="Giriş Şifresi (PIN)"
            value={newCoach.pin}
            onChange={(e) => setNewCoach({ ...newCoach, pin: e.target.value })}
            className="k-alan font-bold"
          />
          <input
            placeholder="Telefon"
            value={newCoach.phone}
            onChange={(e) => setNewCoach({ ...newCoach, phone: e.target.value })}
            className="k-alan font-bold"
          />
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1">
          {["Tümü", ...AGE_GROUPS].map((g) => {
            const active = newCoach.assigned_groups.includes(g);
            return (
              <motion.button
                whileTap={{ scale: 0.96 }}
                key={g}
                type="button"
                onClick={() => toggleGroup(g)}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition ${
                  active
                    ? "bg-[var(--brand-navy)] text-white border-[var(--brand-navy)] shadow-2xs"
                    : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                {g === "Çorum Süper Amatör Ligi" ? "SAL" : g}
              </motion.button>
            );
          })}
        </div>

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="submit"
          className="k-buton k-buton--lacivert !px-6 !py-2.5"
        >
          Kaydet
        </motion.button>
      </form>

      <div className="k-artik p-5 sm:p-6 divide-y divide-[var(--border-subtle)]">
        <AnimatePresence initial={false}>
          {visibleCoaches.map((c) => {
            const activeArr =
              optimisticGroups[c.id] || c.assigned_groups || [];
            const currentGroup =
              Array.isArray(activeArr) && activeArr.length > 0
                ? activeArr[0]
                : "Tümü";
            return (
              <motion.div
                layout
                key={c.id}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={SPRING.yumusak}
                className="py-3 first:pt-0 last:pb-0 text-sm space-y-2.5"
              >
                <div className="flex flex-wrap justify-between items-center gap-3">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <strong className="text-[var(--text-primary)]">
                      {c.full_name}
                    </strong>
                    <span className="k-etiket k-etiket--lacivert font-mono">
                      Kod: {c.coach_code}
                    </span>
                    <span className="text-xs font-mono text-[var(--text-secondary)]">
                      PIN: {c.pin}
                    </span>
                    {c.phone && (
                      <span className="text-xs font-mono text-[var(--text-secondary)]">
                        Tel: {c.phone}
                      </span>
                    )}
                    {c.is_active === false && (
                      <span className="k-etiket k-etiket--tehlike">pasif</span>
                    )}
                    {c.is_admin === true && (
                      <span
                        className="k-etiket k-etiket--uyari"
                        title="Maç sıfırlama, PIN ve bonus geri alma dahil tüm yönetim işlemlerini yapabilir"
                      >
                        yönetici
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={currentGroup}
                      onChange={(e) => updateCoachGroups(c, e.target.value)}
                      className="k-alan !w-auto !py-1.5 text-xs font-bold"
                    >
                      <option value="Tümü">Tüm Takım</option>
                      {AGE_GROUPS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => toggleCoachActive(c)}
                      className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-xs"
                    >
                      {c.is_active === false ? "Aktifleştir" : "Pasifleştir"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        editingId === c.id ? setEditingId(null) : startCoachEdit(c)
                      }
                      className="k-buton k-buton--lacivert !py-1.5 !px-3 !text-xs"
                    >
                      {editingId === c.id ? "Kapat" : "Düzenle"}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCoach(c)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer transition"
                    >
                      Sil
                    </button>
                  </div>
                </div>

                <AnimatePresence initial={false}>
                  {editingId === c.id && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.25 }}
                      className="overflow-hidden"
                    >
                      <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--brand-navy)]/40 p-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          value={editForm.full_name}
                          onChange={(e) =>
                            setEditForm({ ...editForm, full_name: e.target.value })
                          }
                          placeholder="Ad Soyad"
                          className="k-alan !py-2 text-xs font-bold"
                        />
                        <input
                          value={editForm.coach_code}
                          onChange={(e) =>
                            setEditForm({ ...editForm, coach_code: e.target.value })
                          }
                          placeholder="Kod"
                          className="k-alan !py-2 text-xs font-mono font-bold uppercase"
                        />
                        <input
                          value={editForm.pin}
                          onChange={(e) =>
                            setEditForm({ ...editForm, pin: e.target.value })
                          }
                          placeholder="Giriş Şifresi (PIN)"
                          className="k-alan !py-2 text-xs font-bold"
                        />
                        <input
                          value={editForm.phone}
                          onChange={(e) =>
                            setEditForm({ ...editForm, phone: e.target.value })
                          }
                          placeholder="Telefon"
                          className="k-alan !py-2 text-xs font-bold"
                        />
                        <label className="flex items-center gap-2 text-xs font-bold cursor-pointer select-none sm:col-span-2">
                          <input
                            type="checkbox"
                            checked={editForm.is_active}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                is_active: e.target.checked,
                              })
                            }
                            className="accent-[var(--brand-navy)]"
                          />
                          Hesap aktif (giriş yapabilir)
                        </label>
                        {/* 19.12 O1: dikey rol kapısı — kapalı koç yönetim
                            uçlarını (maç sıfırla/yenile, mevcut sporcunun
                            PIN'i, bonus geri alma) kullanamaz. */}
                        <label className="flex items-center gap-2 text-xs font-bold cursor-pointer select-none sm:col-span-2">
                          <input
                            type="checkbox"
                            checked={editForm.is_admin}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                is_admin: e.target.checked,
                              })
                            }
                            className="accent-[var(--brand-navy)]"
                          />
                          Yönetici — maç sıfırlama, PIN ve bonus geri alma dahil
                          tüm yönetim işlemleri
                        </label>
                        <div className="flex flex-wrap gap-2 sm:col-span-2">
                          <motion.button
                            whileTap={{ scale: 0.97 }}
                            type="button"
                            disabled={savingEdit}
                            onClick={() => void saveCoachEdit(c)}
                            className="k-buton k-buton--lacivert !py-2 !px-4 !text-xs"
                          >
                            {savingEdit ? "Kaydediliyor..." : "Kaydet"}
                          </motion.button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="k-buton k-buton--hayalet !py-2 !px-3.5 !text-xs"
                          >
                            Vazgeç
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}