/**
 * Aidat yükümlülüğü — ürün kuralı (28.12 kullanıcı bildrimi):
 * "aidatlar kayıt olduğu ay itibarıyla ödenmeli". Bir sporcunun aidatı,
 * KAYIT OLDUĞU aydan önceki dönemler için asla borç sayılmaz; hatırlatma,
 * ödemeyen listesi ve "gecikmiş" uydurması kayıt ayından öncesine
 * uzanamaz.
 *
 * KAYIT KANITI: players.created_at — satır, başvuru onayında
 * (api/requests/decide :226-230 insert) ya da panelden doğrudan eklemede
 * oluşur; DB default'u satırın oluştuğu andır. Kolonun varlık kanıtları:
 *  - players_halka view'ı created_at'i açıkça seçiyor
 *    (supabase/migrations/20261220180000_k2_gorunum_hazirlik.sql:115);
 *  - GET /api/admin/players tam satır kümesinde taşıyor
 *    (api/admin/players/route.ts:84, FAZ1 kolon grant'i 20261201120000:464-483);
 *  - sporcu paneli kendi satırını players_halka'dan created_at ile okuyor
 *    ((panel)/sporcu/page.tsx:199).
 *
 * NOT: src/lib/aidat.ts BİLEREK kullanılmadı — o dosya web+mobil
 * byte-identical aynasıdır (başındaki uyarı); mobil bu kuralı henüz
 * taşımadığı için yeni fonksiyon oraya eklenemezdi. Mobil göçtüğünde bu
 * dosya da kopyalanır.
 */

/**
 * Üyenin aidat yükümlülüğünün BAŞLADIĞI dönem: "YYYY-AA"
 * (Europe/Istanbul takvimi; Türkiye daima UTC+3 — auto-notify/route.ts:34
 * ile aynı varsayım, kütüphanesiz hesap). Kayıt değeri yok/çözümlenemezse
 * null döner; çağıranlar bu durumda FAİL-OPEN davranır (eski davranış
 * sürer, yükümlülük yanlışlıkla hiçe sayılmaz).
 */
export function kayitAyiniBul(
  kayit: string | number | null | undefined
): string | null {
  if (kayit == null) return null;
  const ham = String(kayit).trim();
  if (!ham) return null;

  // Tam zaman damgası (Supabase timestamptz → ISO): +3 kaydırıp UTC
  // bileşenlerini okumak = Türkiye takvimi.
  if (/^\d{4}-\d{2}-\d{2}[T ]/.test(ham)) {
    const t = Date.parse(ham);
    if (!Number.isNaN(t)) {
      const tr = new Date(t + 3 * 3600 * 1000);
      return `${tr.getUTCFullYear()}-${String(tr.getUTCMonth() + 1).padStart(2, "0")}`;
    }
  }

  // Yalnız tarih ("YYYY-MM-DD") veya çözümlenemeyen tam metin: "YYYY-AA"
  // öneki belirlenimlidir; saat dilimi en fazla ayın ilk/son gününü
  // kaydırır, dönem ("YYYY-AA") kararı bozulmaz.
  const m = /^(\d{4})-(\d{2})/.exec(ham);
  if (!m) return null;
  const ay = Number(m[2]);
  if (ay < 1 || ay > 12) return null;
  return `${m[1]}-${String(ay).padStart(2, "0")}`;
}

/**
 * Seçili dönem (veri formatı "YYYY-AA") sporcunun aidat yükümlülüğü mü?
 *  - dönem, kayıt ayından ÖNCEYSE false → o dönem aidat kovala/uydurma YOK;
 *  - kayıt çözümlenemezse veya dönem geçersizse true (fail-open, eski
 *    davranış — kolon 42703'te düşerse hatırlatma hiç susmasın).
 * "YYYY-AA" sözel sıralaması kronolojik sıralamadır (aidat.ts sözleşmesi).
 */
export function ayKayitAyindanSonraMi(
  kayit: string | number | null | undefined,
  donemYm: string
): boolean {
  const kayitAy = kayitAyiniBul(kayit);
  if (!kayitAy) return true;
  const donem = String(donemYm ?? "").trim().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(donem)) return true;
  return donem >= kayitAy;
}
