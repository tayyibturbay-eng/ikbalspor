/**
 * LİG PUAN DURUMU — tek hesaplama kaynağı.
 * Mobil depodaki src/lib/puan-durumu.ts ile BYTE-IDENTICAL kopyadır;
 * iki tarafta da aynı sıra/istatistik üretilsin diye ortaklaştırıldı.
 *
 * Oynanmış maçlardan (her iki skor da sayı) standart sıra üretir.
 * 3 puanlı sistem. Eşitlik bozma sırası (TFF ikili averaj önceliyle):
 *   1) Toplam puan
 *   2) Eşit puanlı grupların KENDİ ARASINDAKİ maçlarının puanı (ikili averaj)
 *   3) Kendi aralarındaki maçların averajı
 *   4) Genel averaj
 *   5) Atılan gol
 *   6) İsim (tr-TR)
 *
 * Ligin A/B gibi ALT GRUPLARI olabiliyor: puanDurumuGruplari() maçları
 * gruplara ayırıp her grup için AYNI sıralama mantığıyla ayrı tablo üretir.
 */

export type PuanMaaci = {
  home: string;
  away: string;
  /**
   * OYNANMAMIŞ maç için NaN geçilir (Number.isFinite eler). Bileşenler
   * skoru boş satırları NaN + tarih ile taşır — BAŞLAMAMIŞ LİGLER çıktısı
   * bunun üzerine kurulur.
   */
  homeGoals: number;
  awayGoals: number;
  /**
   * A/B gibi alt grup etiketi. 2026-12-16'dan beri Corumfit senkronu
   * tasks_assignments.lig_grubu kolonuna yazar ("A Grubu"); bileşenler bu
   * kolonu doldurur. Boş geldikçe gruplar oynanan maçların bağlantısından
   * türetilir (puanDurumuGruplari'na bakın).
   */
  grup?: string | null;
  /** Maç tarihi (ISO "YYYY-MM-DD" veya timestamp). Oynanmamış satırlar için
   * BAŞLAMAMIŞ LİG kararında kullanılır: tarihi gelmemiş satırlar planlıdır. */
  tarih?: string | null;
};

export type PuanSatiri = {
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
};

export function puanDurumu(meslar: PuanMaaci[]): PuanSatiri[] {
  const map = new Map<string, PuanSatiri>();
  const get = (team: string): PuanSatiri => {
    const t = team.trim();
    let s = map.get(t);
    if (!s) {
      s = {
        team: t,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDiff: 0,
        points: 0,
      };
      map.set(t, s);
    }
    return s;
  };

  for (const m of meslar) {
    if (!m.home || !m.away) continue;
    if (!Number.isFinite(m.homeGoals) || !Number.isFinite(m.awayGoals)) continue;
    if (m.home.trim() === m.away.trim()) continue;
    const h = get(m.home);
    const a = get(m.away);
    h.played++;
    a.played++;
    h.goalsFor += m.homeGoals;
    h.goalsAgainst += m.awayGoals;
    a.goalsFor += m.awayGoals;
    a.goalsAgainst += m.homeGoals;
    if (m.homeGoals > m.awayGoals) {
      h.won++;
      h.points += 3;
      a.lost++;
    } else if (m.homeGoals < m.awayGoals) {
      a.won++;
      a.points += 3;
      h.lost++;
    } else {
      h.drawn++;
      a.drawn++;
      h.points++;
      a.points++;
    }
  }

  const rows = Array.from(map.values());
  for (const r of rows) r.goalDiff = r.goalsFor - r.goalsAgainst;

  // Eşit puanlı gruplarda İKİLİ AVERAJ önceliği (TFF): yalnız grubun
  // kendi arasındaki maçların puanı ve averajı, sonra genel averaj.
  const gecerliMeslar = meslar
    .filter(
      (m) =>
        m.home.trim() &&
        m.away.trim() &&
        m.home.trim() !== m.away.trim() &&
        Number.isFinite(m.homeGoals) &&
        Number.isFinite(m.awayGoals)
    )
    .map((m) => ({ ...m, home: m.home.trim(), away: m.away.trim() }));

  rows.sort((x, y) => y.points - x.points || x.team.localeCompare(y.team, "tr"));

  const sirali: PuanSatiri[] = [];
  let i = 0;
  while (i < rows.length) {
    let j = i;
    while (j < rows.length && rows[j].points === rows[i].points) j++;
    const grup = rows.slice(i, j);
    const adlar = new Set(grup.map((g) => g.team));
    const kasa = new Map<string, { p: number; av: number }>();
    const hesap = (t: string) => {
      let v = kasa.get(t);
      if (!v) {
        v = { p: 0, av: 0 };
        kasa.set(t, v);
      }
      return v;
    };
    for (const m of gecerliMeslar) {
      if (!adlar.has(m.home) || !adlar.has(m.away)) continue;
      const H = hesap(m.home);
      const A = hesap(m.away);
      H.av += m.homeGoals - m.awayGoals;
      A.av += m.awayGoals - m.homeGoals;
      if (m.homeGoals > m.awayGoals) H.p += 3;
      else if (m.homeGoals < m.awayGoals) A.p += 3;
      else {
        H.p += 1;
        A.p += 1;
      }
    }
    grup.sort((a, b) => {
      const A = kasa.get(a.team) ?? { p: 0, av: 0 };
      const B = kasa.get(b.team) ?? { p: 0, av: 0 };
      return (
        B.p - A.p ||
        B.av - A.av ||
        b.goalDiff - a.goalDiff ||
        b.goalsFor - a.goalsFor ||
        a.team.localeCompare(b.team, "tr")
      );
    });
    sirali.push(...grup);
    i = j;
  }
  return sirali;
}

/** Kulüp satırının indeksini bulur (küçük harfli alt dize, tr-TR). -1 yoksa. */
export function kulupSiraBul(rows: PuanSatiri[], isimArama: string): number {
  const needle = isimArama.toLocaleLowerCase("tr-TR");
  return rows.findIndex((r) => r.team.toLocaleLowerCase("tr-TR").includes(needle));
}

/** Grup bazlı puan durumu çıktısı: grup adı ("", tek grupsa) + tablo. */
export type PuanGrubu = {
  ad: string;
  takimSayisi: number;
  macAdedi: number;
  satirlar: PuanSatiri[];
  /**
   * false → BAŞLAMAMIŞ lig: hiç oynanmış maç yok; tablo planlanmış
   * (tarihi gelmemiş) maç satırlarındaki takımların 0/0/0/0 satırlarıdır.
   * true/undefined → normal (oynanmış maçlardan hesaplanmış) tablo.
   */
  basladiMi?: boolean;
};

const GRUP_HARFLERI = ["A", "B", "C", "D", "E", "F", "G", "H"];

/**
 * Bir ligin maçlarını A/B gibi ALT GRUPLARA böler; her grup için ayrı tablo
 * üretir (puanDurumu aynı, TFF ikili averaj dahil — bozulmaz).
 *
 * Grup karar sırası:
 *  0) Hiç OYNANMIŞ maç yok ama planlanmış (tarihi gelmemiş) satır varsa
 *     BAŞLAMAMIŞ LİG tablosu üretilir: o maçlardaki tüm takımlar
 *     0/0/0/0 satırlarla girer, basladiMi=false (bkz. PuanGrubu).
 *  1) TÜM geçerli maçlarda `grup` etiketi doluySA ÖNCE etikete göre bölünür
 *     (tasks_assignments.lig_grubu 2026-12-16 migration'ıyla dolu gelir;
 *     eski satırlarda boş kalabilir — o zaman 2'ye düşülür).
 *  2) Etiket yoksa gruplar OYNANAN maçların BAĞLANTI GRAFİĞİNDEN türetilir:
 *     kendi arasında oynayan takımlar birbirine bağlıdır; lig ikiye bölünmüşse
 *     grafiğin iki ayrı kümesi çıkar (Aralık 2026 verisinde U17 ve 1. Amatör
 *     gerçekten ikişer kümeye ayrılıyor, U14 tek küme). Bölme yalnız HER küme
 *     en az MIN_BILESSEN_TAKIM takım içerirse uygulanır — sezon başındaki
 *     geçici kopukluklar grup sanılmaz; iki küme playoff'ta karşılaşırsa
 *     bileşenler birleşir ve tek genel tablo doğru davranış olur.
 *  3) Bölünecek bir şey yoksa TEK tablo döner (ad: "").
 *
 * LİG BAŞLAMIŞSA yalnız skorlu maçlar kullanılır; oynanmamış maç ne tabloya
 * ne grup kararına girer (tek istisna 0. madde: lig HİÇ başlamamışsa
 * oynanmamış satırların kendisi tabloyu üretir). Bileşenler takım sayısına göre büyükten küçüğe, eşitlikte ilk takım
 * adına göre sıralanır ve "A GRUBU", "B GRUBU"… diye adlandırılır (etiket
 * türetilmiştir, Corumfit'in A/B eşleşmesiyle birebir olmak ZORUNDA değildir).
 */
const MIN_BILESSEN_TAKIM = 3;

/**
 * "BAY" bir takım DEĞİLDİR: bay geçen hafta satırları ("X - BAY") puana ve
 * grup kararına GİRMEZ; aksi halde tabloya hayalet "BAY" takımı eklenir.
 */
function bayTakimMi(ad: string): boolean {
  const a = ad.trim().toLocaleUpperCase("tr-TR");
  return (
    a === "BAY" ||
    /^BAY[\s).\-–—]/.test(a) ||
    /[\s(\-–—]BAY[).\s\-–—]*$/.test(a)
  );
}

export function puanDurumuGruplari(meslar: PuanMaaci[]): PuanGrubu[] {
  const gecerli = meslar.filter(
    (m) =>
      m.home.trim() &&
      m.away.trim() &&
      m.home.trim() !== m.away.trim() &&
      !bayTakimMi(m.home) &&
      !bayTakimMi(m.away) &&
      Number.isFinite(m.homeGoals) &&
      Number.isFinite(m.awayGoals)
  );

  const tabloYap = (ad: string, altMeslar: PuanMaaci[]): PuanGrubu => {
    const satirlar = puanDurumu(altMeslar);
    return {
      ad,
      takimSayisi: satirlar.length,
      macAdedi: altMeslar.length,
      satirlar,
      basladiMi: true,
    };
  };

  // 0) BAŞLAMAMIŞ LİG — hiç oynanmış maç yok ama planlanmış (tarihi
  //    gelmemiş ya da tarihi yazılmamış) maç satırları var: o maçlardaki
  //    TÜM takımlar 0/0/0/0 satırlarla tabloya girer ("puan durumu
  //    oluştur"). Grup etiketi varsa tablolara böler; bağlantı grafiği
  //    oynanmamış maçlardan türetilemeyeceği için tek tablo da olabilir.
  if (gecerli.length === 0) {
    const bugun = new Date().toISOString().slice(0, 10);
    const planli = meslar.filter((m) => {
      if (!m.home.trim() || !m.away.trim()) return false;
      if (m.home.trim() === m.away.trim()) return false;
      if (bayTakimMi(m.home) || bayTakimMi(m.away)) return false; // bay haftası
      if (Number.isFinite(m.homeGoals) || Number.isFinite(m.awayGoals))
        return false; // oynanmış sayılır
      const gun = (m.tarih || "").slice(0, 10);
      return !gun || gun >= bugun; // tarihi gelmemiş (veya tarihi yok)
    });
    if (planli.length === 0) return [];

    const sifirTabloYap = (ad: string, altMeslar: PuanMaaci[]): PuanGrubu => {
      const takimlar = Array.from(
        new Set(altMeslar.flatMap((m) => [m.home.trim(), m.away.trim()]))
      ).sort((a, b) => a.localeCompare(b, "tr"));
      return {
        ad,
        takimSayisi: takimlar.length,
        macAdedi: altMeslar.length,
        satirlar: takimlar.map((team) => ({
          team,
          played: 0,
          won: 0,
          drawn: 0,
          lost: 0,
          goalsFor: 0,
          goalsAgainst: 0,
          goalDiff: 0,
          points: 0,
        })),
        basladiMi: false,
      };
    };

    const hepsiGruplu = planli.every(
      (m) => (m.grup || "").trim().length > 0
    );
    if (hepsiGruplu) {
      const kovalar = new Map<string, PuanMaaci[]>();
      for (const m of planli) {
        const ad = (m.grup || "").trim().toLocaleUpperCase("tr-TR");
        const arr = kovalar.get(ad) ?? [];
        arr.push(m);
        kovalar.set(ad, arr);
      }
      if (kovalar.size > 1) {
        return Array.from(kovalar.keys())
          .sort((a, b) => a.localeCompare(b, "tr"))
          .map((ad) => sifirTabloYap(ad, kovalar.get(ad) ?? []));
      }
    }
    return [sifirTabloYap("", planli)];
  }

  // not: 0) bloğu erken döner; buradan sonrası yalnız OYNANMIŞ maçlar.

  // 1) Etiketli gruplar.
  const hepsiGruplu = gecerli.every((m) => (m.grup || "").trim().length > 0);
  if (hepsiGruplu) {
    const kovalar = new Map<string, PuanMaaci[]>();
    for (const m of gecerli) {
      const ad = (m.grup || "").trim().toLocaleUpperCase("tr-TR");
      const arr = kovalar.get(ad) ?? [];
      arr.push(m);
      kovalar.set(ad, arr);
    }
    if (kovalar.size > 1) {
      return Array.from(kovalar.keys())
        .sort((a, b) => a.localeCompare(b, "tr"))
        .map((ad) => tabloYap(ad, kovalar.get(ad) ?? []));
    }
  }

  // 1.5) KISMEN ETİKETLİ LİG + FİNAL ROTASI (U14 vakası, 20.12).
  // Corumfit'in final/eleme turu maçları başlıkta "FİNAL" taşımayabiliyor ve
  // etiketleyici bunları boş bırakıyor; etiket boş kalınca 1) düşüyor, final
  // maçları A ile B bileşenini birbirine bağlayıp LİGİ TEK KARIŞIK TABLOYA
  // çökertiyordu (puanDurumuGruplari başındaki U14 yorumu 16.12 verisiyle
  // yazılmıştı — final turu oynamaya başlayınca öngörü geçersizleşti).
  // Kural: boş maçlar İKİ FARKLI etiketli grubun takımları arasındaysa o maç
  // final/eleme turunundur; bu rotadaki takımların KENDİ ARASINDAKİ boş maçları
  // (aynı grubun iki finalisti finalde eşleşir) de aynı kovaya yazılır.
  // Boş maçlar rotanın dışına taşıyorsa (kalan > 0) hiçbir şeye dokunmadan
  // 2)'ye düşülür — risk alınmaz. Tam etiketli ligler 1)'den döndüğü için
  // bu banda hiç girmez; diğer liglerin çıktısı birebir korunur.
  // Sunum kuralı finalGrubuMu "final" alteti arar → "FİNAL GRUBU" uyar ✓.
  {
    const etiketli = gecerli.filter((m) => (m.grup || "").trim().length > 0);
    const etiketsiz = gecerli.filter(
      (m) => (m.grup || "").trim().length === 0
    );
    if (etiketli.length > 0 && etiketsiz.length > 0) {
      const takimGrubu = new Map<string, string>();
      for (const m of etiketli) {
        const ad = (m.grup || "").trim();
        for (const t of [m.home.trim(), m.away.trim()]) {
          if (!takimGrubu.has(t)) takimGrubu.set(t, ad);
        }
      }
      const finalRotasi = new Set<string>();
      for (const m of etiketsiz) {
        const gh = takimGrubu.get(m.home.trim());
        const ga = takimGrubu.get(m.away.trim());
        if (gh && ga && gh !== ga) {
          finalRotasi.add(m.home.trim());
          finalRotasi.add(m.away.trim());
        }
      }
      const finalMeslari = etiketsiz.filter(
        (m) =>
          finalRotasi.has(m.home.trim()) && finalRotasi.has(m.away.trim())
      );
      const kalan = etiketsiz.length - finalMeslari.length;
      if (finalRotasi.size >= 4 && finalMeslari.length > 0 && kalan === 0) {
        const kovalar = new Map<string, PuanMaaci[]>();
        for (const m of etiketli) {
          const ad = (m.grup || "").trim().toLocaleUpperCase("tr-TR");
          const arr = kovalar.get(ad) ?? [];
          arr.push(m);
          kovalar.set(ad, arr);
        }
        kovalar.set("FİNAL GRUBU", finalMeslari);
        return Array.from(kovalar.keys())
          .sort((a, b) => {
            const aS = a === "FİNAL GRUBU" ? 1 : 0;
            const bS = b === "FİNAL GRUBU" ? 1 : 0;
            return aS - bS || a.localeCompare(b, "tr");
          })
          .map((ad) => tabloYap(ad, kovalar.get(ad) ?? []));
      }
    }
  }

  // 2) Birleşen-kümeler (union-find) — oynanan maçların bağlantı grafiği.
  const parent = new Map<string, string>();
  const kokBul = (x: string): string => {
    let kok = x;
    let p = parent.get(kok);
    while (p !== undefined && p !== kok) {
      kok = p;
      p = parent.get(kok);
    }
    parent.set(x, kok);
    return kok;
  };
  for (const m of gecerli) {
    const h = m.home.trim();
    const d = m.away.trim();
    if (!parent.has(h)) parent.set(h, h);
    if (!parent.has(d)) parent.set(d, d);
    const kh = kokBul(h);
    const kd = kokBul(d);
    if (kh !== kd) parent.set(kh, kd);
  }
  const kumeler = new Map<string, string[]>();
  for (const takim of parent.keys()) {
    const kok = kokBul(takim);
    const arr = kumeler.get(kok) ?? [];
    arr.push(takim);
    kumeler.set(kok, arr);
  }
  const kumeListesi = Array.from(kumeler.values());

  const bolunebilir =
    kumeListesi.length > 1 &&
    kumeListesi.every((k) => k.length >= MIN_BILESSEN_TAKIM);
  if (!bolunebilir) {
    return [tabloYap("", gecerli)];
  }

  kumeListesi.sort((a, b) => {
    if (a.length !== b.length) return b.length - a.length;
    const an = [...a].sort((x, y) => x.localeCompare(y, "tr"))[0] ?? "";
    const bn = [...b].sort((x, y) => x.localeCompare(y, "tr"))[0] ?? "";
    return an.localeCompare(bn, "tr");
  });

  return kumeListesi.map((takimlar, i) => {
    const ad = `${GRUP_HARFLERI[i] ?? String(i + 1)} GRUBU`;
    const adSet = new Set(takimlar);
    const altMeslar = gecerli.filter(
      (m) => adSet.has(m.home.trim()) && adSet.has(m.away.trim())
    );
    return tabloYap(ad, altMeslar);
  });
}

/**
 * Fikstür satırının yaş-grubu alanını puan durumu LİG kovası etiketine
 * çevirir ("U14" → "U14 LİGİ", "SÜPER AMATÖR…" → "SÜPER AMATÖR LİGİ"…).
 * Web fikstür sayfası ile mobil puan kartı AYNI kovaları kullansın diye
 * bu kütüphanede durur.
 */
export function puanLigEtiketi(raw?: string | null): string {
  const cleaned = (raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleUpperCase("tr-TR");
  if (!cleaned) return "GENEL";
  if (/\bU14\b/.test(cleaned)) return "U14 LİGİ";
  if (/\bU15\b/.test(cleaned)) return "U15 LİGİ";
  if (/\bU17\b/.test(cleaned)) return "U17 LİGİ";
  if (/\bU19\b/.test(cleaned)) return "U19 LİGİ";
  if (/\bU13\b/.test(cleaned)) return "U13 LİGİ";
  if (/\bU11\b/.test(cleaned)) return "U11 LİGİ";
  if (/SÜPER\s+AMATÖR/.test(cleaned)) return "SÜPER AMATÖR LİGİ";
  if (/1\s*\.\s*AMATÖR/.test(cleaned)) return "1. AMATÖR KÜME";
  return cleaned;
}
