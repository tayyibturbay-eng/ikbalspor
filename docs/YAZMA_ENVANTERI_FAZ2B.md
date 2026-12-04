# FAZ 2B SIRA 3 — İstemci Yazma Envanteri (2026-12-01, doğrulanmış)

**Yöntem:** `ikbalspor-web-2/src` ve `ikbalspor-mobil-2/src` tamamı
(node_modules hariç) `.from("<tablo>")` zincirleri için satır bazlı tarandı;
her yazma noktasının payload kolonları kaynağından (`const payload = {...}`
dahil) çözümlendi. Bu dosya `/api/admin/record` içindeki `TABLO_KOLONLARI`
beyaz listesinin tek kaynağıdır. Tarih: 2026-12-01.

Kısaltmalar: `*` = KANIT_KOLONLAR yüzünden uç tarafından düşürülecek kolon.
Web dosya yolları `src/` altında; mobil dosyalar `[M]` ile işaretli.

## dues
- insert `admin/DuesTab.tsx:281`: player_id, amount, payment_date, due_month, status, note, created_by*
- delete `admin/DuesTab.tsx:226`: tek satır id
- update `[M] src/services/clubDataService.ts:122`: status, paid_at  ← hâlâ doğrudan PostgREST (SIRA 3'te taşınacak)
- `month_label` İSTEMCİDEN HİÇ YAZILMIYOR — `trg_fill_dues_month_label` doldurur → KANIT_KOLONLAR'da.

## trainings
- insert `admin/TrainingsTab.tsx:224`: title, training_type, age_groups, day_of_week, day, training_date, start_time, end_time, location, coach_id, coach_name, extra_player_ids, notes, created_by*
- update `admin/TrainingsTab.tsx:172`: yukarıdakilerden created_by'siz
- delete `admin/TrainingsTab.tsx:382`

## equipment_stock
- insert `admin/inventory/InventoryManager.tsx:934`: product_name, category, size_label, total_count, available_count, photo_url
- update `InventoryManager.tsx:521` (available_count), `:1168` (available_count, size_label), `admin/EquipmentLogsSection.tsx:56` (stock_count)
- delete `InventoryManager.tsx:764`

## equipment_logs
- insert `InventoryManager.tsx:420`: player_id, item_type, item_name, jersey_number, size_label, condition_status, status, notes, created_at (fallback `:451` condition_status+item_type'sız; retry `:431` status varyasyonlu)
- insert `admin/JerseySetsSection.tsx:157`: player_id, jersey_set_id, item_name, item_size, jersey_number_given, category, status
- update `admin/EquipmentLogsSection.tsx:37` (status), `JerseySetsSection.tsx:107/132` (status)
- delete `InventoryManager.tsx:1217/1235`

## jersey_sets
- insert `InventoryManager.tsx:800`: set_name, kit_type, size_label, total_count, available_count, photo_url (retry `:818` kit_type varyasyonlu)
- update `InventoryManager.tsx:476` (available_count), `:1059` (available_count, size_label), `JerseySetsSection.tsx:198` (set_name, kit_type, total_quantity, items), `:230` (photo_url)
- delete `InventoryManager.tsx:726`, `JerseySetsSection.tsx:251`

## tasks_assignments
- insert `admin/TasksTab.tsx:285`: title, task_type, age_group, event_date, match_time, has_shuttle, location, notes, squad_player_ids
- update `admin/TasksTab.tsx:413`: title, event_date, match_time, location (+ maçsa home_team, away_team, week_reminder_sent_at=null, day_before_reminder_sent_at=null), `:504` (day_before_reminder_sent_at)
- delete `admin/TasksTab.tsx:453`
- sunucu-rota kolonları (personel kapağından YAZILAMAZ): home_goals, away_goals, score, week — `api/sync-corumfit-matches`

## club_settings
- upsert `{ key, value }` onConflict "key" — `InventoryManager.tsx:277/294/336/352`
- **PK = `key` (metin); uuid `id` YOK** → uçta `filtre.key` + upsert özel yolu uygulandı.

## activity_logs
- insert `app/(panel)/admin/page.tsx:321`: actor, action, details
- delete `admin/ActivityLogsTab.tsx:43/62`

## prayer_sessions
- insert `admin/QrAttendanceTab.tsx:167`: title, qr_token, session_date, is_active
- update `QrAttendanceTab.tsx:158/204` (is_active); delete `AttendanceReport.tsx:110`
- `[M] clubDataService.ts:241/246/261` — aynı kolonlar, hâlâ doğrudan yazma

## prayer_attendance
- insert `QrAttendanceTab.tsx:264`: session_id, player_id; delete `:241`, `AttendanceReport.tsx:106`
- sporcu QR'ı `api/player/record` üzerinden yazıyor (zaten sunucu tarafı)

## sponsors
- insert/update `admin/SponsorsTab.tsx:138/129`: title, company_name, logo_url, description, link_url, display_order (+ `:181` is_active); delete `:204`

## match_results
- upsert onConflict **match_id** `admin/MatchResultsTab.tsx:296`: match_id, home_goals, away_goals, scorer_player_ids, goal_events, is_finalized, updated_at
- `[M] clubDataService.ts:441`: match_id, home_goals, away_goals, is_finalized, updated_at — doğrudan yazma
- ⚠ Uçta "upsert" işlemi yok: taşıma ya `filtre.match_id` destekli update ya da uçta upsert özel yolu ister (SIRA 3 iş kalemi).

## players
- insert `admin/PlayersTab.tsx:327`: full_name, birth_date, age_group, secondary_age_group, representative_group, position, jersey_number, parent_phone, player_code, license_no, skill_points, stat_pac..stat_phy
- update: tek kolonlar `PlayersTab.tsx:142/170/208/241` (skill_points, position, secondary_age_group, representative_group); tam düzenleme `:459` (insert kolonları + is_representative + bound_device_id*); `MatchResultsTab.tsx:348` (goals_scored), `:465` (points, skill_points); `sporcu/PlayerCardSection.tsx:486` (skill_points, pace, shooting, passing, dribbling, defending, physical, card_title, card_motto); `sporcu/PlayerProfileTab.tsx:58` (photo_url)
- delete `PlayersTab.tsx:510`
- `bound_device_id` KANIT'ta — cihaz bağlama RPC'ye taşınmalı (SIRA 3).

## coaches
- insert `admin/CoachesTab.tsx:207`: full_name, coach_code, pin*, phone, assigned_groups, is_active — `pin` KANIT'ta; uç taşımanın ardından PIN yalnız `admin_reset_coach_pin_rpc` ile
- update `:71` (full_name, coach_code, phone, is_active), `:127` (is_active), `:173` (assigned_groups); delete `:250`

## club_messages
- insert: `iletisim`/`hesap-silme` (sender_name, age_group, body); `DuesTab:338`, `TrainingsTab:283`, `TasksTab:314/485`, `EquipmentLogsSection:66` (+message_text, created_at); `NotificationsTab:233` (+image_url, icon_url, sound_key); `MediaTab:217/227` (+image_url)
- delete `MediaTab:261`, `NotificationsTab:294/312`
- ⚠ Şema uyarısı: mesajlaşma/medya ekranları farklı payload setleri yazıyor; tablonun gerçekte hangi kolonları taşıdığı sema dökümü 1-KOLON ile teyit edilmeli — beyaz liste gözlenen toplam, şemanın tamamı değil.

## match_predictions
- update `admin/MatchResultsTab.tsx:423`: actual_home_score, actual_away_score, actual_scorer_name, awarded_points, points_earned; `lib/realtime-club.ts:139` (actual_* + awarded_points)

## Bu uçtan YAZILAMAYAN (sunucu-yolu) tablolar
`membership_requests`, `player_credentials`, `coach_credentials`,
`player_push_tokens`, `admin_push_tokens` — service-role API rotaları
(`requests/decide`, `push/register`, `send-push`, `sync-corumfit-matches`,
`player/record`) üzerinden yazılır. Push token YAZMA yetkilerinin
`anon/authenticated`dan geri alınması **bilerek ertelendi** — bkz. FAZ2.md
"SIRA 2 sonrası — ŞİMDİ KOŞMAYIN" (eski AAB sürümleri yayılana kadar).

## Sayım
- Web paneli (tarayıcı) yazma noktası: 71 · sunucu-rota yazması: 12 · mobil doğrudan yazma: 5 (toplam 88 nokta)
- Mobil doğrudan yazanlar (SIRA 3'ün mobil ayağı): `clubDataService.ts` dues/update + prayer_sessions CRUD + match_results/upsert.
- `attendance` tablosuna HİÇBİR depo yazmıyor (yalnız salt okuma) → uçta hedef olarak açılmadı.
- Bildirim zincirinde doğrulanan gerçek: `admin_push_tokens` kolonları id, expo_push_token, updated_at — `owner_name` diye kolon YOK; personel kaydı yalnız token ile tutulur.

## Beyaz listeyle ilişkisi
`TABLO_KOLONLARI` yukarıdaki kolonların birleşimidir (KANIT_KOLONLAR
kolonları çıkarılmış hali). Listelenmemiş kolon uçta reddedilir. Şemaya yeni
kolon eklenirken ÖNCE döküm (docs/sema_dokumu_faz2b.sql) çalıştırılıp
doğrulanır, SONRA buraya ve oraya eklenir.
