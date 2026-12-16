"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import {
  AGE_GROUPS,
  Coach,
  MATCH_FIELDS,
  Player,
  TaskAssignment,
  UserRole,
} from "@/types/club";
import { buildSympatheticMatchMessage, sendPushViaApi } from "@/lib/club-utils";
import { ikbalMacMi } from "@/lib/ikbal-mac";
import { resolveTeamLogoUrl } from "@/lib/team-logo-matcher";
import { useOnay } from "@/components/ui/OnayDialog";
import { EASE, SPRING } from "@/lib/motion";

/**
 * Görev MAÇ mı? Corumfit senkronu task_type="maç" yazar; elle eklenen
 * "mac"/"match" ve boş (eski) kayıtlar da maç sayılır.
 */
function macGoreviMi(taskType?: string | null): boolean {
  const norm = (taskType || "mac").trim().toLocaleLowerCase("tr-TR");
  return norm === "mac" || norm === "maç" || norm === "match";
}

const supabase = createClient();
const DEFAULT_FIXTURE_URL = "https://corumfit.org/index.asp?id=fikstur";

type ExtendedPushResult = Awaited<ReturnType<typeof sendPushViaApi>> & {
  total?: number;
  failed?: number;
  rejected?: number;
  uyari?: string;
};

function formatPushSummary(pushRes: ExtendedPushResult): string {
  const totalPart =
    typeof pushRes.total === "number" ? `/${pushRes.total} cihaz` : " cihaz";
  const parts = [`${pushRes.sentCount}${totalPart}`];
  if (typeof pushRes.failed === "number" && pushRes.failed > 0) {
    parts.push(`${pushRes.failed} başarısız`);
  }
  if (typeof pushRes.rejected === "number" && pushRes.rejected > 0) {
    parts.push(`${pushRes.rejected} reddedildi`);
  }
  const warningText = pushRes.uyari ? ` Uyarı: ${pushRes.uyari}` : "";
  return `${parts.join(" · ")}.${warningText}`;
}

function formatDisplayDate(raw?: string | null): string {
  if (!raw) return "";
  const clean = String(raw).trim().slice(0, 10);
  const parts = clean.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }
  return clean;
}

function isTaskUpcoming(task: TaskAssignment, nowMs: number): boolean {
  if (!task.event_date) return false;
  const datePart = String(task.event_date).trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);

  const timeStr = String(task.match_time || "").trim();
  const timeMatch = /^(\d{1,2}):(\d{2})/.exec(timeStr);

  if (timeMatch) {
    const hours = Number(timeMatch[1]);
    const minutes = Number(timeMatch[2]);
    const eventDt = new Date(year, month, day, hours, minutes, 59, 999);
    if (!Number.isNaN(eventDt.getTime())) {
      return eventDt.getTime() >= nowMs;
    }
  }

  const endOfDay = new Date(year, month, day, 23, 59, 59, 999);
  if (Number.isNaN(endOfDay.getTime())) return false;
  return endOfDay.getTime() >= nowMs;
}

function buildMapsUrl(location?: string | null): string {
  const q = (location || "Nazmi Avluca Spor Tesisi Çorum").trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    q
  )}`;
}

function parseSidesFromTitle(title?: string | null): {
  left: string | null;
  right: string | null;
} {
  if (!title) return { left: null, right: null };
  const parts = title
    .split(/\s*(?:\bvs\.?\b|[-–—])\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return { left: parts[0], right: parts[1] };
  }
  return { left: title.trim(), right: null };
}

function TeamLogoBox({ teamName }: { teamName?: string | null }) {
  const logoUrl = resolveTeamLogoUrl(teamName);
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={teamName || "Takım Logosu"}
        className="w-7 h-7 rounded-lg object-contain bg-white border border-[var(--border-subtle)] p-0.5 shrink-0"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="w-7 h-7 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] inline-block shrink-0"
    />
  );
}

interface TasksTabProps {
  role: UserRole;
  adminName: string;
  activeCoach: Coach | null;
  players: Player[];
  tasks: TaskAssignment[];
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
  onRefreshTasks: () => Promise<void>;
}

export function TasksTab({
  role,
  adminName,
  activeCoach,
  players,
  tasks,
  onFeedback,
  onLogActivity,
  onRefreshTasks,
}: TasksTabProps) {
  const { onay } = useOnay();
  const azaltilmis = useReducedMotion();

  const [addTaskTabOpen, setAddTaskTabOpen] = useState(false);

  const [homeTeam, setHomeTeam] = useState("Çorum İkbal Spor");
  const [awayTeam, setAwayTeam] = useState("");
  const [newTask, setNewTask] = useState({
    title: "",
    task_type: "mac",
    age_group: "Minikler",
    event_date: "",
    match_time: "14:00",
    field_choice: "Nazmi Avluca Spor Tesisi",
    custom_location: "",
    has_shuttle: true,
    squad_player_ids: [] as string[],
    notes: "",
  });

  const [corumfitUrl, setCorumfitUrl] = useState(DEFAULT_FIXTURE_URL);
  const [corumfitHtml, setCorumfitHtml] = useState("");
  const [onlyIkbal, setOnlyIkbal] = useState(true);
  const [syncingCorumfit, setSyncingCorumfit] = useState(false);
  const [savingTask, setSavingTask] = useState(false);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [nowMs, setNowMs] = useState<number>(0);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    home_team: "",
    away_team: "",
    event_date: "",
    match_time: "14:00",
    location: "",
  });
  const [savingEdit, setSavingEdit] = useState(false);

  const [matchWaPreview, setMatchWaPreview] = useState<{
    message: string;
    targets: Player[];
  } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // Corumfit senkronu lig genelinin TÜM maçlarını yazar (~374); bu sekme
  // yalnız KULÜBÜMÜZÜN maçlarını + etkinlik/görev kayıtlarını listeler
  // (~50). Puan durumu bu listeyi kullanmaz, lig geneliyle hesaplanmaya
  // devam eder (fikstur sayfası).
  const visibleTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          !deletedIds.includes(t.id) &&
          (!macGoreviMi(t.task_type) || ikbalMacMi(t))
      ),
    [tasks, deletedIds]
  );

  const { upcomingTasks, pastTasks } = useMemo(() => {
    if (!nowMs) {
      return { upcomingTasks: visibleTasks, pastTasks: [] as TaskAssignment[] };
    }
    return {
      upcomingTasks: visibleTasks.filter((t) => isTaskUpcoming(t, nowMs)),
      pastTasks: visibleTasks.filter((t) => !isTaskUpcoming(t, nowMs)),
    };
  }, [visibleTasks, nowMs]);

  async function handleSyncCorumfit() {
    setSyncingCorumfit(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      let token = sessionData.session?.access_token;

      if (!token) {
        const { data: refreshed } = await supabase.auth.refreshSession();
        token = refreshed.session?.access_token;
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      try {
        const rawCoach = localStorage.getItem("ikbal_coach");
        if (rawCoach) {
          const parsedCoach = JSON.parse(rawCoach) as { staffToken?: string };
          if (parsedCoach?.staffToken) {
            headers["x-staff-session"] = parsedCoach.staffToken;
          }
        }
      } catch {
        // yoksay
      }

      const res = await fetch("/api/sync-corumfit-matches", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          url: corumfitUrl.trim() || DEFAULT_FIXTURE_URL,
          html: corumfitHtml.trim() ? corumfitHtml : undefined,
          allLeagues: true,
          onlyIkbal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        // 401 = ne ikbal_staff çerezi (12 saat) ne Bearer ne x-staff-session vardı.
        onFeedback(
          res.status === 401
            ? "Corumfit senkronizasyonu başarısız: Oturum süresi dolmuş. Sayfayı yenileyip yönetim paneline tekrar giriş yaptıktan sonra bir kez daha dene."
            : `Corumfit senkronizasyonu başarısız: ${
                data.error || `HTTP ${res.status}`
              }`
        );
        return;
      }

      const mesaj =
        typeof data.message === "string" && data.message.trim()
          ? data.message
          : `Corumfit tarandı: ${data.found ?? 0} maç bulundu, ${
              data.insertedCount ?? 0
            } yeni maç eklendi, ${data.updated ?? 0} skor güncellendi.`;

      await onLogActivity("Corumfit Maç Senkronizasyonu", mesaj);
      await onRefreshTasks();
      onFeedback(mesaj);
    } catch (err) {
      onFeedback(
        `Senkronizasyon hatası: ${
          err instanceof Error ? err.message : "Bilinmeyen hata"
        }`
      );
    } finally {
      setSyncingCorumfit(false);
    }
  }

  async function addTask(e: React.FormEvent) {
    e.preventDefault();
    if (savingTask) return;

    const computedTitle =
      newTask.task_type === "mac"
        ? `${homeTeam.trim()} - ${awayTeam.trim()}`.replace(
            /^\s*-\s*|\s*-\s*$/g,
            ""
          )
        : newTask.title.trim();
    if (!computedTitle) {
      onFeedback("Lütfen maç takımlarını veya etkinlik başlığını girin.");
      return;
    }

    setSavingTask(true);
    try {
      const finalLocation =
        newTask.field_choice === "Diğer"
          ? newTask.custom_location.trim() || "Özel Saha"
          : newTask.field_choice;
      const mapsLink = buildMapsUrl(finalLocation);
      const cleanDate = newTask.event_date.slice(0, 10);
      const squadIds =
        newTask.squad_player_ids.length > 0
          ? newTask.squad_player_ids
          : players
              .filter((p) => p.age_group === newTask.age_group)
              .map((p) => p.id);

      const { error } = await supabase.from("tasks_assignments").insert({
        title: computedTitle,
        task_type: newTask.task_type,
        age_group: newTask.age_group,
        event_date: cleanDate,
        match_time: newTask.match_time,
        has_shuttle: newTask.has_shuttle,
        squad_player_ids: squadIds,
        location: finalLocation,
        notes: newTask.notes || null,
      });

      if (error) {
        onFeedback("Maç eklenemedi: " + error.message);
        return;
      }

      const formattedDate = formatDisplayDate(cleanDate);
      const baseMsg = buildSympatheticMatchMessage({
        title: computedTitle,
        event_date: formattedDate,
        match_time: newTask.match_time,
        location: finalLocation,
        has_shuttle: newTask.has_shuttle,
        age_group: newTask.age_group,
      });
      const msg = `${baseMsg}\nKonum Haritası: ${mapsLink}`;

      const taskCombined = `MAÇ / ETKİNLİK BİLGİLENDİRMESİ: ${computedTitle} (${newTask.age_group})\n${msg}`;
      await supabase.from("club_messages").insert({
        body: taskCombined,
        message_text: taskCombined,
        age_group: newTask.age_group || "Tümü",
        sender_name:
          role === "coach" && activeCoach
            ? `Antrenör ${activeCoach.full_name}`
            : adminName || "Yönetici",
        created_at: new Date().toISOString(),
      });

      const pushRes = (await sendPushViaApi(
        ["Tümü"],
        `Yeni Maç / Etkinlik: ${computedTitle}`,
        `${formattedDate} ${newTask.match_time} • ${newTask.age_group} • ${finalLocation}`
      )) as ExtendedPushResult;

      await onLogActivity(
        "Maç Ekleme",
        `${computedTitle} (${newTask.age_group}) — ${formattedDate} ${finalLocation}`
      );
      setMatchWaPreview({
        message: msg,
        targets: players,
      });
      if (pushRes.error) {
        onFeedback(
          `Maç kaydedildi; ancak bildirim gönderilemedi: ${pushRes.error}`
        );
      } else {
        onFeedback(
          `Maç ve harita bağlantısı kaydedildi; oyunculara bildirim: ${formatPushSummary(pushRes)}`
        );
      }
      setNewTask({
        title: "",
        task_type: "mac",
        age_group: "Minikler",
        event_date: "",
        match_time: "14:00",
        field_choice: "Nazmi Avluca Spor Tesisi",
        custom_location: "",
        has_shuttle: true,
        squad_player_ids: [],
        notes: "",
      });
      await onRefreshTasks();
    } finally {
      setSavingTask(false);
    }
  }

  function startEdit(t: TaskAssignment) {
    const sides = parseSidesFromTitle(t.title);
    setEditingId(t.id);
    setEditForm({
      home_team: sides.left || "",
      away_team: sides.right || "",
      event_date: (t.event_date || "").slice(0, 10),
      match_time: (t.match_time || "14:00").slice(0, 5),
      location: t.location || "",
    });
  }

  async function saveEdit(t: TaskAssignment) {
    if (savingEdit) return;
    const cleanDate = editForm.event_date.slice(0, 10);
    if (!cleanDate) {
      onFeedback("Düzenleme için geçerli bir tarih gerekli.");
      return;
    }
    setSavingEdit(true);
    try {
      const isMatch = macGoreviMi(t.task_type);
      const newTitle = isMatch
        ? `${editForm.home_team.trim()} - ${editForm.away_team.trim()}`
            .replace(/^\s*-\s*|\s*-\s*$/g, "")
            .trim() || t.title
        : editForm.home_team.trim() || t.title;

      const patch: Record<string, unknown> = {
        title: newTitle,
        event_date: cleanDate,
        match_time: editForm.match_time,
        location: editForm.location.trim() || null,
      };
      if (isMatch) {
        patch.home_team = editForm.home_team.trim() || null;
        patch.away_team = editForm.away_team.trim() || null;
        patch.week_reminder_sent_at = null;
        patch.day_before_reminder_sent_at = null;
      }

      const { error } = await supabase
        .from("tasks_assignments")
        .update(patch)
        .eq("id", t.id);

      if (error) {
        onFeedback("Kayıt güncellenemedi: " + error.message);
        return;
      }

      onFeedback(
        `"${newTitle}" güncellendi: ${formatDisplayDate(cleanDate)} ${
          editForm.match_time
        } • ${editForm.location || "yer belirtilmedi"} (hatırlatma zamanlayıcısı yeni tarihe göre kurgulandı).`
      );
      await onLogActivity(
        "Maç / Etkinlik Düzenleme",
        `"${t.title}" → "${newTitle}" (${formatDisplayDate(cleanDate)} ${
          editForm.match_time
        } • ${editForm.location || "-"})`
      );
      setEditingId(null);
      await onRefreshTasks();
    } finally {
      setSavingEdit(false);
    }
  }

  async function deleteTask(task: TaskAssignment) {
    if (
      !(await onay(`"${task.title}" kaydını silmek istediğinize emin misiniz?`, {
        baslik: "Kaydı Sil",
        olumluMetin: "Evet, Sil",
      }))
    )
      return;

    setDeletedIds((prev) => [...prev, task.id]);
    onFeedback(`"${task.title}" silindi.`);

    const { error } = await supabase
      .from("tasks_assignments")
      .delete()
      .eq("id", task.id);

    if (error) {
      setDeletedIds((prev) => prev.filter((id) => id !== task.id));
      onFeedback("Kayıt silinemedi, geri alındı: " + error.message);
      return;
    }

    await onLogActivity(
      "Maç / Etkinlik Silme",
      `"${task.title}" (${task.age_group}, ${formatDisplayDate(task.event_date)}) silindi.`
    );
    await onRefreshTasks();
    setDeletedIds((prev) => prev.filter((id) => id !== task.id));
  }

  async function sendOneDayBeforeReminder(t: TaskAssignment) {
    const mapsLink = buildMapsUrl(t.location);
    const formattedDate = formatDisplayDate(t.event_date);
    const baseMsg = buildSympatheticMatchMessage({
      title: t.title,
      event_date: formattedDate,
      match_time: t.match_time || "14:00",
      location: t.location,
      has_shuttle: t.has_shuttle ?? true,
      age_group: t.age_group,
    });
    const msg = `${baseMsg}\nKonum Haritası: ${mapsLink}`;

    const remCombined = `YARIN MAÇ VAR: ${t.title}\n${msg}`;
    await supabase.from("club_messages").insert({
      body: remCombined,
      message_text: remCombined,
      age_group: t.age_group || "Tümü",
      sender_name: "Maç Hatırlatma",
      created_at: new Date().toISOString(),
    });
    const pushRes = (await sendPushViaApi(
      ["Tümü"],
      `YARIN MAÇ VAR: ${t.title}`,
      `${formattedDate} ${t.match_time || "14:00"} • ${t.age_group} • ${t.location}`
    )) as ExtendedPushResult;
    await onLogActivity(
      "Maç Hatırlatma",
      `${t.title} (${t.age_group}) için tüm oyunculara hatırlatma gönderildi.`
    );

    try {
      await supabase
        .from("tasks_assignments")
        .update({ day_before_reminder_sent_at: new Date().toISOString() })
        .eq("id", t.id);
    } catch {
      // yoksay
    }

    setMatchWaPreview({
      message: msg,
      targets: players,
    });
    if (pushRes.error) {
      onFeedback(
        `Hatırlatma kaydedildi; ancak bildirim gönderilemedi: ${pushRes.error}`
      );
    } else {
      onFeedback(
        `Hatırlatma bildirimi tüm oyunculara gönderildi: ${formatPushSummary(pushRes)}`
      );
    }
  }

  return (
    <div className="space-y-6 text-[var(--text-primary)] tabular-nums">
      <div className="k-artik p-5 sm:p-6 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="k-koz text-[10px] block">OTOMATİK FİKSTÜR</span>
            <h2 className="k-posta text-lg text-[var(--text-primary)]">
              Corumfit Maç Senkronizasyon Ajanı
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Sitedeki <strong>tüm ligleri</strong> (Süper Amatör, 1. Amatör,
              U19–U14) ve <strong>her iki yarıyı</strong> (çift ayaklı fikstür:
              ilk yarı + rövanş haftaları) hafta hafta tarar;{" "}
              {onlyIkbal ? (
                <>
                  yalnız <strong>İkbal Spor</strong> maçlarını
                </>
              ) : (
                <>
                  ligdeki <strong>tüm takımların</strong> maçlarını
                </>
              )}{" "}
              çift kayıt yapmadan ekler, sonuçlananların skorunu günceller.
              Çekilen maçlar için <strong>anlık bildirim gitmez</strong> —
              hatırlatmalar otomatiktir: maç haftasının ilk günü
              18:00&apos;de hafta özeti, maçtan 1 gün önce 18:00&apos;de
              &quot;Yarın Maç Var&quot; bildirimi.
            </p>
          </div>
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            disabled={syncingCorumfit}
            onClick={handleSyncCorumfit}
            className="k-buton k-buton--lacivert shrink-0"
          >
            {syncingCorumfit
              ? "Taranıyor..."
              : onlyIkbal
              ? "İkbal Spor Maçlarını Çek"
              : "Tüm Lig Maçlarını Çek"}
          </motion.button>
        </div>

        <input
          type="url"
          value={corumfitUrl}
          onChange={(e) => setCorumfitUrl(e.target.value)}
          placeholder={DEFAULT_FIXTURE_URL}
          className="k-alan text-xs sm:text-sm"
        />

        <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--text-primary)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={onlyIkbal}
            onChange={(e) => setOnlyIkbal(e.target.checked)}
            className="accent-[var(--brand-navy)]"
          />
          Yalnızca Çorum İkbal Spor maçlarını ekle (işareti kaldırırsan tüm lig
          maçları eklenir)
        </label>

        <details className="text-xs text-[var(--text-secondary)]">
          <summary className="cursor-pointer font-extrabold text-[var(--brand-ink)]">
            Site sunucudan doğrudan çekilemezse sayfa HTML kaynağını buraya
            yapıştır
          </summary>
          <textarea
            rows={3}
            value={corumfitHtml}
            onChange={(e) => setCorumfitHtml(e.target.value)}
            placeholder="İsteğe bağlı: Corumfit sayfasının HTML kodu..."
            className="mt-2 k-alan text-xs font-mono"
          />
        </details>
      </div>

      <div className="k-artik !border-l-4 !border-l-[var(--brand-red)] p-5 sm:p-6">
        <button
          type="button"
          aria-expanded={addTaskTabOpen}
          onClick={() => setAddTaskTabOpen((prev) => !prev)}
          className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="space-y-0.5">
            <span className="k-koz text-[10px] !text-[var(--brand-red)] block">
              TAKVİM KAYDI • SEKMELİ FORM
            </span>
            <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
              Yeni Maç / Etkinlik Ekle
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {addTaskTabOpen
                ? "Sekme açık — maç veya etkinlik bilgilerini girip kaydedebilirsiniz."
                : "Yeni maç veya etkinlik ekleme formunu açmak için kutuya tıklayın."}
            </p>
          </div>
          <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-[var(--brand-navy)] text-white text-xs font-black shrink-0 self-start sm:self-center">
            <span className="w-2 h-2 rounded-full bg-amber-300" />
            {addTaskTabOpen ? "Sekmeyi Kapat" : "Form Sekmesini Aç"}
          </span>
        </button>

        <AnimatePresence initial={false}>
          {addTaskTabOpen && (
            <motion.form
              onSubmit={addTask}
              initial={
                azaltilmis ? false : { opacity: 0, height: 0, marginTop: 0 }
              }
              animate={{ opacity: 1, height: "auto", marginTop: 16 }}
              exit={
                azaltilmis
                  ? undefined
                  : { opacity: 0, height: 0, marginTop: 0 }
              }
              transition={SPRING.yumusak}
              className="overflow-hidden space-y-4 pt-4 border-t border-[var(--border-subtle)]"
            >
              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                {newTask.task_type === "mac" ? (
                  <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <input
                        required
                        placeholder="Ev Sahibi Takım"
                        value={homeTeam}
                        onChange={(e) => setHomeTeam(e.target.value)}
                        className="k-alan font-bold"
                      />
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--brand-ink)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={homeTeam.trim() === "Çorum İkbal Spor"}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setHomeTeam("Çorum İkbal Spor");
                              if (awayTeam.trim() === "Çorum İkbal Spor")
                                setAwayTeam("");
                            } else if (homeTeam.trim() === "Çorum İkbal Spor") {
                              setHomeTeam("");
                            }
                          }}
                          className="accent-[var(--brand-navy)]"
                        />
                        Çorum İkbal Spor
                      </label>
                    </div>
                    <div className="space-y-1">
                      <input
                        required
                        placeholder="Deplasman Takım"
                        value={awayTeam}
                        onChange={(e) => setAwayTeam(e.target.value)}
                        className="k-alan font-bold"
                      />
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--brand-red)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={awayTeam.trim() === "Çorum İkbal Spor"}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setAwayTeam("Çorum İkbal Spor");
                              if (homeTeam.trim() === "Çorum İkbal Spor")
                                setHomeTeam("");
                            } else if (awayTeam.trim() === "Çorum İkbal Spor") {
                              setAwayTeam("");
                            }
                          }}
                          className="accent-[var(--brand-red)]"
                        />
                        Çorum İkbal Spor
                      </label>
                    </div>
                  </div>
                ) : (
                  <input
                    required
                    placeholder="Etkinlik Başlığı"
                    value={newTask.title}
                    onChange={(e) =>
                      setNewTask({ ...newTask, title: e.target.value })
                    }
                    className="k-alan font-bold md:col-span-2"
                  />
                )}
                <select
                  value={newTask.task_type}
                  onChange={(e) =>
                    setNewTask({ ...newTask, task_type: e.target.value })
                  }
                  className="k-alan font-bold"
                >
                  <option value="mac">Maç</option>
                  <option value="etkinlik">Etkinlik</option>
                </select>
                <select
                  value={newTask.age_group}
                  onChange={(e) =>
                    setNewTask({ ...newTask, age_group: e.target.value })
                  }
                  className="k-alan font-bold"
                >
                  {AGE_GROUPS.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    required
                    value={newTask.event_date}
                    onChange={(e) =>
                      setNewTask({ ...newTask, event_date: e.target.value })
                    }
                    className="k-alan !px-2 text-xs font-bold"
                  />
                  <input
                    type="time"
                    required
                    value={newTask.match_time}
                    onChange={(e) =>
                      setNewTask({ ...newTask, match_time: e.target.value })
                    }
                    className="k-alan !px-2 text-xs font-bold text-center"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
                <select
                  value={newTask.field_choice}
                  onChange={(e) =>
                    setNewTask({ ...newTask, field_choice: e.target.value })
                  }
                  className="k-alan font-bold"
                >
                  {MATCH_FIELDS.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>

                {newTask.field_choice === "Diğer" && (
                  <input
                    required
                    placeholder="Konum / saha adını veya adresini yazın..."
                    value={newTask.custom_location}
                    onChange={(e) =>
                      setNewTask({
                        ...newTask,
                        custom_location: e.target.value,
                      })
                    }
                    className="k-alan font-semibold"
                  />
                )}

                <label className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[var(--text-primary)] bg-[var(--bg-subtle)] p-2.5 rounded-xl border border-[var(--border-subtle)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newTask.has_shuttle}
                    onChange={(e) =>
                      setNewTask({
                        ...newTask,
                        has_shuttle: e.target.checked,
                      })
                    }
                    className="accent-[var(--brand-navy)]"
                  />
                  {newTask.has_shuttle
                    ? "Servis Var (2 saat önce Nazmi Avluca'da)"
                    : "Servis Yok (1 saat önce maç sahasında)"}
                </label>
              </div>

              <div className="text-xs text-[var(--text-secondary)] flex items-center gap-2">
                <span>Otomatik Harita Bağlantısı:</span>
                <a
                  href={buildMapsUrl(
                    newTask.field_choice === "Diğer"
                      ? newTask.custom_location || "Çorum"
                      : newTask.field_choice
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="k-altcizgi text-[var(--brand-ink)] font-extrabold"
                >
                  Google Maps&apos;te Önizle →
                </a>
              </div>

              <motion.button
                whileTap={{ scale: 0.98 }}
                type="submit"
                disabled={savingTask}
                className="k-buton k-buton--kirmizi !px-6 !py-3"
              >
                {savingTask
                  ? "Kaydediliyor..."
                  : "Maçı / Etkinliği Kaydet & Tüm Oyunculara Bildirim Gönder"}
              </motion.button>
            </motion.form>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {matchWaPreview && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE.yumusak }}
            className="k-artik bg-[var(--status-success-bg)]/60 border-[var(--status-success-text)]/30 p-5 space-y-3"
          >
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h3 className="font-extrabold text-sm text-[var(--status-success-text)]">
                Maç / Etkinlik WhatsApp Mesajı
              </h3>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  matchWaPreview.message
                )}`}
                target="_blank"
                rel="noreferrer"
                className="k-buton !bg-emerald-600 hover:!bg-emerald-700 !text-white !py-2 !px-4 !text-xs"
              >
                WhatsApp Grubunda Paylaş
              </a>
            </div>
            <pre className="text-xs bg-[var(--bg-surface)] p-3.5 rounded-xl border border-[var(--border-subtle)] whitespace-pre-wrap text-[var(--text-primary)]">
              {matchWaPreview.message}
            </pre>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="k-artik p-5 sm:p-6 space-y-4">
        <div className="space-y-0.5">
          <span className="k-koz text-[10px] block">GÜNCEL PROGRAM</span>
          <h3 className="k-posta text-lg text-[var(--text-primary)]">
            Yaklaşan Maçlar &amp; Etkinlikler ({upcomingTasks.length})
          </h3>
        </div>
        {upcomingTasks.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Yaklaşan kayıt yok.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            <AnimatePresence initial={false}>
              {upcomingTasks.map((t) => {
                const { left, right } = parseSidesFromTitle(t.title);
                return (
                  <motion.div
                    layout
                    key={t.id}
                    initial={azaltilmis ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={SPRING.yumusak}
                    className="py-3.5 first:pt-0 last:pb-0 text-sm space-y-2.5"
                  >
                    <div className="flex flex-wrap justify-between items-center gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <TeamLogoBox teamName={left} />
                          <strong className="text-[var(--text-primary)]">
                            {t.title}
                          </strong>
                          {right && <TeamLogoBox teamName={right} />}
                          <span className="k-etiket k-etiket--lacivert">
                            {t.age_group}
                          </span>
                          <span className="text-xs font-extrabold text-[var(--brand-red)]">
                            {formatDisplayDate(t.event_date)}
                            {t.match_time ? ` • ${t.match_time}` : ""}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                          <span>Yer: {t.location || "Konum belirtilmedi"}</span>
                          {t.location && (
                            <a
                              href={buildMapsUrl(t.location)}
                              target="_blank"
                              rel="noreferrer"
                              className="k-altcizgi text-[var(--brand-ink)] font-extrabold"
                            >
                              Haritada Aç
                            </a>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <motion.button
                          whileTap={{ scale: 0.96 }}
                          type="button"
                          onClick={() => sendOneDayBeforeReminder(t)}
                          className="k-buton !bg-emerald-600 hover:!bg-emerald-700 !text-white !py-1.5 !px-3 !text-xs"
                        >
                          Bildirim &amp; WP Gönder
                        </motion.button>
                        <button
                          type="button"
                          onClick={() =>
                            editingId === t.id ? setEditingId(null) : startEdit(t)
                          }
                          className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-xs"
                        >
                          {editingId === t.id ? "Kapat" : "Düzenle"}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTask(t)}
                          className="px-3 py-1.5 rounded-xl bg-[var(--status-danger-bg)] hover:opacity-85 text-[var(--status-danger-text)] text-xs font-extrabold cursor-pointer transition"
                        >
                          Sil
                        </button>
                      </div>
                    </div>

                    <AnimatePresence initial={false}>
                      {editingId === t.id && (
                        <motion.div
                          initial={azaltilmis ? false : { height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={azaltilmis ? undefined : { height: 0, opacity: 0 }}
                          transition={{ duration: 0.25, ease: EASE.yumusak }}
                          className="overflow-hidden"
                        >
                          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--brand-navy)]/40 p-3.5 space-y-2.5">
                            <span className="k-koz text-[10px] block">
                              DÜZENLE — Tarih • Saat • Yer{" "}
                              {t.task_type === "mac" ? "• Takımlar" : "• Başlık"}
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="date"
                                value={editForm.event_date}
                                onChange={(e) =>
                                  setEditForm({
                                    ...editForm,
                                    event_date: e.target.value,
                                  })
                                }
                                className="k-alan !py-2 text-xs font-bold"
                              />
                              <input
                                type="time"
                                value={editForm.match_time}
                                onChange={(e) =>
                                  setEditForm({
                                    ...editForm,
                                    match_time: e.target.value,
                                  })
                                }
                                className="k-alan !py-2 text-xs font-bold text-center"
                              />
                            </div>
                            <input
                              type="text"
                              placeholder="Saha / Yer (örn: Nazmi Avluca Spor Tesisi)"
                              value={editForm.location}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  location: e.target.value,
                                })
                              }
                              className="k-alan !py-2 text-xs font-semibold"
                            />
                            {t.task_type === "mac" ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  placeholder="Ev Sahibi"
                                  value={editForm.home_team}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      home_team: e.target.value,
                                    })
                                  }
                                  className="k-alan !py-2 text-xs font-bold"
                                />
                                <input
                                  type="text"
                                  placeholder="Deplasman"
                                  value={editForm.away_team}
                                  onChange={(e) =>
                                    setEditForm({
                                      ...editForm,
                                      away_team: e.target.value,
                                    })
                                  }
                                  className="k-alan !py-2 text-xs font-bold"
                                />
                              </div>
                            ) : (
                              <input
                                type="text"
                                placeholder="Etkinlik Başlığı"
                                value={editForm.home_team}
                                onChange={(e) =>
                                  setEditForm({
                                    ...editForm,
                                    home_team: e.target.value,
                                  })
                                }
                                className="k-alan !py-2 text-xs font-bold"
                              />
                            )}
                            <div className="flex flex-wrap gap-2 pt-0.5">
                              <motion.button
                                whileTap={{ scale: 0.97 }}
                                type="button"
                                disabled={savingEdit}
                                onClick={() => void saveEdit(t)}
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
        )}
      </div>

      {pastTasks.length > 0 && (
        <div className="k-artik bg-[var(--bg-subtle)] p-5 space-y-2.5">
          <h3 className="k-koz text-[10px]">
            Geçmiş Maçlar &amp; Etkinlikler ({pastTasks.length})
          </h3>
          {pastTasks.slice(0, 20).map((t) => {
            const { left, right } = parseSidesFromTitle(t.title);
            return (
              <div
                key={t.id}
                className="border-b border-[var(--border-subtle)] last:border-b-0 pb-2 last:pb-0 text-xs text-[var(--text-secondary)] flex flex-wrap justify-between items-center gap-2"
              >
                <span className="inline-flex items-center gap-2 flex-wrap">
                  <TeamLogoBox teamName={left} />
                  <strong className="text-[var(--text-primary)]">
                    {t.title}
                  </strong>
                  {right && <TeamLogoBox teamName={right} />}
                  <span>
                    ({t.age_group}) — {t.location || "-"}
                  </span>
                </span>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold">
                    {formatDisplayDate(t.event_date)}
                    {t.match_time ? ` ${t.match_time}` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => deleteTask(t)}
                    className="text-[var(--brand-red)] hover:underline font-extrabold cursor-pointer"
                  >
                    Sil
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}