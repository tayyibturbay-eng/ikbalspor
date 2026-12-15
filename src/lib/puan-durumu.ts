/**
 * LİG PUAN DURUMU — tek hesaplama kaynağı.
 * Mobil depodaki src/lib/puan-durumu.ts ile BYTE-IDENTICAL kopyadır;
 * iki tarafta da aynı sıra/istatistik üretilsin diye ortaklaştırıldı.
 *
 * Oynanmış maçlardan (her iki skor da sayı) standart sıra üretir.
 * 3 puanlı sistem. Eşitlik bozma sırası (TFF ikili averaj önceliğiyle):
 *   1) Toplam puan
 *   2) Eşit puanlı grupların KENDİ ARASINDAKİ maçlarının puanı (ikili averaj)
 *   3) Kendi aralarındaki maçların averajı
 *   4) Genel averaj
 *   5) Atılan gol
 *   6) İsim (tr-TR)
 */

export type PuanMaaci = {
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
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
