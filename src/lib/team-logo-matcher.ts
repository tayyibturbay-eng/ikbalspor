const APP_ICON_URL = "/icon.png";

const TEAM_LOGO_FILES: Array<{ file: string; keywords: string[] }> = [
  {
    file: "Alaca Bld. Gençlik Spor.png",
    keywords: [
      "alaca bld genclik spor",
      "alaca belediyespor",
      "alaca bld",
      "alaca genclik",
      "alaca spor",
      "alaca",
    ],
  },
  {
    file: "Çorum Anadolu FK..png",
    keywords: [
      "corum anadolu fk",
      "corum anadolu",
      "anadolu fk",
      "anadolu spor",
      "anadolu",
    ],
  },
  {
    file: "İskilip Gücü Spor.png",
    keywords: [
      "iskilip gucu spor",
      "iskilipgucu",
      "iskilip gucu",
      "iskilip guc",
    ],
  },
  {
    file: "Gençlik Mimar Sinan Spor.png",
    keywords: [
      "genclik mimar sinan spor",
      "mimar sinan spor",
      "mimar sinan",
      "mimarsinan",
    ],
  },
  {
    file: "İskilip Spor.png",
    keywords: ["iskilip spor", "iskilipspor", "iskilip"],
  },
  {
    file: "Osmancık Kandiber Spor.png",
    keywords: [
      "osmancik kandiber spor",
      "kandiber spor",
      "kandiberspor",
      "kandiber",
    ],
  },
  {
    file: "Gençlerbirliği Spor.png",
    keywords: ["genclerbirligi spor", "genclerbirligi"],
  },
  {
    file: "Gülabibey Gençlik Spor.png",
    keywords: [
      "gulabibey genclik spor",
      "gulabibey spor",
      "gulabibey",
    ],
  },
  {
    file: "Vefa Gençlik Spor.png",
    keywords: [
      "vefa genclik spor",
      "corum vefa spor",
      "vefa spor",
      "vefa",
    ],
  },
  {
    file: "H.E. Kültür Spor.png",
    keywords: ["h e kultur spor", "kultur spor", "kultur"],
  },
  {
    file: "Düvenci Bld.Spor.png",
    keywords: [
      "duvenci bld spor",
      "duvenci bld",
      "duvenci spor",
      "duvenci",
    ],
  },
  {
    file: "Sungurlu Bld.Spor.png",
    keywords: [
      "sungurlu bld spor",
      "sungurlu bld",
      "sungurlu spor",
      "sungurlu",
    ],
  },
  {
    file: "Çorum Buhara Spor.png",
    keywords: ["corum buhara spor", "buhara spor", "buhara"],
  },
  {
    file: "Dodurga Bld. Beyliği Spor.png",
    keywords: [
      "dodurga bld beyligi spor",
      "dodurga beyligi spor",
      "dodurga bld",
      "dodurga",
    ],
  },
];

function normalizeForMatch(input: string): string {
  return input
    .toLocaleLowerCase("tr-TR")
    .replaceAll("Ä±", "i")
    .replaceAll("i\u0307", "i")
    .replaceAll("ÄŸ", "g")
    .replaceAll("Ã¼", "u")
    .replaceAll("ÅŸ", "s")
    .replaceAll("Ã¶", "o")
    .replaceAll("Ã§", "c")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isIkbalTeamName(teamName?: string | null): boolean {
  if (!teamName) return false;
  const norm = normalizeForMatch(teamName);
  return (
    norm.includes("ikbal spor") ||
    norm.includes("ikbalspor") ||
    norm.includes("corum ikbal") ||
    /\bikbal\b/.test(norm)
  );
}

export function resolveTeamLogoUrl(teamName?: string | null): string | null {
  if (!teamName || !teamName.trim()) return null;
  if (isIkbalTeamName(teamName)) {
    return APP_ICON_URL;
  }

  const norm = normalizeForMatch(teamName);
  for (const entry of TEAM_LOGO_FILES) {
    const matched = entry.keywords.some((kw) => {
      const cleanKw = normalizeForMatch(kw);
      return cleanKw.length > 0 && norm.includes(cleanKw);
    });
    if (matched) {
      return `/takim-logolari/${encodeURIComponent(entry.file)}`;
    }
  }

  return null;
}