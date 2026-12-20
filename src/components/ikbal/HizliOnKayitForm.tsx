"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { SPRING } from "@/lib/motion";

/**
 * Ana sayfa "FORMANI KAP GEL" kapanış bandının hızlı ön kayıt formu.
 * 19.12: HomeView'den ayrıldı — varsayılan olarak KAPALI olan bu formun
 * ~250 satırlık JSX'i ve 12 state'i artık index bundle'ında değil;
 * HomeView onu next/dynamic (ssr:false) ile yalnız açılış anında çekiyor.
 * Görünür davranış birebir aynıdır: aynı markup, aynı animasyon, aynı
 * /api/membership-request gövdesi ve aynı doğrulama mesajları.
 */
export default function HizliOnKayitForm() {
  const azaltilmis = useReducedMotion();

  const [preRegName, setPreRegName] = useState("");
  const [preRegBirthDate, setPreRegBirthDate] = useState("");
  const [preRegParentName, setPreRegParentName] = useState("");
  const [preRegPhone, setPreRegPhone] = useState("");
  const [preRegNote, setPreRegNote] = useState("");

  const [kvkkOnay, setKvkkOnay] = useState(false);
  const [acikRizaOnay, setAcikRizaOnay] = useState(false);
  const [veliYasalOnay, setVeliYasalOnay] = useState(false);
  const [iletisimOnay, setIletisimOnay] = useState(false);

  const preRegUnder18 = useMemo(() => {
    const bd = preRegBirthDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bd)) return false;
    const parts = bd.split("-").map((x) => parseInt(x, 10));
    const today = new Date();
    let age = today.getFullYear() - parts[0];
    const mDiff = today.getMonth() + 1 - parts[1];
    if (mDiff < 0 || (mDiff === 0 && today.getDate() < parts[2])) age--;
    return age < 18;
  }, [preRegBirthDate]);

  const [preRegSaving, setPreRegSaving] = useState(false);
  const [preRegFeedback, setPreRegFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function handleQuickPreRegister(e: React.FormEvent) {
    e.preventDefault();
    setPreRegFeedback(null);

    if (!preRegName.trim() || !preRegPhone.trim()) {
      setPreRegFeedback({
        type: "err",
        text: "Lütfen sporcu ad soyad ve telefon numarasını girin.",
      });
      return;
    }

    if (!kvkkOnay || !acikRizaOnay || !veliYasalOnay) {
      setPreRegFeedback({
        type: "err",
        text: "Başvurunun gönderilebilmesi için KVKK Aydınlatma, Açık Rıza ve Veli/Yasal Başvuru onay kutucuklarının tamamını işaretlemelisiniz.",
      });
      return;
    }

    setPreRegSaving(true);
    try {
      const res = await fetch("/api/membership-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: preRegName.trim(),
          birth_date: preRegBirthDate.trim() || null,
          parent_name: preRegParentName.trim() || null,
          parent_phone: preRegPhone.trim(),
          notes: preRegNote.trim() || null,
          kvkk_approved: kvkkOnay,
          consent_approved: acikRizaOnay,
          guardian_approved: veliYasalOnay,
          marketing_consent: iletisimOnay,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !json?.ok) {
        setPreRegFeedback({
          type: "err",
          text: json?.error || "Ön kayıt gönderilemedi. Lütfen tekrar deneyin.",
        });
        return;
      }

      setPreRegFeedback({
        type: "ok",
        text: "Başvurunuz alındı. Kulüp yönetimimiz en kısa sürede dönüş yapacaktır.",
      });
      setPreRegName("");
      setPreRegBirthDate("");
      setPreRegParentName("");
      setPreRegPhone("");
      setPreRegNote("");
      setKvkkOnay(false);
      setAcikRizaOnay(false);
      setVeliYasalOnay(false);
      setIletisimOnay(false);
    } catch {
      // Ağ hatası (offline/erişilemez uç): butona basıp hiçbir şey görmemek
      // yerine görünür, şefkatli bir hata bırak (kayit sayfasıyla aynı söz).
      setPreRegFeedback({
        type: "err",
        text: "Bağlantı kurulamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.",
      });
    } finally {
      setPreRegSaving(false);
    }
  }

  return (
    // height/marginTop animasyonu kaldırıldı: ev kuralı yalnız transform +
    // opacity (bkz. globals.css "ANİMASYON TANIMLARI"); yükseklik açılışı
    // yerine hafif yukarı kayma + soluk alma veriliyor, boşluk statik mt-6.
    <motion.form
      onSubmit={handleQuickPreRegister}
      initial={azaltilmis ? false : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={azaltilmis ? undefined : { opacity: 0, y: -8 }}
      transition={SPRING.yumusak}
      className="text-left max-w-2xl mx-auto mt-6"
    >
      <div className="rounded-3xl bg-white/10 border border-white/15 backdrop-blur-md p-5 sm:p-7 space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="onkayit-sporcu"
              className="k-koz text-[10px] !text-slate-200 block mb-1"
            >
              Sporcu Ad Soyad *
            </label>
            <input
              id="onkayit-sporcu"
              name="full_name"
              type="text"
              autoComplete="off"
              required
              value={preRegName}
              onChange={(e) => setPreRegName(e.target.value)}
              placeholder="Örn: Ahmet Yılmaz"
              className="k-alan"
            />
          </div>
          <div>
            <label
              htmlFor="onkayit-veli"
              className="k-koz text-[10px] !text-slate-200 block mb-1"
            >
              Veli / Yasal Temsilci Ad Soyad *
            </label>
            <input
              id="onkayit-veli"
              name="parent_name"
              type="text"
              autoComplete="name"
              required
              value={preRegParentName}
              onChange={(e) => setPreRegParentName(e.target.value)}
              placeholder="Örn: Mehmet Yılmaz"
              className="k-alan"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="onkayit-dogum"
              className="k-koz text-[10px] !text-slate-200 block mb-1"
            >
              Doğum Tarihi *
            </label>
            <input
              id="onkayit-dogum"
              name="birth_date"
              type="date"
              required
              value={preRegBirthDate}
              onChange={(e) => setPreRegBirthDate(e.target.value)}
              className="k-alan"
            />
          </div>
          <div>
            <label
              htmlFor="onkayit-telefon"
              className="k-koz text-[10px] !text-slate-200 block mb-1"
            >
              Telefon Numarası *
            </label>
            <input
              id="onkayit-telefon"
              name="parent_phone"
              type="tel"
              autoComplete="tel"
              required
              value={preRegPhone}
              onChange={(e) => setPreRegPhone(e.target.value)}
              placeholder="05XX XXX XX XX"
              className="k-alan"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="onkayit-not"
            className="k-koz text-[10px] !text-slate-200 block mb-1"
          >
            Başvuru Notu / Spor Geçmişi
          </label>
          <textarea
            id="onkayit-not"
            name="notes"
            rows={2}
            value={preRegNote}
            onChange={(e) => setPreRegNote(e.target.value)}
            placeholder="Mevki, lisans durumu veya kulübe iletmek istediğiniz notlar…"
            className="k-alan"
          />
        </div>

        <div className="rounded-2xl bg-white/8 border border-white/15 p-4 space-y-3">
          <div className="text-xs font-black text-white uppercase tracking-wider">
            KVKK Aydınlatma Metni &amp; Yasal Başvuru Onayları
          </div>

          <div className="rounded-xl bg-white/8 border border-white/15 p-3 text-xs text-slate-300 leading-relaxed space-y-1.5">
            <div className="font-extrabold text-white">
              6698 Sayılı Kişisel Verilerin Korunması Kanunu (KVKK)
              Aydınlatma Metni
            </div>
            <p>
              Veri sorumlusu Çorum İkbal Spor Kulübü tarafından; ön kayıt
              başvurusu kapsamında paylaşılan sporcu ve veli/yasal temsilci
              kişisel verileri, 6698 sayılı Kanun&apos;un 5. ve 6. maddelerine
              uygun olarak altyapı/takım yerleştirme, antrenman ve müsabaka
              organizasyonu, lisans/sağlık süreç bilgilendirmesi ve kulüp idari
              kayıtlarının yürütülmesi amacıyla işlenmektedir.
            </p>
            <p>
              İlgili kişiler, Kanun&apos;un 11. maddesi kapsamındaki başvuru
              haklarını kullanmak ve ayrıntılı veri işleme esaslarını incelemek
              için{" "}
              <Link
                href="/gizlilik-politikasi"
                className="font-extrabold text-amber-300 underline"
              >
                Gizlilik Politikası
              </Link>{" "}
              sayfasına başvurabilir.
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={kvkkOnay}
                onChange={(e) => setKvkkOnay(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--brand-red)] cursor-pointer shrink-0"
              />
              <span className="font-bold text-white/90 leading-snug">
                6698 sayılı KVKK Aydınlatma Metni&apos;ni okudum ve kişisel
                verilerin işlenme şartları hakkında bilgilendirildim. *
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={acikRizaOnay}
                onChange={(e) => setAcikRizaOnay(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--brand-red)] cursor-pointer shrink-0"
              />
              <span className="font-bold text-white/90 leading-snug">
                Başvuru formundaki sporcu ve veli verilerinin kulüp kayıt,
                altyapı değerlendirme ve organizasyon süreçlerinde işlenmesine
                açık rıza veriyorum. *
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={veliYasalOnay}
                onChange={(e) => setVeliYasalOnay(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--brand-red)] cursor-pointer shrink-0"
              />
              <span className="font-bold text-white/90 leading-snug">
                {preRegUnder18
                  ? "Sporcu 18 yaşından küçük: veli/yasal vasi olarak bu başvuruyu ve kişisel veri işleme süreçlerini onaylıyorum. *"
                  : "Başvuruyu bizzat yapıyorum (18 yaş altı sporcular için veli/yasal vasi bu formu doldurur) ve verilen bilgilerin doğruluğunu beyan ederim. *"}
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={iletisimOnay}
                onChange={(e) => setIletisimOnay(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-amber-400 cursor-pointer shrink-0"
              />
              <span className="font-semibold text-slate-300 leading-snug">
                Antrenman duyuruları, seçme/deneme davetleri ve kulüp
                bilgilendirmeleri için telefon/mesaj ile iletişim kurulmasını
                onaylıyorum. (İsteğe bağlı)
              </span>
            </label>
          </div>
        </div>

        {preRegFeedback && (
          <div
            role="status"
            aria-live="polite"
            className={`rounded-xl px-3.5 py-2.5 text-xs font-extrabold ${
              preRegFeedback.type === "ok"
                ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                : "bg-rose-100 text-rose-900 border border-rose-300"
            }`}
          >
            {preRegFeedback.text}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
          <Link
            href="/kayit"
            className="k-altcizgi text-[11px] font-bold text-slate-300 hover:text-amber-200"
          >
            Daha ayrıntılı başvuru için tam kayıt sayfası →
          </Link>
          <button
            type="submit"
            disabled={preRegSaving}
            className="k-buton k-buton--kirmizi"
          >
            {preRegSaving ? "Gönderiliyor…" : "Ön Kaydı Gönder"}
          </button>
        </div>
      </div>
    </motion.form>
  );
}
