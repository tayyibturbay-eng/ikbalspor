"use client";

import React, { useState } from "react";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";

// 19.12 anon yazma kilidi: club_messages'a doğrudan anon insert yerine
// /api/feedback üzerinden service-role yazımı (mesaj_tipi sunucuda türetilir).

export default function IletisimPage() {
  const [senderName, setSenderName] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    if (!senderName.trim() || !message.trim()) {
      setStatus({
        type: "err",
        text: "Lütfen ad soyad ve mesaj alanlarını doldurun.",
      });
      return;
    }

    setSending(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tip: "iletisim",
          konu: senderName.trim(),
          irtibat: phone.trim(),
          mesaj: message.trim(),
        }),
      });
      const sonuc = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !sonuc?.ok) {
        setStatus({
          type: "err",
          text: sonuc?.error || "Mesaj gönderilemedi.",
        });
        return;
      }
      setStatus({
        type: "ok",
        text: "Mesajınız kulüp yönetimine iletildi.",
      });
      setSenderName("");
      setPhone("");
      setMessage("");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-8 tabular-nums">
      <SayfaBasligi
        rozet="Bize Ulaşın • Kulüp İletişim"
        baslik="İletişim"
        aciklama="Sponsorluk, altyapı başvuruları veya kulüp operasyonlarıyla ilgili mesajlarınızı doğrudan yönetime iletebilirsiniz."
      />

      <section className="k-artik p-6 sm:p-8 max-w-6xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-5 space-y-3 text-xs sm:text-sm">
            <div className="font-black text-base text-[var(--text-primary)]">
              Çorum İkbal Spor Kulübü
            </div>
            <p className="text-[var(--text-secondary)]">
              Konum: Çorum Merkez / Nazmi Avluca Spor Tesisi civarı
            </p>
            <p className="text-[var(--text-secondary)]">
              E-posta: bilgi@ikbalspor.com
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="lg:col-span-7 space-y-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="iletisim-ad"
                  className="k-koz text-[10px] block mb-1"
                >
                  Ad Soyad *
                </label>
                <input
                  id="iletisim-ad"
                  name="sender_name"
                  type="text"
                  autoComplete="name"
                  required
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  className="k-alan"
                />
              </div>
              <div>
                <label
                  htmlFor="iletisim-telefon"
                  className="k-koz text-[10px] block mb-1"
                >
                  Telefon
                </label>
                <input
                  id="iletisim-telefon"
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="05XX XXX XX XX"
                  className="k-alan"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="iletisim-mesaj"
                className="k-koz text-[10px] block mb-1"
              >
                Mesajınız *
              </label>
              <textarea
                id="iletisim-mesaj"
                name="message"
                rows={4}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="k-alan"
              />
            </div>

            {status && (
              <div
                role="status"
                aria-live="polite"
                className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold ${
                  status.type === "ok"
                    ? "k-etiket--basari"
                    : "k-etiket--tehlike"
                }`}
              >
                {status.text}
              </div>
            )}

            <button
              type="submit"
              disabled={sending}
              className="k-buton k-buton--kirmizi"
            >
              {sending ? "Gönderiliyor…" : "Mesajı Gönder"}
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}