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
  const [commConsent, setCommConsent] = useState(false);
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
      const mergedNotes = [
        notes.trim(),
        commConsent ? "İletişim izni: Onaylandı" : null,
      ]
        .filter(Boolean)
        .join(" | ");

      const res = await fetch("/api/membership-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          birth_date: birthDate.trim() || null,
          parent_name: parentName.trim() || null,
          parent_phone: parentPhone.trim(),
          notes: mergedNotes || null,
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
      setCommConsent(false);
    } catch {
      // Ağ hatası (offline/erişilemez uç): user'ı sessiz bırakma — Hızlı
      // Ön Kayıt formundaki gibi görünür, şefkatli bir hata bırak.
      setFeedback({
        type: "err",
        text: "Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.",
      });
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

      <section className="k-artik p-6 sm:p-8 max-w-4xl mx-auto">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="kayit-sporcu" className="k-koz text-[10px] block mb-1">
                SPORCU AD SOYAD *
              </label>
              <input
                id="kayit-sporcu"
                type="text"
                required
                placeholder="Örn: Ahmet Yılmaz"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="k-alan"
              />
            </div>
            <div>
              <label htmlFor="kayit-veli" className="k-koz text-[10px] block mb-1">
                VELİ / YASAL TEMSİLCİ AD SOYAD *
              </label>
              <input
                id="kayit-veli"
                type="text"
                required
                placeholder="Örn: Mehmet Yılmaz"
                value={parentName}
                onChange={(e) => setParentName(e.target.value)}
                className="k-alan"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="kayit-dogum" className="k-koz text-[10px] block mb-1">
                DOĞUM TARİHİ *
              </label>
              <input
                id="kayit-dogum"
                type="date"
                required
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="k-alan"
              />
            </div>
            <div>
              <label htmlFor="kayit-telefon" className="k-koz text-[10px] block mb-1">
                TELEFON NUMARASI *
              </label>
              <input
                id="kayit-telefon"
                type="tel"
                required
                placeholder="05XX XXX XX XX"
                value={parentPhone}
                onChange={(e) => setParentPhone(e.target.value)}
                className="k-alan"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="kayit-not"
              className="k-koz text-[10px] block mb-1"
            >
              BAŞVURU NOTU / SPOR GEÇMİŞİ
            </label>
            <textarea
              id="kayit-not"
              rows={3}
              placeholder="Mevki, lisans durumu veya kulübe iletmek istediğiniz notlar..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="k-alan"
            />
          </div>

          <div className="space-y-3 rounded-2xl bg-[var(--bg-subtle)] p-4 border border-[var(--border-subtle)]">
            <div className="k-koz text-[10px]">
              KVKK AYDINLATMA METNİ &amp; YASAL BAŞVURU ONAYLARI
            </div>

            <div className="rounded-xl bg-[var(--bg-surface)] p-3.5 border border-[var(--border-subtle)] text-[11px] leading-relaxed text-[var(--text-secondary)] space-y-1">
              <div className="font-extrabold text-[var(--text-primary)]">
                6698 Sayılı Kişisel Verilerin Korunması Kanunu (KVKK) Aydınlatma Metni
              </div>
              <p>
                Veri sorumlusu Çorum İkbal Spor Kulübü tarafından; ön kayıt başvurusu kapsamında paylaşılan sporcu ve veli/yasal temsilci verileri, 6698 sayılı Kanun&apos;un 5. ve 6. maddelerine uygun olarak altyapı/takım yerleştirme, antrenman ve müsabaka organizasyonu, lisans/sağlık süreç bilgilendirmesi ve kulüp idari kayıtlarının yürütülmesi amacıyla işlenmektedir. İlgili kişiler, Kanun&apos;un 11. maddesi kapsamındaki başvuru haklarını kullanmak ve ayrıntılı veri işleme esaslarını incelemek için{" "}
                <Link
                  href="/gizlilik-politikasi"
                  className="underline font-extrabold text-[var(--brand-red-text)]"
                >
                  Gizlilik Politikası
                </Link>{" "}
                sayfasına başvurabilir.
              </p>
            </div>

            <div className="space-y-2 text-xs">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={kvkkApproved}
                  onChange={(e) => setKvkkApproved(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-red)] cursor-pointer"
                />
                <span>
                  6698 sayılı KVKK Aydınlatma Metni&apos;ni okudum ve kişisel verilerin işlenme şartları hakkında bilgilendirildim. *
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentApproved}
                  onChange={(e) => setConsentApproved(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-red)] cursor-pointer"
                />
                <span>
                  Başvuru formundaki sporcu ve veli verilerinin kulüp kayıt, altyapı değerlendirme ve organizasyon süreçlerinde işlenmesine açık rıza veriyorum. *
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={guardianApproved}
                  onChange={(e) => setGuardianApproved(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-red)] cursor-pointer"
                />
                <span>
                  Başvuruyu bizzat yapıyorum (18 yaş altı sporcular için veli/yasal vasi bu formu doldurur) ve verilen bilgilerin doğruluğunu beyan ederim. *
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={commConsent}
                  onChange={(e) => setCommConsent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-red)] cursor-pointer"
                />
                <span>
                  Antrenman duyuruları, seçme/deneme davetleri ve kulüp bilgilendirmeleri için telefon/mesaj ile iletişim kurulmasını onaylıyorum. (İsteğe bağlı)
                </span>
              </label>
            </div>
          </div>

          {feedback && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold ${
                feedback.type === "ok"
                  ? "k-etiket--basari"
                  : "k-etiket--tehlike"
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="k-buton k-buton--kirmizi"
            >
              {submitting ? "Gönderiliyor..." : "Ön Kaydı Gönder"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}