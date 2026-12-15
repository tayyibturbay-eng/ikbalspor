-- ============================================================
-- 20261215040000_refleks_ligi.sql
-- REFLEKS LIGI — mobil "Refleks Kaleci" oyununun haftalık skor tablosu.
--
-- Tahmin liginin yanına konan ikinci haftalık yarışma. Sporcu skoru yalnız
-- sunucu API'si üzerinden yazar (src/app/api/player/game/route.ts, imzalı
-- sporcu oturumuyla); cihaz skoru seçemez.
--
-- Erişim modeli: RLS AÇIK + BİLEREK POLİTKA YOK → bu tabloyu hiçbir istemci
-- (anon/authenticated) doğrudan okuyup yazamaz; erişim yalnız service role
-- (sunucu ucu) iledir. (Belge sistemiyle aynı tercih:
--  20261215010000_belge_sistemi.sql.)
-- ============================================================

create table if not exists public.game_scores (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players(id) on delete cascade,
  game       text not null default 'refleks',   -- şimdilik tek oyun; genişlemeye açık
  hafta      text not null,                     -- ISO-8601: "2026-W51" (Pzt–Paz)
  skor       integer not null,                  -- 0-10000, sunucuda doğrulanır
  updated_at timestamptz not null default now(),
  -- Sporcu başına oyun+hafta tek satır: hafta sonu tablosu değil,
  -- "haftanın en iyisi" satırı; API yalnız daha büyük skorla günceller.
  unique (player_id, game, hafta)
);

-- Haftalık sıralama sorgusu: (game, hafta) filtre + skor ters sıralama.
create index if not exists idx_game_scores_hafta_siralam
  on public.game_scores (game, hafta, skor desc);

-- Sporcunun geçmiş haftalarını temizleme/inceleme erişimi.
create index if not exists idx_game_scores_player
  on public.game_scores (player_id);

alter table public.game_scores enable row level security;
-- POLİTİKA BİLEREK YOK: okuma/yazma yalnız /api/player/game (service role).
