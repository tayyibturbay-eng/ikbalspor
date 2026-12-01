"use client";

import React, { useState } from "react";
import Link from "next/link";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";

export default function KayitPage() {
  const [fullName, setFullName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [parentName, setParentName] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [kvkkApproved, setKvkkApproved] = useState(false);
  const [consentApproved, setConsentApproved] = useState(false);
  const [guardianApproved, setGuardianApproved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    if (!kvkkApproved || !consentApproved || !guardianApproved) {
      setFeedback({
        type: "err",
        text: "Lütfen zorunlu KVKK ve başvuru onay kutularını işaretleyin.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/membership-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          birth_date: birthDate.trim() || null,
          parent_name: parentName.trim() || null,
          parent_phone: parentPhone.trim(),
          notes: notes.trim() || null,
          kvkk_approved: kvkkApproved,
          consent_approved: consentApproved,
          guardian_approved: guardianApproved,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok) {
        setFeedback({
          type: "err",
          text: data?.error || "Ön kayıt gönderilemedi.",
        });
        return;
      }

      setFeedback({
        type: "ok",
        text: "Ön kayıt başvurunuz alındı. Kulüp yönetimimiz dönüş yapacaktır.",
      });
      setFullName("");
      setBirthDate("");
      setParentName("");
      setParentPhone("");
      setNotes("");
      setKvkkApproved(false);
      setConsentApproved(false);
      setGuardianApproved(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8 tabular-nums">
      <SayfaBasligi
        rozet="Sporcu & Veli Başvurusu"
        baslik="Kulüp Ön Kayıt Formu"
        aciklama="Altyapı ve yaş grubu başvurularını veli/yasal temsilci bilgileriyle birlikte kulüp yönetimine iletin."
      />

      <section className="k-artik p-6 sm:p-8 max-w-3xl mx-auto">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="k-koz text-[10px] block mb-1">
                Sporcu Ad Soyad *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="k-alan"
              />
            </div>
            <div>
              <label className="k-koz text-[10px] block mb-1">
                Doğum Tarihi *
              </label>
              <input
                type="date"
                required
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="k-alan"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="k-koz text-[10px] block mb-1">
                Veli / Yasal Temsilci *
              </label>
              <input
                type="text"
                required
                value={parentName}
                onChange={(e) => setParentName(e.target.value)}
                className="k-alan"
              />
            </div>
            <div>
              <label className="k-koz text-[10px] block mb-1">
                Telefon Numarası *
              </label>
              <input
                type="tel"
                required
                value={parentPhone}
                onChange={(e) => setParentPhone(e.target.value)}
                className="k-alan"
              />
            </div>
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-1">
              Mevki / Notlar
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="k-alan"
            />
          </div>

          <div className="space-y-2 text-xs rounded-2xl bg-[var(--bg-subtle)] p-4 border border-[var(--border-subtle)]">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={kvkkApproved}
                onChange={(e) => setKvkkApproved(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <Link
                  href="/gizlilik-politikasi"
                  className="underline font-extrabold text-[var(--brand-red)]"
                >
                  KVKK Aydınlatma Metni
                </Link>
                &apos;ni okudum ve kabul ediyorum. *
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={consentApproved}
                onChange={(e) => setConsentApproved(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Kişisel verilerimin kulüp kayıt süreçlerinde işlenmesine açık
                rıza veriyorum. *
              </span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={guardianApproved}
                onChange={(e) => setGuardianApproved(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Verilen bilgilerin doğruluğunu ve başvuru yetkimi beyan ederim. *
              </span>
            </label>
          </div>

          {feedback && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold ${
                feedback.type === "ok"
                  ? "k-etiket--basari"
                  : "k-etiket--tehlike"
              }`}
            >
              {feedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="k-buton k-buton--kirmizi"
          >
            {submitting ? "Gönderiliyor..." : "Başvuruyu Tamamla"}
          </button>
        </form>
      </section>
    </div>
  );
}