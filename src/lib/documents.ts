/**
 * Evrak / Belge Talep Sistemi — katalog ve tipler (TEK KAYNAK).
 * Mobil depodaki src/lib/documents.ts ile BİREBİR aynı katalogu taşır;
 * sunucu doğrulaması bu listeyi kullanır.
 *
 * Süreç: yönetici kategori + belge listesi seçer (/api/documents "talep-ac")
 * → sporcu talebi görür → çoklu fotoğrafı cihazda PDF yapar (expo-print) →
 * base64 PDF /api/documents "yukle" ile club-documents bucket'ına yazılır →
 * yönetici önizler / onaylar / reddeder.
 *
 * GÜVENLİK NOTU: v0.1.0 planındaki anon-write RLS politikaları BİLEREK
 * taşınmadı. Tablolarda RLS açık, politika YOK — tüm yazma ve liste okuma
 * işlemleri /api/documents üzerinden (sporcu/personel oturumu + service
 * role) yapılır. Bucket PRIVATE'tır (KVKK): dosyalar 900 sn imzalı URL ile
 * okunur ("url-al"), herkese açık link yoktur.
 */

export const DOC_BUCKET = "club-documents";
export const DOC_PREFIX = "docs";

export type DocType = {
  key: string;
  label: string;
  desc: string;
};

/** TFF + kulüp gereksinimleri (9 belge). */
export const DOC_CATALOG: DocType[] = [
  {
    key: "filiz_lisans_ek11",
    label: "Filiz Lisans Formu (EK-11)",
    desc: "Kulüp + futbolcu taahhütnamesi ve veli muvafakatnamesi",
  },
  {
    key: "veli_muvafakat",
    label: "Veli Muvafakatnamesi",
    desc: "18 yaş altı sporcular için zorunlu (ıslak imzalı)",
  },
  {
    key: "kimlik_fotokopi",
    label: "Kimlik Fotokopisi",
    desc: "Fotoğraflı nüfus cüzdanı arkalı-önlü",
  },
  {
    key: "vesikalik_foto",
    label: "Vesikalık Fotoğraf",
    desc: "Son 6 ay içinde çekilmiş, güncel",
  },
  {
    key: "vukuatli_nufus",
    label: "Vukuatlı Nüfus Kayıt Örneği",
    desc: "e-Devlet üzerinden güncel alınan belge",
  },
  {
    key: "saglik_raporu",
    label: "Sağlık Raporu",
    desc: 'Fotoğraflı/barkotlu, "spor yapmasında sakınca yoktur"',
  },
  {
    key: "saglik_beyani",
    label: "Sağlık Beyanı",
    desc: "Spor Bilgi Sistemi onaylı beyan",
  },
  {
    key: "eski_kulup_muvafakat",
    label: "Eski Kulüp Muvafakatnamesi",
    desc: "Yönetim kurulu kararı ve kulüp mührü",
  },
  {
    key: "taahhutname_transfer",
    label: "Taahhütname / Transfer Formu",
    desc: "Yeni kulüp bilgileri ve transfer kaydı",
  },
];

export type DocCategory = {
  key: "ilk_kayit" | "lisans_yenileme" | "transfer";
  label: string;
  desc: string;
  docKeys: string[];
};

export const DOC_CATEGORIES: DocCategory[] = [
  {
    key: "ilk_kayit",
    label: "İlk Kayıt (Filiz Lisans)",
    desc: "İlk kez üye olan sporculardan istenen tam dosya",
    docKeys: [
      "filiz_lisans_ek11",
      "veli_muvafakat",
      "kimlik_fotokopi",
      "vesikalik_foto",
      "vukuatli_nufus",
      "saglik_raporu",
      "saglik_beyani",
    ],
  },
  {
    key: "lisans_yenileme",
    label: "Lisans Yenileme",
    desc: "Sezon başı yenileme — gereksiz kutuları kapatabilirsin",
    docKeys: ["saglik_beyani", "vesikalik_foto", "veli_muvafakat", "kimlik_fotokopi"],
  },
  {
    key: "transfer",
    label: "Transfer",
    desc: "Başka kulüpten gelen sporcu dosyası",
    docKeys: [
      "kimlik_fotokopi",
      "vesikalik_foto",
      "saglik_raporu",
      "saglik_beyani",
      "eski_kulup_muvafakat",
      "taahhutname_transfer",
      "veli_muvafakat",
    ],
  },
];

export function docLabel(key: string): string {
  return DOC_CATALOG.find((d) => d.key === key)?.label || key;
}

export function categoryLabel(key: string): string {
  return DOC_CATEGORIES.find((c) => c.key === key)?.label || key;
}

export type DocumentRequest = {
  id: string;
  player_id: string;
  category: string;
  doc_types: string[];
  note: string | null;
  status: string; // bekliyor | tamamlandi | kapatildi
  requested_by: string;
  created_at: string;
};

export type PlayerDocument = {
  id: string;
  player_id: string;
  request_id: string | null;
  doc_type: string;
  storage_path: string;
  preview_paths: string[];
  file_name: string | null;
  status: string; // yuklendi | onaylandi | reddedildi
  admin_note: string | null;
  uploaded_by: string;
  created_at: string;
  /** Opsiyonel süre sonu (YYYY-MM-DD, date); null = süre tanımlanmamış. */
  expires_at: string | null;
};
