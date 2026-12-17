-- ============================================================
-- 20261217102300_refleks_anticheat.sql
-- REFLEKS KARŞITI (anti-cheat) — tur talebi (idempotency) tablosu ve
-- skor aralığı emniyet kilidi.
--
-- ⚠ DURUM: Bu dosya YAZILDI, ÜRETİME UYGULANMADI. Uygulama kulüp
-- yönetiminin işidir (diğer migration'lardaki gibi). /api/player/game
-- migration UYGULANMAMIŞKEN DE ÇALIŞIR: turId talepleri tablosuz
-- fail-open geçer (konsol hatası düşer), meşru skor akışı hiç kırılmaz.
--
-- 1) game_round_claims — aynı oyun turunun İKİNCİ kez gönderilmesini sunucu
--    tarafında reddetmek için. İstemci "kaydet"e turId (tur kimliği)
--    eklediğinde (bkz. src/lib/anti-cheat-dogrula.ts) önce buraya satır
--    yazılır; unique(player_id, game, tur_id) çakışması = mükerrer tur →
--    409 duplicate_round. Şüpheli gönderiler ayrıca activity_logs'ta
--    "Refleks Şüpheli Gönderim" satırı olarak izlenir (tablo değişikliği yok).
--
-- 2) game_scores_skor_araligi — sunucunun kabul ettiği 0..10.000 aralığının
--    veritabanı tarafındaki emniyet kilidi (savunma derinliği; rota zaten
--    doğruluyor). NOT VALID: mevcut satırlar denetlenmez, yalnız yeni
--    yazımları kilitler — mevcut skorer/ödül akışını bozmaz.
--
-- Erişim modeli game_scores ile birebir aynı: RLS AÇIK + BİLEREK POLİTİKA
-- YOK → yalnız service role (sunucu ucu) okur/yazar.
-- ============================================================

create table if not exists public.game_round_claims (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players(id) on delete cascade,
  game       text not null default 'refleks',   -- game_scores ile aynı oyun anahtarı
  hafta      text not null,                     -- ISO-8601: "2026-W51"
  tur_id     text not null,                     -- istemcinin tur kimliği (≤96 karaktere indirgenir)
  skor       integer not null,                  -- talep anındaki bildirilen skor (inceleme için)
  created_at timestamptz not null default now(),
  -- Bir turun talebi bir kezdir: mükerrer gönderimin reddi bu kısıttan gelir.
  unique (player_id, game, tur_id)
);

-- Sporcu bazlı inceleme/temizlik sorguları.
create index if not exists idx_game_round_claims_player
  on public.game_round_claims (player_id, created_at desc);

alter table public.game_round_claims enable row level security;
-- POLİTİKA BİLEREK YOK: erişim yalnız /api/player/game (service role).

-- game_scores: skor aralığının veritabanı emniyet kilidi (yalnız yeni yazımlar).
alter table public.game_scores
  drop constraint if exists game_scores_skor_araligi;
alter table public.game_scores
  add constraint game_scores_skor_araligi check (skor >= 0 and skor <= 10000) not valid;
