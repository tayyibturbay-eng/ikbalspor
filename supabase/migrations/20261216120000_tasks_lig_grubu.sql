-- ============================================================
-- 20261216120000_tasks_lig_grubu.sql
-- MAÇ VERİ MODELİ — LİG ALT GRUBU (lig_grubu)
--
-- KÖK NEDEN: Corumfit parser'ı "A GRUBU" / "B GRUBU" fikstür başlıklarını
-- yakalıyor (group_name), ama yazım tarafında ligEtiketiNormalizeEt() grup
-- ifadesini etiketten SİLİYOR ve DB'de grubu tutacak kolon hiç yoktu.
-- Sonuç: A/B bilgisi her senkronda kayboluyor, puan durumu grupları ancak
-- oynanan maçların bağlantı grafiğinden tahmin edilebiliyordu.
--
-- ÇÖZÜM: tasks_assignments.lig_grubu — Corumfit senkronu artık normalized
-- kısa etiket yazar ("A GRUBU" → "A Grubu"). Etiket yoksa (tek kümeli lig)
-- NULL kalır; eski satırlara dokunulmaz, doldurma işi Yenileme ucu
-- (/api/admin/mac-yenile) veya yeni senkronlarla olur.
--
-- NOT (görev metni farkı): görev "index (task_type, lig_etiketi, lig_grubu)"
-- dedi; şemada `lig_etiketi` kolonu YOK — lig etiketini tutan fiili kolon
-- `age_group` (canlı doğrulama 2026-12-16: age_group='U14 LİGİ' vb.).
-- Index bu yüzden (task_type, age_group, lig_grubu) üzerine kurulur.
-- ============================================================

alter table public.tasks_assignments
  add column if not exists lig_grubu text;

comment on column public.tasks_assignments.lig_grubu is
  'Ligin A/B gibi alt grup etiketi (normalize: "A Grubu"). Tek kümeli liglerde NULL.';

create index if not exists tasks_assignments_task_lig_grubu_idx
  on public.tasks_assignments (task_type, age_group, lig_grubu);
