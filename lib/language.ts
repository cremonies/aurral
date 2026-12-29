// Fork: the catalogue records no language for albums or songs, so it is read from clues: the
// writing system of titles, words that name a dub ("Banda sonora en español"), and releases
// sold in a single country. A clue that doesn't settle it gives null, never a guess.

export const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  nl: "Dutch",
  da: "Danish",
  sv: "Swedish",
  no: "Norwegian",
  fi: "Finnish",
  pl: "Polish",
  hu: "Hungarian",
  cs: "Czech",
  tr: "Turkish",
  ru: "Russian",
  el: "Greek",
  he: "Hebrew",
  ar: "Arabic",
  th: "Thai",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  hi: "Hindi",
};

const SCRIPTS: [RegExp, string][] = [
  [/[\u3040-\u30ff]/u, "ja"],
  [/[\uac00-\ud7af\u1100-\u11ff]/u, "ko"],
  [/[\u4e00-\u9fff]/u, "zh"],
  [/[\u0400-\u04ff]/u, "ru"],
  [/[\u0370-\u03ff]/u, "el"],
  [/[\u0590-\u05ff]/u, "he"],
  [/[\u0600-\u06ff]/u, "ar"],
  [/[\u0e00-\u0e7f]/u, "th"],
  [/[\u0900-\u097f]/u, "hi"],
];

// Words a dubbed release puts in its title.
const TITLE_WORDS: [RegExp, string][] = [
  [/\b(?:en español|banda sonora|castellano)\b/iu, "es"],
  [/\b(?:en français|bande originale|version française|québécoise)\b/iu, "fr"],
  [/\b(?:deutsch(?:e|er|en)?|filmmusik|original film-?soundtrack)\b/iu, "de"],
  [/\b(?:colonna sonora|italiano|in italiano)\b/iu, "it"],
  [/\b(?:trilha sonora|português|brasileira)\b/iu, "pt"],
  [/\b(?:nederlandstalige|originele|nederlands)\b/iu, "nl"],
  [/\b(?:dansk|danske)\b/iu, "da"],
  [/\b(?:svenska|svensk)\b/iu, "sv"],
  [/\b(?:norsk|norske)\b/iu, "no"],
  [/\b(?:suomi|suomeksi)\b/iu, "fi"],
  [/\b(?:polsk|polska|polskiej)\b/iu, "pl"],
  [/\b(?:magyarul|eredeti filmzene)\b/iu, "hu"],
  [/\b(?:česk[áéy])\b/iu, "cs"],
  [/\b(?:türkçe)\b/iu, "tr"],
  [/\((?:mandarin|cantonese|taiwanese)\b/iu, "zh"],
  [/\((?:japanese)\b/iu, "ja"],
  [/\((?:korean)\b/iu, "ko"],
  [/\((?:thai)\b/iu, "th"],
  [/\((?:spanish|latin american)\b/iu, "es"],
  [/\((?:french)\b/iu, "fr"],
  [/\((?:german)\b/iu, "de"],
];

const COUNTRIES: Record<string, string> = {
  us: "en",
  "united states": "en",
  gb: "en",
  "united kingdom": "en",
  ca: "en",
  canada: "en",
  au: "en",
  australia: "en",
  ie: "en",
  ireland: "en",
  nz: "en",
  "new zealand": "en",
  es: "es",
  spain: "es",
  mx: "es",
  mexico: "es",
  ar: "es",
  argentina: "es",
  fr: "fr",
  france: "fr",
  de: "de",
  germany: "de",
  at: "de",
  austria: "de",
  it: "it",
  italy: "it",
  br: "pt",
  brazil: "pt",
  pt: "pt",
  portugal: "pt",
  nl: "nl",
  netherlands: "nl",
  dk: "da",
  denmark: "da",
  se: "sv",
  sweden: "sv",
  no: "no",
  norway: "no",
  fi: "fi",
  finland: "fi",
  pl: "pl",
  poland: "pl",
  hu: "hu",
  hungary: "hu",
  cz: "cs",
  czechia: "cs",
  "czech republic": "cs",
  tr: "tr",
  turkey: "tr",
  ru: "ru",
  russia: "ru",
  gr: "el",
  greece: "el",
  il: "he",
  israel: "he",
  th: "th",
  thailand: "th",
  jp: "ja",
  japan: "ja",
  kr: "ko",
  "south korea": "ko",
  tw: "zh",
  taiwan: "zh",
  hk: "zh",
  "hong kong": "zh",
  cn: "zh",
  china: "zh",
};

// AURRAL_LANGUAGE, set by the server's admin (an ISO 639-1 code such as "en" or "es").
export function preferredLanguage(
  value = typeof process === "undefined" ? undefined : process.env.AURRAL_LANGUAGE,
) {
  const code = String(value || "en")
    .trim()
    .toLowerCase()
    .slice(0, 2);
  return LANGUAGE_NAMES[code] ? code : "en";
}

export const languageName = (code: string | null | undefined) =>
  code ? (LANGUAGE_NAMES[code] ?? null) : null;

// The language a title's writing system or dub words give, or null.
export function languageOfTitle(title: unknown) {
  const text = String(title ?? "");
  if (!text.trim()) return null;
  for (const [pattern, code] of SCRIPTS) if (pattern.test(text)) return code;
  for (const [pattern, code] of TITLE_WORDS) if (pattern.test(text)) return code;
  return null;
}

type ReleaseClues = {
  title?: unknown;
  country?: readonly string[] | null;
  tracks?: readonly { title?: unknown }[] | null;
};

const countryLanguage = (country: string) =>
  COUNTRIES[
    country
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, "")
  ] ?? null;

// A release's language: its title, then most of its track titles, then the one language of
// the countries it was sold in.
export function languageOfRelease(release: ReleaseClues) {
  const fromTitle = languageOfTitle(release.title);
  if (fromTitle) return fromTitle;
  const tracks = release.tracks ?? [];
  if (tracks.length > 0) {
    const counts = new Map<string, number>();
    for (const track of tracks) {
      const code = languageOfTitle(track.title);
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    const [top] = [...counts].sort((a, b) => b[1] - a[1]);
    if (top && top[1] * 2 > tracks.length) return top[0];
  }
  const countries = new Set(
    (release.country ?? []).map(countryLanguage).filter((code): code is string => code !== null),
  );
  return countries.size === 1 ? ([...countries][0] ?? null) : null;
}

// An album's language: the one language all of its releases that have one agree on.
export function languageOfAlbum(album: { title?: unknown; releases?: readonly ReleaseClues[] }) {
  const fromTitle = languageOfTitle(album.title);
  if (fromTitle) return fromTitle;
  const found = new Set(
    (album.releases ?? []).map(languageOfRelease).filter((code): code is string => code !== null),
  );
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

// Whether a song or album title is plainly in another language than the preferred one.
export const isOtherLanguage = (title: unknown, preferred = preferredLanguage()) => {
  const code = languageOfTitle(title);
  return code !== null && code !== preferred;
};
