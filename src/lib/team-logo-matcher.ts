const APP_ICON_URL = "/icon.png";

const TEAM_LOGO_FILES: Array<{ file: string; keywords: string[] }> = [
  {
    file: "alaca.png",
    keywords: ["alaca belediyespor", "alaca bld", "alaca spor", "alaca"],
  },
  {
    file: "anadolu.png",
    keywords: [
      "corum anadolu fk",
      "corum anadolu",
      "anadolu fk",
      "anadolu spor",
      "anadolu",
    ],
  },
  {
    file: "mimarsinan.png",
    keywords: [
      "genclik mimar sinan spor",
      "mimar sinan spor",
      "mimar sinan",
      "mimarsinan",
    ],
  },
  {
    file: "iskilipgücü.png",
    keywords: ["iskilipgucu", "iskilip gucu", "iskilip guc"],
  },
  {
    file: "iskilipspor.png",
    keywords: ["iskilipspor", "iskilip spor", "iskilip"],
  },
  {
    file: "kandiber.png",
    keywords: ["kandiberspor", "kandiber spor", "kandiber"],
  },
  {
    file: "vefa.jfif",
    keywords: ["corum vefa spor", "vefa spor", "vefa"],
  },
];

function normalizeForMatch(input: string): string {
  return input
    .toLocaleLowerCase("tr-TR")
    .replaceAll("ı", "i")
    .replaceAll("i̇", "i")
    .replaceAll("ğ", "g")
    .replaceAll("ü", "u")
    .replaceAll("ş", "s")
    .replaceAll("ö", "o")
    .replaceAll("ç", "c")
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
      return `/takim-logolari/${entry.file}`;
    }
  }

  return null;
}