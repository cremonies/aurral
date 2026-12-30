// Fork: MusicBrainz keeps each dub of a soundtrack as its own album, all titled alike
// ("Pocahontas" by Alan Menken, 1995, in Spanish, French, Hungarian…). Search and Match list
// them with nothing to tell them apart. Albums sharing a title are looked up in the catalogue
// to read their language; every result gets a label when one is clear, and albums in another
// language than the server's move after the rest.
import { getNormalizedText } from "../../lib/metadataRanking.ts";
import {
  languageName,
  languageOfAlbum,
  languageOfRelease,
  languageOfTitle,
  preferredLanguage,
} from "../../lib/language.ts";
import pMap from "p-map";
import { getAlbumByMbid } from "./providers/metadataProvider.ts";

const MAX_LOOKUPS = 16;
const LOOKUP_CONCURRENCY = 4;

type Titled = { id?: string | null; title?: string | null };

export async function withAlbumLanguages<T extends Titled>(
  items: T[],
  {
    preferred = preferredLanguage(),
    signal,
    hideOther = false,
  }: { preferred?: string; signal?: AbortSignal; hideOther?: boolean } = {},
) {
  const byTitle = new Map<string, number>();
  for (const item of items) {
    const key = getNormalizedText(item.title);
    byTitle.set(key, (byTitle.get(key) ?? 0) + 1);
  }
  const shared = items
    .filter((item) => item.id && (byTitle.get(getNormalizedText(item.title)) ?? 0) > 1)
    .slice(0, MAX_LOOKUPS);
  const looked = new Map<string, { code: string | null; foreign: boolean }>();
  await pMap(
    shared,
    async (item) => {
      const album = await getAlbumByMbid(String(item.id), { signal }).catch(() => null);
      if (album) looked.set(String(item.id), albumLanguage(album, preferred));
    },
    { concurrency: LOOKUP_CONCURRENCY },
  );
  const labelled = items.map((item) => {
    const found = item.id ? looked.get(item.id) : undefined;
    const code = found?.code ?? languageOfTitle(item.title);
    const foreign = found?.foreign ?? (code !== null && code !== preferred);
    return { item, code, foreign };
  });
  const own = labelled.filter(({ foreign }) => !foreign);
  // Search leaves other languages out, unless they are all there is; Match lists them last.
  const shown =
    hideOther && own.length > 0 ? own : [...own, ...labelled.filter(({ foreign }) => foreign)];
  return shown.map(({ item, code, foreign }) => ({
    ...item,
    language: languageName(code) ?? (foreign ? "Other languages" : null),
  }));
}

// An album mixing dubs (Hong Kong and Mexico in one) has no one language, but none of its
// releases is in the server's either.
function albumLanguage(album: Parameters<typeof languageOfAlbum>[0], preferred: string) {
  const code = languageOfAlbum(album);
  if (code) return { code, foreign: code !== preferred };
  const found = (album.releases ?? [])
    .map(languageOfRelease)
    .filter((language): language is string => language !== null);
  return { code: null, foreign: found.length > 0 && !found.includes(preferred) };
}
