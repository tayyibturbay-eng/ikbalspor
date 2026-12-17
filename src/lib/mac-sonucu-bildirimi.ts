/**
 * MAÇ BİTTİ — SKOR PUSH BİLDİRİMİ (2026-12-17 eklendi)
 *
 * Corumfit senkronu her çalıştığında (hem /api/sync-corumfit-matches hem
 * /api/admin/mac-yenile aynı çekirdeği kullanır) sonucu DOLU olan ve daha
 * önce hiç bildirilmemiş İkbal maçlarını tarar ve TEK SEFERE MAHSUS push
 * gönderir: "⚽ Maç Sonucu: EvSaha 2-1 Deplasman".
 *
 * Neden tarama, neden olay (event) değil? Skoru "maç bitti" anında öğrenme
 * lüksümüz yok: Corumfit sonucu günler sonra yayımlayabiliyor. Bu yüzden
 * bildirim anı = senkronun sonucu ilk kez gördüğü andır.
 *
 * Tekrar-önleme: /api/auto-notify'nin kanıtlanmış deseni — activity_logs'a
 * iz bırakılır (action="Maç Sonucu Bildirimi", details=stabil anahtar).
 * ANAHTAR MAÇ ID'Sİ DEĞİL, başlık+tarih+kategori bileşimidir; çünkü
 * /api/admin/mac-yenile tüm maç satırlarını silip YENİ id'lerle yeniden
 * yazıyor — id tabanlı iz o görevin ardından aynı skoru ikinci kez
 * bildirirdi. İz gönderMEDEN ÖNCE yazılır (at-most-once): "tek sefer"
 * sözü, "nasıl olsa bir daha deneriz"den önce gelir.
 *
 * Kapsal penceresi: yalnız son 7 günün maçları (İstanbul takvimi). Pencere,
 * özelliğin ilk çalıştırıldığı gün tüm geçmişin birden bildirilmesini
 * engeller; 7 gün, Corumfit'in sonuç gecikmesi için geniş bir paydır.
 * Bir çalıştırmada en fazla MAKS_BILDIRIM maç gönderilir; sıradakiler
 * iz bırakılmadığı için sonraki senkrona devredilir.
 *
 * Kitle: mevcut maç bildirimlerinin (auto-notify maç-öncesi/haftalık)
 * gittiği kitle AYNEN — O maçın grubunun cihazları + çift gruplu
 * (U14↔U15) çocukların cihazları, puanLigEtiketi normalizasyonuyla.
 * club-push.ts ve auto-notify/route.ts BAŞKA BİR AJANIN çalışma alanı
 * olduğu için İKİSİNE DE DOKUNULMADI: auto-notify'nin resolveTokens/
 * sendExpoPush semantiği burada birebir kopyalandı (kulupPushGonder bu
 * işe uygun DEĞİL: secondary_age_group oyuncu birleşimini hiç yapmıyor
 * ve token yaşı "U14" ile maç etiketi "U14 LİGİ" arasındaki normalizasyon
 * farkında sessizce boş kitleye düşüyor — auto-notify'nin 110-112. satır
 * yorumundaki aynı tuzağın ikinci sürümü).
 *
 * BAY maçlar sessizdir (auto-notify ile aynı regex); yalnız İkbal'in
 * maçları bildirilir (Corumfit tam lig senkronu tasks_assignments'a rakip
 * takım satırları da yazıyor — onlar puan durumu için orada, bildirim
 * konusu değiller).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { puanLigEtiketi } from "@/lib/puan-durumu";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const LOG_ACTION = "Maç Sonucu Bildirimi";
const LOG_ACTOR = "Sistem (Corumfit Senkron)";
/** Yalnız bu kadar günlük geçmiş taranır (bkz. dosya başı). */
const GERI_PENGERE_GUN = 7;
/** Tek senkronda gönderilecek en fazla sonuç bildirimi. */
const MAKS_BILDIRIM = 10;
/** Tarama sorgusunun üst sınırı (7 güne bu kadar maç sığmaz ama emniyet). */
const TARAMA_LIMITI = 200;

type SonucSatiri = {
  id: string;
  title: string | null;
  age_group: string | null;
  event_date: string | null;
  match_time: string | null;
  home_team: string | null;
  away_team: string | null;
  home_goals: number | string | null;
  away_goals: number | string | null;
  score: string | null;
  location: string | null;
};

type TokenRow = {
  expo_push_token: string;
  player_id: string | null;
  age_group: string | null;
};
type PlayerRow = {
  id: string;
  age_group: string | null;
  secondary_age_group: string | null;
};

// Türkiye daima UTC+3; saat dilimi kütüphanesi olmadan güvenli hesap
// (auto-notify'deki nowIstanbul'un tarih-üreten ikizi).
function bugunTR(): string {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function addDaysTR(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function tarihTR(dateStr: string): string {
  return dateStr.split("-").reverse().join(".");
}

// Bay maç filtresi: auto-notify/route.ts:46'daki regex ile birebir aynı
// (oraya dokunma yasağı var; kural değişirse iki taraf da güncellenmeli).
function bayMacMi(m: { title: string | null; location: string | null }): boolean {
  const txt = `${m.title || ""} ${m.location || ""}`.toLocaleUpperCase("tr-TR");
  return /(^|[\s\-/().])BAY([\s\-/().!]|$)/.test(txt);
}

// Corumfit tam-lig senkronu tüm liglerin maçlarını tasks_assignments'a
// yazıyor; sonuç bildirimi yalnız İkbal'in maçları içindir.
function ikbalMacMi(m: SonucSatiri): boolean {
  const txt = `${m.home_team || ""} ${m.away_team || ""} ${m.title || ""}`.toLocaleLowerCase(
    "tr-TR"
  );
  return txt.includes("ikbal");
}

// Tekrar-önleme anahtarı — id DEĞİL (mac-yenile satırları yeni id'lerle
// yeniden yaratıyor); senkronun kendi eşleştirme bileşimiyle uyumlu.
function bildirimAnahtari(m: SonucSatiri): string {
  const baslik = (m.title || "").trim().toLocaleLowerCase("tr-TR");
  const tarih = (m.event_date || "").slice(0, 10);
  const kategori = puanLigEtiketi(m.age_group).toLocaleLowerCase("tr-TR");
  return `skor:${baslik}__${tarih}__${kategori}`;
}

function skorSatiri(m: SonucSatiri): string {
  const hg = Number(m.home_goals);
  const ag = Number(m.away_goals ?? 0);
  const home = (m.home_team || "").trim();
  const away = (m.away_team || "").trim();
  if (home && away && Number.isFinite(hg)) {
    return `${home} ${hg}-${Number.isFinite(ag) ? ag : 0} ${away}`;
  }
  // Eski/el girişi satırlar: takım kolonları boş olabilir → başlık + score.
  return `${(m.title || "Maç").trim()} — ${m.score || `${m.home_goals ?? "?"}-${m.away_goals ?? "?"}`}`;
}

// auto-notify/route.ts:113 resolveTokens'ın birebir kopyası (kitle aynen
// zorunluluğu; kaynak dosyaya dokunulamıyor).
function resolveTokens(
  tokens: TokenRow[],
  players: PlayerRow[],
  groups: string[]
): string[] {
  const norm = (s?: string | null) => {
    const t = (s || "").trim();
    return t ? puanLigEtiketi(t) : "";
  };
  const groupSet = new Set(groups.map((g) => norm(g)).filter(Boolean));
  const playerIdByGroupHit = new Set<string>();
  for (const p of players) {
    if (
      (p.age_group && groupSet.has(norm(p.age_group))) ||
      (p.secondary_age_group && groupSet.has(norm(p.secondary_age_group)))
    ) {
      playerIdByGroupHit.add(p.id);
    }
  }
  return tokens
    .filter(
      (t) =>
        (t.age_group && groupSet.has(norm(t.age_group))) ||
        (t.player_id && playerIdByGroupHit.has(t.player_id))
    )
    .map((t) => t.expo_push_token);
}

// auto-notify/route.ts:64 sendExpoPush kopyası + tek iyileştirme:
// EXPO_ACCESS_TOKEN tanımlıysa kimlikli gönderim (club-push.ts:322-328'in
// yaptığı; kimliksiz Expo ~6 istek/dk sınırlıyor ve art arda maç
// bildirimlerinde 429 riski var).
async function sendExpoPush(
  tokens: string[],
  title: string,
  body: string
): Promise<number> {
  let sent = 0;
  const unique = Array.from(
    new Set(
      tokens.filter(
        (t) => t.startsWith("ExponentPushToken") || t.startsWith("ExpoPushToken")
      )
    )
  );
  const expoToken = (process.env.EXPO_ACCESS_TOKEN || "").trim();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(expoToken ? { Authorization: `Bearer ${expoToken}` } : {}),
        },
        body: JSON.stringify(
          chunk.map((to) => ({
            to,
            title,
            body,
            sound: "default",
            priority: "high",
          }))
        ),
      });
      if (res.ok) sent += chunk.length;
    } catch {
      // tek partinin kaybı diğer partileri engellemez
    }
  }
  return sent;
}

/**
 * Ana giriş noktası. HİÇBİR KOŞULDA THROW ETMEZ — bildirim katmanı
 * senkronu asla kıramaz. Dönen diziler insan-okur özet satırlarıdır ve
 * senkronun message'ına eklenir.
 */
export async function skorBildirimleriniGonder(
  supabase: SupabaseClient
): Promise<string[]> {
  try {
    const bugun = bugunTR();

    // 1) Sonucu dolu, son 7 güne ait maç satırları (tüm ligler; İkbal
    //    süzgeci aşağıda — görev tanımı gereği panelden elle girilen
    //    skorlar da bir sonraki senkronda buradan yakalanır).
    const { data: satirVeri, error: taramaHata } = await supabase
      .from("tasks_assignments")
      .select(
        "id,title,age_group,event_date,match_time,home_team,away_team,home_goals,away_goals,score,location"
      )
      .in("task_type", ["maç", "mac", "Mac", "match"])
      .not("home_goals", "is", null)
      .gte("event_date", addDaysTR(bugun, -GERI_PENGERE_GUN))
      .order("event_date", { ascending: false })
      .limit(TARAMA_LIMITI);
    if (taramaHata || !satirVeri) return [];

    const adaylar = (satirVeri as SonucSatiri[])
      .filter((m) => ikbalMacMi(m) && !bayMacMi(m) && m.event_date)
      .slice(0, MAKS_BILDIRIM);
    if (adaylar.length === 0) return [];

    // 2) Daha önce bildirilenleri TEK sorguyla çıkar (activity_logs izi).
    const anahtarlar = Array.from(new Set(adaylar.map(bildirimAnahtari)));
    const gonderilmis = new Set<string>();
    if (anahtarlar.length > 0) {
      const { data: izler } = await supabase
        .from("activity_logs")
        .select("details")
        .eq("action", LOG_ACTION)
        .in("details", anahtarlar);
      for (const iz of (izler || []) as Array<{ details: string | null }>) {
        if (iz.details) gonderilmis.add(iz.details);
      }
    }

    const yeni = adaylar.filter((m) => {
      const k = bildirimAnahtari(m);
      if (gonderilmis.has(k)) return false;
      gonderilmis.add(k); // aynı anahtarın ikinci satırı bu turda da geçmesin
      return true;
    });
    if (yeni.length === 0) return [];

    // 3) Kitle çözümü: auto-notify ile aynı iki sorgu, aynı eşleştirme.
    const [{ data: tokenRows }, { data: playerRows }] = await Promise.all([
      supabase
        .from("player_push_tokens")
        .select("expo_push_token,player_id,age_group"),
      supabase.from("players").select("id,age_group,secondary_age_group"),
    ]);
    const tokens = (tokenRows || []) as TokenRow[];
    const players = (playerRows || []) as PlayerRow[];

    const sonucSatirlari: string[] = [];
    for (const m of yeni) {
      const key = bildirimAnahtari(m);

      // İz ÖNCE yazılır (at-most-once): "TEK SEFERE MAHSUS" sözü,
      // gönderim kopsa bile tekrar göndermeme pahasına korunur.
      const { error: izHata } = await supabase
        .from("activity_logs")
        .insert({ action: LOG_ACTION, details: key, actor: LOG_ACTOR });
      if (izHata) {
        // İz yazılamadıysa tek-sefer garantisi kurulamaz → gönderme.
        sonucSatirlari.push(
          `Sonuç bildirimi atlandı (denetim kaydı yazılamadı): ${m.title}`
        );
        continue;
      }

      const hedefler = resolveTokens(
        tokens,
        players,
        m.age_group ? [m.age_group] : []
      );
      const sent = await sendExpoPush(
        hedefler,
        `⚽ Maç Sonucu: ${skorSatiri(m)}`,
        `${(m.age_group || "").trim()} • ${tarihTR(
          (m.event_date || "").slice(0, 10)
        )}${m.location ? ` • ${m.location}` : ""}`
      );
      sonucSatirlari.push(
        `Sonuç bildirimi ${sent} cihaza gönderildi (${skorSatiri(m)}).`
      );
    }
    return sonucSatirlari;
  } catch (e) {
    return [
      `Sonuç bildirimi adımı başarısız: ${
        e instanceof Error ? e.message : String(e)
      }`,
    ];
  }
}
