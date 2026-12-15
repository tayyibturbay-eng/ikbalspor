-- =====================================================================
-- AİDAT TEKİLLEME — aynı sporcu + aynı dönem için ikinci ÖDENMİŞ aidat
-- kaydı veritabanı seviyesinde de engellenir (uygulama katmanı
-- kontrollerinin üzerine güvenlik ağı).
--
-- Tablo gerçeği (kod taraması 2026-12-15):
--   • Tablo: public.dues
--   • Dönem kolonu: due_month — "YYYY-AA" formatında saklanır (ör. "2026-12").
--   • Statü kolonu: status — kodun YAZDIĞI/OKUDUĞU küme:
--       ödenmiş sayılan : 'Ödendi' / 'ödendi' / 'paid' / 'Güncel'
--                         (+ ASCII varyantları 'odendi', 'guncel')
--         → kaynak: web DuesTab.tsx isPaidStatus(),
--                   mobil src/lib/club-sync.ts isPaidDueStatus(),
--                   mobil clubDataService.ts markDuePaid() ("ödendi" yazar).
--       ödenmiş sayılmayan: NULL, 'beklemede', 'Ödenmedi' ve olası iade/red
--         değerleri — bu değerlerin HİÇBİRİ kod tabanında üretilmiyor; iade/red
--         akışı yok. Aşağıdaki indeks YALNIZ ödenmiş kümesini kapsar, dolayısıyla
--         "mevcut ödeme" sayılmayan hiçbir satır tekilleştirmeye girmez.
--   • created_at / paid_at: dedup sıralamasında kullanılır.
--
-- Yalnızca due_month dolu (boşlukları temizlenince boş olmayan) satırlar
-- indekslenir; due_month boş eski satırlar kapsam dışıdır — paneller ve mobil
-- artık her insert'te due_month yazıyor.
--
-- BU DOSYAYI SİZ ÇALIŞTIRIRSINIZ (supabase db push / SQL editor). Kod
-- tarafında aynı kural uygulama katmanında da var: uyarı mesajı her iki
-- panelde de "Bu sporcunun <Ay Yıl> döneminde zaten ödenmiş aidatı var."
-- =====================================================================

-- 1) MEVCUT KOPYALARI TEMİZLE: aynı sporcu + aynı dönemin birden fazla
--    "ödenmiş" kaydı varsa en eski created_at kalandır (created_at yoksa
--    'epoch' sayılır; eşitlikte id kırar). Silinen satırlar yalnız ödenmiş
--    kümeden olduğu için toplam tahsilat değil, çift yazılmış kayıt gider.
with sirali as (
  select
    id,
    row_number() over (
      partition by player_id, btrim(due_month)
      order by coalesce(created_at, 'epoch'::timestamptz) asc, id asc
    ) as sira
  from public.dues
  where due_month is not null
    and btrim(due_month) <> ''
    and lower(btrim(coalesce(status, ''))) in ('ödendi', 'odendi', 'paid', 'güncel', 'guncel')
)
delete from public.dues d
using sirali s
where d.id = s.id
  and s.sira > 1;

-- 2) GÜVENLİK AĞI: sporcu + dönem bazında PARTIAL UNIQUE — yalnızca
--    ödenmiş statü kümesi tekilleştirilir; 'beklemede'/NULL/'Ödenmedi' gibi
--    ödenmemiş satırlar istenildiği kadar var olabilir (mobil bunları
--    insert etmek yerine günceller). İhlal PostgREST'e 23505 döner; web
--    DuesTab.tsx ve /api/admin/record o kodu aynı Türkçe uyarıya çevirir.
create unique index if not exists dues_tek_aidat_odeyen
  on public.dues (player_id, btrim(due_month))
 where due_month is not null
   and btrim(due_month) <> ''
   and lower(btrim(coalesce(status, ''))) in ('ödendi', 'odendi', 'paid', 'güncel', 'guncel');
