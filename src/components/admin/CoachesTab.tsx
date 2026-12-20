"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { subscribeClubTables } from "@/lib/realtime-club";
import { AGE_GROUPS, Coach } from "@/types/club";
import { useOnay } from "@/components/ui/OnayDialog";
import { SPRING } from "@/lib/motion";

const supabase = createClient();

/**
 * K1 (SIRA 3, 20.12): tarayıcıdan doğrudan PostgREST yazmaları kapandı —
 * insert/update/delete artık /api/admin/record üzerinden (personel yetkisi
 * sunucuda doğrulanır; anon anahtar herkese açıktır).
 *
 * K2 §c (20.12): okumalar da uçtan — coaches SELECT'i anon/authenticated'dan
 * alınıyor (20261220180000_k2_select_daraltma.sql); sekmenin listesi VE yeni
 * eklenen satırın id geri-okuması artık yalnız GET /api/admin/coaches'tan
 * besleniyor (aşağıda). Yazımlar değişmedi.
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
  islem: "insert" | "update" | "delete" | "sil-toplu" | "kapat-aktif" | "upsert";
  veri?: Record<string, unknown>;
  filtre?: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string; kod?: string }> {
  try {
    const res = await fetch("/api/admin/record", {
      method: "POST",
      headers: await personelBasliklari(),
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      kod?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).`,
        kod: data?.kod,
      };
    }
    return { ok: true, kod: data?.kod };
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin." };
  }
}

interface CoachesTabProps {
  /**
   * K2 §c: artık YALNIZ ilk boyama (hydration) için — doğruluk kaynağı uç
   * (GET /api/admin/coaches). Ebeveyn kendi koç okumasını göçtüğünde bu prop
   * tamamen kaldırılabilir; opsiyonel olduğu için o güne dek tsc'yi kırmez.
   */
  coaches?: Coach[];
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
  /**
   * Ebeveynin kendi koç state'ini tazeleme tetikleyicisi (Antrenörler sekme
   * sayacı + TrainingsTab koç seçicisi). Sekmenin kendi listesi artık uçtan
   * yenilenir; bu çağrı yalnız ebeveyn state'i için kalmaya devam eder.
   */
  onRefreshCoaches?: () => Promise<void>;
}

export function CoachesTab({
  coaches: propCoaches,
  onFeedback,
  onLogActivity,
  onRefreshCoaches,
}: CoachesTabProps) {
  const { onay } = useOnay();

  // K2 §c — LİSTE KAYNAĞI: coaches SELECT'i anon'dan kapanınca (FAZ2) liste
  // yalnız GET /api/admin/coaches'tan gelir. ynlSira: hızlı ardışık
  // yenilemelerde bayaz yanıtın listeyi ezmesini engeller.
  const [coaches, setCoaches] = useState<Coach[]>(propCoaches ?? []);
  const ynlSira = useRef(0);

  const yenileKocler = useCallback(async (): Promise<void> => {
    const sira = ++ynlSira.current;
    try {
      const res = await fetch("/api/admin/coaches", {
        headers: await personelBasliklari(),
        cache: "no-store",
      });
      const veri = (await res.json().catch(() => null)) as {
        ok?: boolean;
        veriler?: Coach[];
        dusurulenKolonlar?: string[];
      } | null;
      if (sira !== ynlSira.current) return; // bayaz yanıtı yut
      if (res.ok && veri?.ok && Array.isArray(veri.veriler)) {
        setCoaches(veri.veriler);
      } else {
        // Eski ebeveyn-okumasının sessiz hatasıyla aynı davranış: liste
        // olduğu gibi kalır, kullanıcı toast'la boğulmaz.
        console.warn("K2: /api/admin/coaches okunamadı", res.status);
      }
    } catch (e) {
      console.warn("K2: /api/admin/coaches ağ hatası", e);
    }
  }, []);

  useEffect(() => {
    void yenileKocler();
  }, [yenileKocler]);

  useEffect(() => {
    // K2 quiet-post-FAZ2: SELECT kapanınca postgres_changes bu tabloda SESİZ
    // kalır (abone rolü RLS'e takılır; kanal SUBSCRIBED görünmeye devam eder —
    // bkz. realtime-club.ts K2 NOTU). Abonelik BİLİNÇLİ bırakıldı: revoke
    // öncesi canlılık sağlar, sonrası zararsız. Handler saf "değişti → uçtan
    // yeniden çek"tir (tek satır merge YOK; payload artık uç kolon sözleşmesi
    // dışında olabilir). Kalıcı çözüm: pg_notify → broadcast, FAZ2.md §2.7.
    const tetik = () => void yenileKocler();
    return subscribeClubTables({
      supabase,
      tables: ["coaches"],
      channelName: "panel-antrenor-sekmesi",
      onEvents: tetik,
      onReload: tetik,
    });
  }, [yenileKocler]);

  /** K2: sekme listesi uçtan yenilenir; ebeveyn state'i için eski callback de çağrılır. */
  async function sonraYenile(): Promise<void> {
    await yenileKocler();
    await onRefreshCoaches?.();
  }

  /**
   * K2 §c: yeni eklenen antrenörün id'si — eskiden anon `coaches select(id)
   * eq(coach_code)` idi; SELECT kapanınca uç okumasına taşındı (uç satırları
   * id + coach_code taşır; coach_code giriş kodu olduğu için benzersizdir).
   */
  async function antrenorIdBul(kod: string): Promise<string | null> {
    try {
      const res = await fetch("/api/admin/coaches", {
        headers: await personelBasliklari(),
        cache: "no-store",
      });
      const veri = (await res.json().catch(() => null)) as {
        ok?: boolean;
        veriler?: { id?: unknown; coach_code?: unknown }[];
      } | null;
      if (!res.ok || !veri?.ok || !Array.isArray(veri.veriler)) return null;
      const satir = veri.veriler.find(
        (v) => String(v.coach_code ?? "").toUpperCase() === kod.toUpperCase()
      );
      return satir?.id != null ? String(satir.id) : null;
    } catch {
      return null;
    }
  }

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

  /**
   * YÖNETİCİ ROLÜ YAZIMI (K1 SIRA 3 kapanışı): coaches.is_admin rol kasası
   * kolonudur — /api/admin/record'un KANIT_KOLONLAR reddinde durur ve doğrudan
   * PostgREST yazımı da revoke'larla kapanır. Yazım yalnız YÖNETİCİ'nin
   * geçebildiği /api/admin/coach-role ucundan (coach-pin ile aynı kapı).
   */
  async function antrenorRolYaz(
    coachId: string,
    yeniRol: boolean
  ): Promise<{ ok: boolean; error?: string; kod?: string }> {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch("/api/admin/coach-role", {
        method: "POST",
        headers,
        body: JSON.stringify({ coach_id: coachId, is_admin: yeniRol }),
      });
      const sonuc = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        kod?: string;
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
          kod: sonuc?.kod,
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
        // is_admin burada YOK: rol kasası kolonu record ucu KANIT_KOLONLAR
        // reddinde durur; yazımı aşağıdaki yalnız-yönetici
        // /api/admin/coach-role ucundan yapılır.
      };
      // K1 → /api/admin/record: normal kolonlar personel yazma ucundan.
      // Eski gövdedeki is_admin + "/is_admin/ düşünce kolonsuz tekrar dene"
      // retry'ı artık gerekmiyor: gövde rol kolonu taşımıyor, kolon-yok hali
      // yalnız aşağıdaki rol ucunda doğar (migration_pending dalı).
      const kayit = await adminYaz({
        table: "coaches",
        islem: "update",
        veri: govde,
        filtre: { id: c.id },
      });
      if (!kayit.ok) {
        onFeedback("Antrenör güncellenemedi: " + kayit.error);
        return;
      }

      // K1 (yarım-kaydetme takası — KASITLI): tek atomik update ikiye
      // bölündü (normal kolonlar → record ucu, is_admin → coach-role ucu).
      // Rol yazısı başarısız olursa normal kolonlar GERİ ALINMAZ: kayıt
      // güncel, rol eski kalır ve kullanıcı hangi parçanın yarım kaldığını
      // ayrı bir uyarı toast'ıyla görür. İstemci rollback'u (eski kolon
      // değerlerini yeniden yazmak) eşzamanlı ikinci panel yazımıyla
      // yarışıp sessiz veri bozumu üretebileceğinden bilinçli olarak
      // yapılmıyor; düzeltme yolu kullanıcıya tekrar "Kaydet" dedirtmek.
      const yuklenenRol = c.is_admin !== false; // kolon yoksa undefined → yönetici
      let rolUyarisi: string | null = null;
      if (editForm.is_admin !== yuklenenRol) {
        const rol = await antrenorRolYaz(c.id, editForm.is_admin);
        if (!rol.ok) {
          rolUyarisi =
            rol.kod === "migration_pending" ||
            /is_admin|42703/.test(rol.error || "")
              ? // Eski migration fallback'inin (kolon yok → rol yazılamaz)
                // uçtan maskeli hali: teknik hata yerine açıklayıcı metin.
                "yönetici rolü değiştirilemedi: sunucuda 'coaches.is_admin' kolonu henüz yok (migration 20261219180000 bekleniyor)."
              : `yönetici rolü değiştirilemedi: ${
                  rol.error || "bilinmeyen hata"
                }`;
        }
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
      if (rolUyarisi) {
        onFeedback(`${editForm.full_name.trim()} güncellendi, ancak ${rolUyarisi}`);
      }
      onFeedback(`${editForm.full_name.trim()} güncellendi.`);
      setEditingId(null);
      await sonraYenile();
    } finally {
      setSavingEdit(false);
    }
  }

  async function toggleCoachActive(c: Coach) {
    const next = c.is_active === false;
    // K1 → /api/admin/record: tek kolon update, hedef filtre.id'de.
    const res = await adminYaz({
      table: "coaches",
      islem: "update",
      veri: { is_active: next },
      filtre: { id: c.id },
    });
    if (!res.ok) {
      onFeedback("Durum değiştirilemedi: " + res.error);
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
    await sonraYenile();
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

    // K1 → /api/admin/record: optimistik seçim ancak sunucu onayıyla kalır.
    const res = await adminYaz({
      table: "coaches",
      islem: "update",
      veri: { assigned_groups: groups },
      filtre: { id: coach.id },
    });
    if (!res.ok) {
      setOptimisticGroups((prev) => {
        const copy = { ...prev };
        delete copy[coach.id];
        return copy;
      });
      onFeedback("Grup güncellenemedi: " + res.error);
      return;
    }
    await onLogActivity(
      "Antrenör / Temsilci Grubu",
      `${coach.full_name} grubu "${groups.join(", ")}" yapıldı.`
    );
    await sonraYenile();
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

    // K1 → /api/admin/record: `pin` KANIT kolonudur, uçtan YAZILAMAZ (ve
    // artık boştur: giriş doğrulaması coach_credentials.pin_hash'tan yapılır,
    // coaches.pin yalnız eski panel gösterimi). Şifre aşağıda kasa ucuna
    // (/api/admin/coach-pin → set_coach_pin_rpc) verilir — böylece yeni
    // antrenör gerçekten giriş yapabilir olur.
    const kayit = await adminYaz({
      table: "coaches",
      islem: "insert",
      veri: {
        full_name: newCoach.full_name.trim(),
        coach_code: code,
        phone: newCoach.phone.trim() || null,
        assigned_groups: groupsToSave,
        is_active: true,
      },
    });
    if (!kayit.ok) {
      onFeedback("Antrenör eklenemedi: " + (kayit.error || "bilinmeyen hata"));
      return;
    }
    // K1: uç insert satırı DÖNDÜRMEZ → iş anahtarı (coach_code, giriş kodu
    // olduğu için benzersiz kullanılır) ile yeniden okunur ve şifre kasa
    // ucundan atanır. K2 §c: bu anon yeniden okuma artık uçtan
    // (antrenorIdBul → GET /api/admin/coaches).
    const yeniKocId = await antrenorIdBul(code);
    const sifreSonuc = yeniKocId
      ? await antrenorSifreYaz(yeniKocId, sifre)
      : { ok: false as const, error: "yeni kayıt yeniden okunamadı" };
    if (!sifreSonuc.ok) {
      onFeedback(
        `${newCoach.full_name} eklendi, ancak şifresi atanamadı (${
          sifreSonuc.error || "?"
        }) — "Düzenle" ile şifre verin. Kod: ${code}, Kapsam: ${groupsToSave.join(", ")}.`
      );
    } else {
      onFeedback(
        `${newCoach.full_name} eklendi (Kod: ${code}, Şifre: ${sifre}, Kapsam: ${groupsToSave.join(
          ", "
        )}). Şifreyi antrenörle paylaşın.`
      );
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
    await sonraYenile();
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

    // K1 → /api/admin/record: tek satır silme, hedef filtre.id.
    const res = await adminYaz({
      table: "coaches",
      islem: "delete",
      filtre: { id: coach.id },
    });
    if (!res.ok) {
      setDeletedIds((prev) => prev.filter((id) => id !== coach.id));
      onFeedback("Silme hatası, geri alındı: " + (res.error || "bilinmeyen hata"));
      return;
    }

    await onLogActivity("Antrenör Silme", `${coach.full_name} silindi.`);
    await sonraYenile();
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