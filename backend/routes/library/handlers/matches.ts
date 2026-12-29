import { Hono } from "hono";
import * as v from "valibot";
import { asAppError } from "../../../../lib/errors.ts";
import { UUID_REGEX } from "../../../../lib/uuid.ts";
import { isVariousArtistsCredit } from "../../../../lib/artistCredit.ts";
import { db } from "../../../config/db-sqlite.ts";
import type { LibraryAlbumsRow, LibraryArtistsRow } from "../../../db/rows.ts";
import { noCache } from "../../../middleware/cacheHeaders.ts";
import { requireAuth, requirePermission } from "../../../middleware/guards.ts";
import type { AppEnv } from "../../../middleware/requestUser.ts";
import { validate } from "../../../middleware/validate.ts";
import { buildImageProxyUrl } from "../../../services/imageProxyService.ts";
import { selectBestArtistImage } from "../../../services/imageRanking.ts";
import {
  setLibraryAlbumReleaseGroup,
  setLibraryArtistMbid,
} from "../../../services/libraryMediaStore.ts";
import { recordCatalogGenres } from "../../../services/libraryCatalogGenres.ts";
import {
  getAlbumByMbid,
  getArtistByMbid,
  isMetadataNotFoundError,
  listArtistAlbums,
  searchAlbums,
  searchArtists,
} from "../../../services/providers/metadataProvider.ts";
import { libraryManager } from "../../../services/libraryManager.ts";
import {
  editionHoldingFiles,
  ownedRecordings,
  resolveAlbumMbid,
} from "../../../services/library/rematch.ts";
import { withAlbumLanguages } from "../../../services/albumLanguages.ts";
import { withCoverUrls } from "../../../services/releaseGroupCoverService.ts";
import { listTrackMatches, matchLibraryTrack } from "../../../services/libraryFiles/trackMatch.ts";

const MATCH_LIMIT = 12;
const providerUnavailable = { error: "Could not reach the metadata provider. Try again." };

const matchQuery = v.object({ q: v.optional(v.pipe(v.string(), v.trim())) });
const mbidInput = v.object({ mbid: v.optional(v.nullable(v.string())) });

const readMbid = (raw: string | null | undefined) =>
  typeof raw === "string" ? raw.trim().toLowerCase() : null;

const libraryIdsByMbid = (
  table: "library_artists" | "library_albums",
  column: "mbid" | "release_group_mbid",
  ids: string[],
) =>
  new Map(
    ids.length
      ? db
          .prepare<string[], { id: number; mbid: string }>(
            `SELECT id, ${column} AS mbid FROM ${table} WHERE ${column} IN (${ids.map(() => "?").join(",")})`,
          )
          .all(...ids)
          .map((row) => [row.mbid, row.id])
      : [],
  );

async function artistMatches(artist: LibraryArtistsRow, query: string) {
  const { items } = await searchArtists(query || artist.name, {
    limit: MATCH_LIMIT,
    throwOnFailure: true,
  });
  const inLibrary = libraryIdsByMbid(
    "library_artists",
    "mbid",
    items.map((item) => item.id),
  );
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    disambiguation: item.disambiguation || null,
    type: item.type || null,
    imageUrl: selectBestArtistImage(item.images)?.url || null,
    libraryArtistId: inLibrary.get(item.id) ?? null,
  }));
}

async function albumMatches(
  album: LibraryAlbumsRow & { artist_name: string; artist_mbid: string | null },
  query: string,
) {
  // Fork: Various Artists' discography is every compilation ever, so it never holds the album;
  // a typed query searches instead of filtering the discography.
  const discography =
    Boolean(album.artist_mbid) &&
    !isVariousArtistsCredit(album.artist_name, album.artist_mbid) &&
    !query;
  const candidates = discography
    ? withCoverUrls(
        (await listArtistAlbums(album.artist_mbid ?? "")).map((entry) => ({
          ...entry,
          releaseDate: entry.firstReleaseDate,
          coverUrl: buildImageProxyUrl(entry.cover),
        })),
        (entry) => ({ artistName: entry.artistName, albumTitle: entry.title }),
      )
    : (
        await searchAlbums(query || album.title, {
          artistName: album.artist_name,
          limit: MATCH_LIMIT,
          throwOnFailure: true,
          musicbrainzFallback: false,
        })
      ).items;
  const inLibrary = libraryIdsByMbid(
    "library_albums",
    "release_group_mbid",
    candidates.map((entry) => entry.id).filter((id): id is string => Boolean(id)),
  );
  const labelled = await withAlbumLanguages<(typeof candidates)[number]>(candidates);
  return {
    source: discography ? ("discography" as const) : ("search" as const),
    items: labelled.flatMap((entry) =>
      entry.id
        ? [
            {
              id: entry.id,
              title: entry.title || "Untitled",
              type: entry.type || "Album",
              secondaryTypes: entry.secondaryTypes.filter(
                (type): type is string => typeof type === "string",
              ),
              year: entry.releaseDate?.slice(0, 4) || null,
              coverUrl: entry.coverUrl,
              libraryAlbumId: inLibrary.get(entry.id) ?? null,
              language: entry.language,
            },
          ]
        : [],
    ),
  };
}

// Fork: a match moves the album to the edition holding its files and retags them, so the
// files follow the match. A failed retag keeps the match and says why.
async function retagMatchedAlbum(
  albumId: number,
  album: Awaited<ReturnType<typeof getAlbumByMbid>>,
) {
  try {
    const edition = editionHoldingFiles(album, ownedRecordings(albumId));
    const result = edition
      ? await libraryManager.setAlbumEdition(String(albumId), edition.id)
      : await libraryManager.refreshAlbumTags(String(albumId));
    if ("error" in result) return { ok: false as const, error: result.error };
    return { ok: true as const, releaseMbid: result.releaseMbid, edition: edition?.id ?? null };
  } catch (error) {
    return { ok: false as const, error: asAppError(error)?.message || "Retag failed" };
  }
}

export default new Hono<AppEnv>()
  .basePath("/library")
  .get(
    "/artists/:id/matches",
    noCache,
    requireAuth,
    requirePermission("editArtistMetadata"),
    validate("query", matchQuery),
    async (c) => {
      const artist = db
        .prepare<[number], LibraryArtistsRow>("SELECT * FROM library_artists WHERE id = ?")
        .get(Number(c.req.param("id")));
      if (!artist) return c.json({ error: "Artist not found" }, 404);
      try {
        return c.json({ items: await artistMatches(artist, c.req.valid("query").q ?? "") }, 200);
      } catch {
        return c.json(providerUnavailable, 503);
      }
    },
  )
  .put(
    "/artists/:id/mbid",
    requireAuth,
    requirePermission("editArtistMetadata"),
    validate("json", mbidInput),
    async (c) => {
      const artistId = Number(c.req.param("id"));
      const mbid = readMbid(c.req.valid("json").mbid);
      if (!Number.isSafeInteger(artistId) || (mbid !== null && !UUID_REGEX.test(mbid))) {
        return c.json({ error: "A MusicBrainz artist ID or null is required" }, 400);
      }
      let musicbrainzName = null;
      let matchedArtistGenres: string[] | null = null;
      if (mbid) {
        try {
          const fetchedArtist = await getArtistByMbid(mbid);
          musicbrainzName = fetchedArtist.name || null;
          matchedArtistGenres = fetchedArtist.genres;
        } catch (error) {
          if (isMetadataNotFoundError(error)) {
            return c.json({ error: "MusicBrainz has no artist with that ID" }, 404);
          }
          return c.json(providerUnavailable, 503);
        }
      }
      const result = setLibraryArtistMbid(artistId, mbid);
      const { artist } = result;
      if (!artist) return c.json({ error: "Artist not found" }, 404);
      if (mbid && matchedArtistGenres) {
        recordCatalogGenres("artist", mbid, matchedArtistGenres);
      }
      return c.json(
        {
          id: artist.id,
          mbid: artist.mbid,
          name: artist.name,
          musicbrainzName,
          merged: Boolean(result.mergedArtistId),
        },
        200,
      );
    },
  )
  .get(
    "/albums/:id/matches",
    noCache,
    requireAuth,
    requirePermission("editAlbumMetadata"),
    validate("query", matchQuery),
    async (c) => {
      const album = db
        .prepare<[number], LibraryAlbumsRow & { artist_name: string; artist_mbid: string | null }>(
          `SELECT album.*, artist.name AS artist_name, artist.mbid AS artist_mbid
           FROM library_albums AS album
           JOIN library_artists AS artist ON artist.id = album.artist_id
           WHERE album.id = ?`,
        )
        .get(Number(c.req.param("id")));
      if (!album) return c.json({ error: "Album not found" }, 404);
      try {
        return c.json(await albumMatches(album, c.req.valid("query").q ?? ""), 200);
      } catch (error) {
        if (isMetadataNotFoundError(error)) return c.json({ source: "search", items: [] }, 200);
        return c.json(providerUnavailable, 503);
      }
    },
  )
  .put(
    "/albums/:id/release-group",
    requireAuth,
    requirePermission("editAlbumMetadata"),
    validate("json", mbidInput),
    async (c) => {
      const albumId = Number(c.req.param("id"));
      const mbid = readMbid(c.req.valid("json").mbid);
      if (!Number.isSafeInteger(albumId) || (mbid !== null && !UUID_REGEX.test(mbid))) {
        return c.json({ error: "A MusicBrainz release group ID or null is required" }, 400);
      }
      let musicbrainzTitle = null;
      let matchedAlbumGenres: string[] | null = null;
      let groupMbid = mbid;
      let matchedAlbum: Awaited<ReturnType<typeof getAlbumByMbid>> | null = null;
      if (mbid) {
        try {
          const resolved = await resolveAlbumMbid(mbid);
          if (!resolved) {
            return c.json({ error: "MusicBrainz has no album or release with that ID" }, 404);
          }
          groupMbid = resolved.mbid;
          matchedAlbum = resolved.album;
          musicbrainzTitle = resolved.album.title || null;
          matchedAlbumGenres = resolved.album.genres;
        } catch {
          return c.json(providerUnavailable, 503);
        }
      }
      const result = setLibraryAlbumReleaseGroup(albumId, groupMbid, { allowTagged: true });
      if (!result.album) return c.json({ error: "Album not found" }, 404);
      if (groupMbid && matchedAlbumGenres) {
        recordCatalogGenres("album", groupMbid, matchedAlbumGenres);
      }
      const retag = matchedAlbum ? await retagMatchedAlbum(result.album.id, matchedAlbum) : null;
      return c.json(
        {
          id: result.album.id,
          title: result.album.title,
          releaseGroupMbid: result.album.release_group_mbid,
          musicbrainzTitle,
          merged: result.merged,
          retag,
        },
        200,
      );
    },
  )
  .get(
    "/tracks/:id/matches",
    noCache,
    requireAuth,
    requirePermission("editAlbumMetadata"),
    async (c) => {
      const trackId = Number(c.req.param("id"));
      if (!Number.isSafeInteger(trackId)) return c.json({ error: "Track not found" }, 404);
      const result = await listTrackMatches(trackId);
      if ("error" in result) return c.json({ error: result.error }, result.status);
      return c.json(result, 200);
    },
  )
  .put(
    "/tracks/:id/recording",
    requireAuth,
    requirePermission("editAlbumMetadata"),
    validate("json", mbidInput),
    async (c) => {
      const trackId = Number(c.req.param("id"));
      const mbid = readMbid(c.req.valid("json").mbid);
      if (!Number.isSafeInteger(trackId) || !mbid || !UUID_REGEX.test(mbid)) {
        return c.json({ error: "A MusicBrainz recording ID is required" }, 400);
      }
      try {
        const result = await matchLibraryTrack(trackId, mbid);
        if ("error" in result) return c.json({ error: result.error }, result.status);
        return c.json(result, 200);
      } catch (error) {
        return c.json(
          { error: `Aurral could not retag the file: ${asAppError(error)?.message || error}` },
          500,
        );
      }
    },
  );
