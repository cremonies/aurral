// Fork: MusicBrainz keeps each dub of a soundtrack as its own album, all titled alike
// ("Pocahontas" by Alan Menken, 1995, in Spanish, French, Hungarian…). Search and Match list
// them with nothing to tell them apart. Albums sharing a title are looked up in the catalogue
// to read their language; every result gets a label when one is clear, and albums in another
// language than the server's move after the rest.
import { getNormalizedText } from "../../lib/metadataRanking.ts";
import {
  languageName,
  languageOfAlbum,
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
  { preferred = preferredLanguage(), signal }: { preferred?: string; signal?: AbortSignal } = {},
) {
  const byTitle = new Map<string, number>();
  for (const item of items) {
    const key = getNormalizedText(item.title);
    byTitle.set(key, (byTitle.get(key) ?? 0) + 1);
  }
  const shared = items
    .filter((item) => item.id && (byTitle.get(getNormalizedText(item.title)) ?? 0) > 1)
    .slice(0, MAX_LOOKUPS);
  const looked = new Map<string, string | null>();
  await pMap(
    shared,
    async (item) => {
      const album = await getAlbumByMbid(String(item.id), { signal }).catch(() => null);
      looked.set(String(item.id), album ? languageOfAlbum(album) : null);
    },
    { concurrency: LOOKUP_CONCURRENCY },
  );
  const labelled = items.map((item) => {
    const code = (item.id && looked.get(item.id)) ?? languageOfTitle(item.title);
    return { item, code };
  });
  const other = (code: string | null) => code !== null && code !== preferred;
  return [
    ...labelled.filter(({ code }) => !other(code)),
    ...labelled.filter(({ code }) => other(code)),
  ].map(({ item, code }) => ({ ...item, language: languageName(code) }));
}
