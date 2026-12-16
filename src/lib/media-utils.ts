import { isEnvanterMediaRow } from "@/lib/club-utils";

/**
 * Medya akışı ayrıştırması — eskiden (genel)/medya/page.tsx içindeydi.
 * Artık hem istemci (realtime payload) hem sunucu (RSC ilk yükleme)
 * tarafından kullanılıyor; tek kaynak burada.
 */
export interface MediaMessageRow {
  id: string;
  body?: string | null;
  message_text?: string | null;
  age_group?: string | null;
  image_url?: string | null;
  created_at?: string | null;
}

export interface ParsedMediaCard {
  id: string;
  url: string;
  caption: string;
  category: string;
  dateStr: string;
}

export function parseMediaRow(row: MediaMessageRow): ParsedMediaCard | null {
  const combined = `${row.body || ""} ${row.message_text || ""}`.trim();
  const ageGroup = String(row.age_group || "");
  const isMedia =
    combined.includes("[MEDYA:") || ageGroup.startsWith("Medya •");
  if (!isMedia) return null;

  // Envanter (Forma & Ekipman / Stok) panellerinden otomatik açılmış eski
  // "Medya • Envanter" kayıtları galeriye ait değildir; envanter artık
  // yalnızca kendi panelinde görünür.
  if (isEnvanterMediaRow(combined, ageGroup)) {
    return null;
  }

  const bracketUrlMatch = combined.match(/\[MEDYA:\s*(https?:\/\/[^\]]+)\]/i);
  const labeledUrlMatch = combined.match(
    /(?:Görsel|Resim|Fotoğraf)\s*:\s*(https?:\/\/\S+)/i
  );
  const anyUrlMatch = combined.match(/https?:\/\/\S+/i);

  const url = (
    row.image_url ||
    bracketUrlMatch?.[1] ||
    labeledUrlMatch?.[1] ||
    anyUrlMatch?.[0] ||
    ""
  )
    .replace(/[),.;]+$/, "")
    .trim();

  if (!url || !/^https?:\/\//i.test(url)) return null;

  const catMatch = combined.match(/\[MEDYA:(Antrenman|Maç Günü)\]/i);
  const category =
    catMatch?.[1] ||
    String(row.age_group || "")
      .replace(/^Medya\s*•\s*/i, "")
      .trim() ||
    "Genel";

  const dateTag = combined.match(/\[TARIH:(\d{4}-\d{2}-\d{2})\]/i)?.[1];
  const dateStr = dateTag || row.created_at?.slice(0, 10) || "";

  const caption =
    combined
      .replace(/\[MEDYA:[^\]]+\]/gi, "")
      .replace(/\[TARIH:\d{4}-\d{2}-\d{2}\]/gi, "")
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\b(?:Görsel|Resim|Fotoğraf|Kategori|Tarih)\s*:.*$/gim, "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)[0] || "Kulüp Medya Paylaşımı";

  return {
    id: row.id,
    url,
    caption,
    category,
    dateStr,
  };
}

/** club_messages satırlarından medya kartlarını üretir (tarih azalan). */
export function parseMediaRows(rows: MediaMessageRow[]): ParsedMediaCard[] {
  const parsed: ParsedMediaCard[] = [];
  for (const row of rows) {
    const item = parseMediaRow(row);
    if (item) parsed.push(item);
  }
  parsed.sort((a, b) =>
    String(b.dateStr || "").localeCompare(String(a.dateStr || ""))
  );
  return parsed;
}
