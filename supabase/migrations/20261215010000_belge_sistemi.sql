-- ============================================================
-- 20261215010000_belge_sistemi.sql
-- Evrak / Belge Talep Sistemi (v0.1.0 planının FAZ 2 mimarisine taşınması).
--
-- v0.1.0'daki "anon her şeyi yazabilir" politikaları BİLEREK YOK.
-- RLS açık + politika yok → tabloları yalnız service role (sunucu
-- /api/documents uçları) okuyup yazar. Bucket public okumadır; PDF yolları
-- tahmin edilemez (playerId + zaman damgası).
-- ============================================================

-- Yöneticinin sporcu başına açtığı belge talebi
create table if not exists public.document_requests (
  id           uuid primary key default gen_random_uuid(),
  player_id    uuid not null references public.players(id) on delete cascade,
  category     text not null,            -- ilk_kayit | lisans_yenileme | transfer
  doc_types    jsonb not null default '[]'::jsonb,
  note         text,
  status       text not null default 'bekliyor', -- bekliyor | tamamlandi | kapatildi
  requested_by text not null default 'Personel',
  created_at   timestamptz not null default now()
);

-- Sporcunun yüklediği her belge (PDF)
create table if not exists public.player_documents (
  id            uuid primary key default gen_random_uuid(),
  player_id     uuid not null references public.players(id) on delete cascade,
  request_id    uuid references public.document_requests(id) on delete set null,
  doc_type      text not null,           -- DOC_CATALOG anahtarı
  storage_path  text not null,           -- club-documents içindeki pdf yolu
  preview_paths jsonb not null default '[]'::jsonb,
  file_name     text,
  status        text not null default 'yuklendi', -- yuklendi | onaylandi | reddedildi
  admin_note    text,
  uploaded_by   text not null default 'Sporcu',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_document_requests_player  on public.document_requests (player_id);
create index if not exists idx_document_requests_status  on public.document_requests (status);
create index if not exists idx_player_documents_player   on public.player_documents (player_id);
create index if not exists idx_player_documents_status   on public.player_documents (status);

alter table public.document_requests enable row level security;
alter table public.player_documents  enable row level security;
-- POLİTKA BİLEREK YOK: erişim yalnız /api/documents (service role).

-- Belge bucket'ı (public okuma; yazma yalnız sunucu üzerinden)
insert into storage.buckets (id, name, public)
values ('club-documents', 'club-documents', true)
on conflict (id) do nothing;

-- storage.objects'te club-documents için yazma politikası TANIMLANMAZ —
-- RLS varsayılan olarak reddeder; client bucket'a doğrudan yazamaz.
drop policy if exists "club_documents_client_write" on storage.objects;
