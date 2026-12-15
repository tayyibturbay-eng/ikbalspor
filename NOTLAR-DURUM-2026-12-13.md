# İkbal Spor — İş Durumu / Devir Notu (13 Aralık 2026)

> Bu dosya oturum kapatılırken bırakılan kalıcı durumdur. Yol referansları:
> WEB: `C:\project\ikbalspor-web-2` · MOBİL: `C:\project\ikbalspor-mobil-2` (Expo SDK 58)

## ✅ Tamamlanan ve DOĞRULANAN işler

### Mobil ↔ Web veri paritesi
- Fikstür/tarih biçimi web ile birebir (`formatFikstürTarihTR` → "DD.MM.YYYY • HH:MM", `club-utils.ts`)
- Tahmin skorlaması birebir port: sonuç +3, ev/deplasman gol +1/+1, golcü ×çarpan (21 günlük history: 1|2|3), haftalık Pzt-Paz penceresi, maç saati kilidi, 0–30 kelepçe
- Ödül aktarımı SUNUCUDA: `POST /api/player/record` `islem="odul-talep"` (puanı sunucu hesaplar)
- Liderlik: `skill_points` sıralaması (web ile aynı), ilk 10
- Yeni profiller: tüm kart istatistikleri **20** taban (web `decide` + kart OVR formülü `?? 20`)

### 🎁 Hoş Geldin Hediyesi (20 puan)
- Kolon: `players.welcome_bonus_claimed` (migration `20261212000000_hos_geldin_hediyesi.sql`)
- Talep: `islem="hos-geldin"` (yarış-güvenli, tek sefer). Mobil + web amber 🎁 kartı
- Panel sporcu eklerken 20p önden yüklendiği için otomatik `claimed=true` (migration yoksa alan düşürülüp retry)

### Bildirimler (öncelikli konu)
- Kök neden bulundu: eski "gitmiyordu" = STAFF_EMAILS yetki hatası; boru hattı sağlıklı (log: 7/7 cihaz)
- **Ses sistemi yenilendi**: Android 8+ sesi KANAL belirler → 4 kanal (`ikbal-duyuru-default|chime_soft|whistle_alert|urgent_horn`), mobil `push.ts` hepsini önceden oluşturuyor; `club-push.ts` sese göre kanal + iOS'a `ses.wav` adıyla gönderiyor
- **Logo**: `iconUrl` artık Expo mesajının gerçek `icon` alanındaki (üst düzey) — önceden sadece data'da kalıyordu
- Ses dosyaları: `scripts/gen-sounds.cjs` → `assets/sounds/*.wav` (bağımlılıksız WAV sentezleyici, tekrar çalıştırılabilir)

### İkonlar (her cihaz)
- `scripts/gen-icons.cjs` (bağımlılıksız PNG codec) → `icon-1024.png` (launcher/iOS/favicon), `android-icon-foreground.png` (güvenli alan %62), `android-icon-monochrome.png` + `notification-icon.png` (beyaz siluet, yazılar delikli)
- `app.json` güncellendi; **versionCode 12 → 13**, version 1.3

### Mobil Kart/Profil sunucu yazmaları (KRİTİK eksikti)
- `/api/player/record` eklendi: `islem="profil"` (base64 → Storage `player-avatars/`, `file://` ASLA yazılmaz), `islem="pin"` (update_player_pin_rpc, 5 deneme/10dk), `islem="kart"` unvan/motto kolu
- Mobil: avatar `avatar_url`'den geri yükleniyor; sadece http(s) URL kabul

### Şema uyumu (canlı DB farklı çıktı!)
- `players.player_pin` YOKMUŞ → `güvenlik_faz1.sql §1.5` şemayı INFORMATION_SCHEMA'dan keşfeden dinamik backfill ile yenilendi; kolonlar açıldı, hash'ler taşındı
- **Doğrulandı: 19/19 sporcu, 5/5 antrenör bcrypt hash'li; hediye_alan=5** (beklenen)
- `20261213000000_veri_temizligi.sql` uygulandı: file:// temizliği, aidat "Aralık 2026" biçimi, U14 LİGİ→U15, `tasks_assignments.status`, `hash_pin_rpc`
- Yaş grubu eşleştirici her iki tarafta `yasGrubuNormal()` ile tolere eden hale getirildi ("U14 LİGİ"≡"U-14", SAL≡Süper Amatör)

## ⏳ Kalan işler (öncelik sırasıyla)

1. **.aab derlemesi + saha testi** (kullanıcı):
   `npx expo prebuild --clean` → `cd android && ./gradlew bundleRelease` (veya assembleRelease APK)
   - Bildirim sesi testi için: kaldırıp yeniden kur VEYA kanal sıfırla (Android eski kanal sesini korur)
   - Test listesi: 🎁 kartı (14 sporcuda görünmeli), PIN değiştirme, profil fotoğrafı (https URL), ses+logo bildirimi
2. Düz `pin` sütunlarının düşürülmesi — herkes bir kez giriş yaptıktan sonra `veri_temizligi.sql` §7'deki iki satırın yorumunu kaldır
3. Çocuklara yönelik gamification önerileri + uygulama (henüz TASARLANMADI — ana istemenin 3. maddesi)
4. Kalan küçük parite borcu: `club-sync` REALTIME_TABLES'e eksik tablolar (jersey_sets, equipment_stock, coaches, sponsors, activity_logs); web güvenlik hardening kalanları (middleware cookie gate, CSP, Upstash limiter, SSRF allowlist); UyelikFormu yaş-grubu portu (10 yıllık kaleci kuralı); StaffRequestsScreen "Onay Bekliyor" + yaş yeniden hesabı
5. `C:\Users\Monster\Desktop\_web-restore` eski kopya — bir daha grep'lerde karıştırmamak için sil/taş

## 🔑 Bilinmesi gerekenler
- Shell cwd'si her Bash çağrısı sonrası `C:\Users\Monster\Desktop`'a sıfırlanır → **her zaman absolute `/c/project/...` yolu kullan** (masada eski bir web kopyası var, yanlışlıkla onu düzenleme!)
- Repo'lar GIT DEĞİL — silinen dosya geri gelmez (ikon faciasında yaşandı, arma.png'den yeniden üretildi)
- Türkçe tanımlayıcı/kataratlarda perl kullanırsan `-CSD -Mutf8` şart (mojibake riski)
- Canlı CSV'lerde düz PIN örnekleri vardı — hassas, dış servislerle paylaşma
- Tip kontrolü her iki projede de 0 (son durum)
