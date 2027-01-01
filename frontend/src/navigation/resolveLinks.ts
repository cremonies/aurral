import { GUEST } from "../utils/server.ts";
import { queryOptions } from "@tanstack/react-query";
import { parseResponse } from "hono/client";

type MaybeId = string | number | null | undefined;
type MaybeText = string | null | undefined;
import { discoveryClient } from "../utils/api/clients/discovery.ts";
import { getLibraryPage, lookupArtistInLibrary } from "../utils/api/endpoints/library.ts";
import { albumPath } from "../../../lib/albumPath.ts";
import {
  findLibraryAlbumByName,
  findLibraryArtistByName,
  libraryRecordId,
} from "../utils/libraryTrackNavigation.ts";

export const RESOLVE_KINDS = [
  "artist",
  "album",
  ...(!GUEST ? ["library-artist", "library-album"] : []),
];

const text = (value: unknown) => String(value ?? "").trim();

const buildPath = (kind: string, params: Record<string, unknown>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (text(value)) search.set(key, text(value));
  }
  return `/go/${kind}?${search}`;
};

export const resolveArtistPath = ({ name }: { name?: MaybeText }) =>
  text(name) ? buildPath("artist", { name }) : null;

export const resolveAlbumPath = ({
  artistName,
  albumName,
  deezerAlbumId,
  trackName,
}: {
  artistName?: MaybeText;
  albumName?: MaybeText;
  deezerAlbumId?: MaybeId;
  trackName?: MaybeText;
}) =>
  text(artistName) && text(albumName)
    ? buildPath("album", {
        artist: artistName,
        name: albumName,
        deezer: deezerAlbumId,
        track: trackName,
      })
    : null;

export const resolveLibraryArtistPath = ({ mbid, name }: { mbid?: MaybeText; name?: MaybeText }) =>
  text(mbid) || text(name) ? buildPath("library-artist", { mbid, name }) : null;

export const resolveLibraryAlbumPath = ({
  mbid,
  name,
  artistName,
}: {
  mbid?: MaybeText;
  name?: MaybeText;
  artistName?: MaybeText;
}) =>
  text(mbid) || text(name) ? buildPath("library-album", { mbid, name, artist: artistName }) : null;

const releaseTarget = (
  artistMbid: string,
  albumMbid: string,
  artistName: string,
  albumName: string,
) => ({
  to: albumPath(albumMbid),
  state: {
    artistMbid,
    artistName,
    focusReleaseGroup: { id: albumMbid, title: albumName || "" },
  },
});

type ResolvedLink = {
  to: string;
  state?: ReturnType<typeof releaseTarget>["state"] | { artistName: string };
  notice?: string | null;
};

const notFound = (message: string) => Object.assign(new Error(message), { resolveNotFound: true });

function buildCatalogLinkQuery(kind: string, params: URLSearchParams) {
  const isAlbum = kind === "album";
  const artistName = text(isAlbum ? params.get("artist") : params.get("name"));
  const albumName = isAlbum ? text(params.get("name")) : "";
  return {
    artistName,
    albumName,
    query: {
      artist: artistName || undefined,
      album: albumName || undefined,
      albumId: (isAlbum && text(params.get("deezer"))) || undefined,
      track: (isAlbum && text(params.get("track"))) || undefined,
    },
  };
}

export function resolveCatalogIds(
  query: ReturnType<typeof buildCatalogLinkQuery>["query"],
  signal?: AbortSignal,
) {
  return parseResponse(discoveryClient.playlists.links.$get({ query }, { init: { signal } }));
}

async function resolveCatalog(
  kind: string,
  params: URLSearchParams,
  signal: AbortSignal | undefined,
) {
  const { artistName, albumName, query } = buildCatalogLinkQuery(kind, params);
  const { artistMbid, albumMbid } = await resolveCatalogIds(query, signal);
  if (!artistMbid) throw notFound(`Couldn't find ${artistName} in MusicBrainz`);
  if (kind === "album" && albumMbid) {
    return releaseTarget(artistMbid, albumMbid, artistName, albumName);
  }
  return {
    to: `/artist/${artistMbid}`,
    state: { artistName },
    notice: kind === "album" ? `Couldn't find ${albumName}. Opened ${artistName} instead.` : null,
  };
}

async function resolveLibraryArtist(params: URLSearchParams, signal: AbortSignal | undefined) {
  const mbid = text(params.get("mbid"));
  const name = text(params.get("name"));
  let libraryId = null;
  if (mbid) {
    const lookup = await lookupArtistInLibrary(mbid, { signal }).catch(() => null);
    libraryId = lookup?.libraryArtistId || lookup?.artist?.libraryId || null;
  }
  if (!libraryId && name) {
    const page = await getLibraryPage(
      { kind: "artists", page: 1, pageSize: 100, query: name, availableOnly: false },
      { signal },
    ).catch(() => null);
    libraryId = libraryRecordId(findLibraryArtistByName(page?.artists, name));
  }
  if (libraryId) return { to: `/library/artist/${encodeURIComponent(libraryId)}` };
  return catalogArtist(mbid, name, params, signal);
}

// Fork: the Library lists album artists, so a song's other singers (Dwayne Johnson on
// Moana) have no Library page. Their catalogue page still lists what the Library holds.
function catalogArtist(
  mbid: string,
  name: string,
  params: URLSearchParams,
  signal: AbortSignal | undefined,
) {
  if (mbid) return { to: `/artist/${encodeURIComponent(mbid)}`, state: { artistName: name } };
  if (name) return resolveCatalog("artist", params, signal);
  throw notFound("Couldn't find this artist in your library");
}

async function resolveLibraryAlbum(params: URLSearchParams, signal: AbortSignal | undefined) {
  const mbid = text(params.get("mbid"));
  const name = text(params.get("name"));
  if (mbid) return { to: albumPath(mbid) };
  let libraryId = null;
  if (name) {
    const page = await getLibraryPage(
      { kind: "albums", page: 1, pageSize: 100, query: name, availableOnly: false },
      { signal },
    ).catch(() => null);
    libraryId = libraryRecordId(
      findLibraryAlbumByName(page?.albums, name, text(params.get("artist"))),
    );
  }
  if (libraryId) return { to: albumPath(libraryId) };
  // Fork: a playlist names the album as its source did ("Hercules (Original Motion Picture
  // Soundtrack)"), not as the Library filed it, so a name search can miss. The catalogue
  // finds the album by its artist and name.
  if (name && text(params.get("artist"))) return resolveCatalog("album", params, signal);
  throw notFound(`Couldn't find ${name || "this album"} in your library`);
}

function resolveLinkTarget(
  kind: string,
  params: URLSearchParams,
  { signal }: { signal?: AbortSignal } = {},
): Promise<ResolvedLink> {
  if (kind === "artist" || kind === "album") return resolveCatalog(kind, params, signal);
  if (kind === "library-artist") return resolveLibraryArtist(params, signal);
  if (kind === "library-album") return resolveLibraryAlbum(params, signal);
  return Promise.reject(notFound("This link isn't valid"));
}

export const resolveLinkQueryOptions = (kind: string, search: string | URLSearchParams) => {
  const params = new URLSearchParams(search);
  params.sort();
  return queryOptions({
    queryKey: ["navigation", "resolve", kind, params.toString()],
    queryFn: ({ signal }) => resolveLinkTarget(kind, params, { signal }),
    enabled: RESOLVE_KINDS.includes(kind),
    staleTime: 5 * 60 * 1000,
  });
};
