-- Hoş Geldin Hediyesi — her sporcu tek seferliğine 20 yetenek puanı talep edebilir.
--
-- * players.welcome_bonus_claimed: sporcunun hediyeyi alıp almadığını tutar.
--   Varsayılan false → mevcut TÜM sporcular hediyeyi bir kez talep edebilir.
-- * Talep yalnızca sunucu tarafından işlenir (POST /api/player/record,
--   islem="hos-geldin"): kimlik imzalı sporcu oturumundan çözülür,
--   artış + işaret tek UPDATE'te atomiktir.
-- * Yeni açılan profillerin kart özellikleri artık 20'den başlar
--   (src/app/api/requests/decide/route.ts — kart tabanıyla birebir).

alter table public.players
  add column if not exists welcome_bonus_claimed boolean not null default false;

comment on column public.players.welcome_bonus_claimed is
  'Hoş geldin hediyesi (20 puan) kartına aktarıldı mı? /api/player/record islem=hos-geldin günceller.';
