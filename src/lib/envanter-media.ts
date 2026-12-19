/**
 * Envanter (Forma & Ekipman / Stok) panelinden otomatik açılmış eski
 * "Medya • Envanter" kayıtları medya galerisine ait değildir; arşivden
 * hariç tutulur. Yalnızca kesin işaretçilere bakılır — başlığında
 * "envanter" geçen gerçek medya kayıtları yanlışlıkla elenmez.
 *
 * club-utils'ten 19.12'de ayrıldı: club-utils.ts:1 supabase istemcisini
 * STATİK import ediyor ve home-data bu fonksiyonu club-utils'ten çekince
 * ana sayfanın ilk yük JS'ine supabase-js chunk'ı (~246 KB) de giriyordu.
 * Saf metin yardımcıları supabase'siz bir modülde yaşamalı.
 */
export function isEnvanterMediaRow(
  combinedText?: string | null,
  ageGroup?: string | null
): boolean {
  const raw = (combinedText || "").trim();
  const age = (ageGroup || "").trim();
  return (
    /\[MEDYA:\s*Envanter\]/i.test(raw) ||
    /^Medya\s*•\s*Envanter\b/i.test(raw) ||
    /^Medya\s*•\s*Envanter\b/i.test(age)
  );
}
