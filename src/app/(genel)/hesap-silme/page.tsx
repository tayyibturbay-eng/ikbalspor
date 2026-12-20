"use client";

import React, { useState } from "react";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";

// 19.12 anon yazma kilidi: club_messages'a doğrudan anon insert yerine
// /api/feedback üzerinden service-role yazımı (mesaj_tipi sunucuda türetilir).

export default function HesapSilmePage() {
  const [nameOrCode, setNameOrCode] = useState("");
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resultMsg, setResultMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleRequestDelete(e: React.FormEvent) {
    e.preventDefault();
    setResultMsg(null);
    if (!confirmed) {
      setResultMsg({
        type: "err",
        text: "Lütfen hesap ve veri silme talebi onay kutusunu işaretleyin.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tip: "hesap-silme",
          konu: nameOrCode.trim(),
          irtibat: phone.trim(),
          // Gerekçe eskiden opsiyoneldi ve body'de "Belirtilmedi"ye düşüyordu;
          // aynı metni üretmek için boş valueda istemci yedeği buraya yazar
          // (uç 5+ karakter doğrulaması da böylece takılmaz).
          mesaj: reason.trim() || "Belirtilmedi",
        }),
      });
      const sonuc = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !sonuc?.ok) {
        setResultMsg({
          type: "err",
          text: sonuc?.error || "Talep kaydedilemedi.",
        });
        return;
      }
      try {
        localStorage.removeItem("ikbal_logged_player_id");
      } catch {}
      setResultMsg({
        type: "ok",
        text: "Hesap ve kişisel veri silme talebiniz alındı; yerel oturum temizlendi.",
      });
      setNameOrCode("");
      setPhone("");
      setReason("");
      setConfirmed(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8 tabular-nums">
      <SayfaBasligi
        rozet="Veri & Hesap Talepleri"
        baslik="Hesap Silme Talebi"
        aciklama="Sitedeki erişim kaydınızın ve ilişkili kişisel verilerinizin silinmesi için talep oluşturun."
      />

      <section className="k-artik p-6 sm:p-8 space-y-5 max-w-2xl mx-auto">
        <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
          Sitedeki sporcu/veli erişim kaydınızın ve ilişkili
          kişisel verilerinizin silinmesini talep etmek için aşağıdaki formu
          doldurabilirsiniz.
        </p>

        <form onSubmit={handleRequestDelete} className="space-y-3.5">
          <div>
            <label className="k-koz text-[10px] block mb-1">
              Sporcu / Veli Ad Soyad veya Oyuncu Kodu *
            </label>
            <input
              type="text"
              required
              value={nameOrCode}
              onChange={(e) => setNameOrCode(e.target.value)}
              className="k-alan"
            />
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-1">
              Kayıtlı Telefon Numarası *
            </label>
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="k-alan"
            />
          </div>

          <div>
            <label className="k-koz text-[10px] block mb-1">
              Silme Gerekçesi (İsteğe Bağlı)
            </label>
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="k-alan"
            />
          </div>

          <label className="flex items-start gap-2.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Hesap ve kişisel veri silme talebimin işleme alınmasını ve
              cihazımdaki oturum bilgilerinin temizlenmesini onaylıyorum. *
            </span>
          </label>

          {resultMsg && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold ${
                resultMsg.type === "ok"
                  ? "k-etiket--basari"
                  : "k-etiket--tehlike"
              }`}
            >
              {resultMsg.text}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="k-buton k-buton--kirmizi"
          >
            {submitting ? "Gönderiliyor..." : "Silme Talebi Gönder"}
          </button>
        </form>
      </section>
    </div>
  );
}