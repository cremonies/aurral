import { db } from "../../config/db-sqlite.ts";
import { libraryManager } from "../libraryManager.ts";
import type { LibraryUser } from "../library/shared.ts";
import {
  albumKeyForId,
  removeFromUserLibrary,
  setTracksInUserLibrary,
  userLibrariesEnabled,
} from "./store.ts";

// Fork: with separate Libraries, Delete by anyone but an admin takes the music out of their own
// Library and leaves the files for everyone else. Apps that don't know separate Libraries, such
// as Aurral Pocket, offer only Delete, so this is how their listeners remove music.

type DeletingUser = LibraryUser | undefined;

export function deletesOnlyForSelf(user: DeletingUser) {
  const id = Number(user?.id);
  return userLibrariesEnabled() && user?.role !== "admin" && Number.isInteger(id) && id > 0;
}

export function removeAlbumForSelf(user: DeletingUser, albumId: string | number) {
  const key = albumKeyForId(Number(albumId));
  if (!key) return false;
  removeFromUserLibrary(user, "album", key);
  return true;
}

const trackExistsStmt = db.prepare<[number], { id: number }>(
  "SELECT id FROM library_tracks WHERE id = ?",
);

export function removeTrackForSelf(user: DeletingUser, trackId: string | number) {
  const id = Number(trackId);
  if (!Number.isSafeInteger(id) || !trackExistsStmt.get(id)) return false;
  setTracksInUserLibrary(user, [id], false);
  return true;
}

const artistStmt = db.prepare<[string, string], { id: number; mbid: string | null }>(
  "SELECT id, mbid FROM library_artists WHERE mbid = ? COLLATE NOCASE OR CAST(id AS TEXT) = ? LIMIT 1",
);
const artistAlbumIdsStmt = db.prepare<[number], { id: number }>(
  "SELECT id FROM library_albums WHERE artist_id = ?",
);
const artistTrackIdsStmt = db.prepare<[string], { id: number }>(
  "SELECT id FROM library_tracks WHERE artist_mbid = ? COLLATE NOCASE",
);

// The artist's albums and songs leave the listener's Library, and so does their follow.
export async function removeArtistForSelf(user: DeletingUser, artistId: string) {
  const artist = artistStmt.get(artistId, artistId);
  if (!artist) return false;
  for (const { id } of artistAlbumIdsStmt.all(artist.id)) removeAlbumForSelf(user, id);
  if (!artist.mbid) return true;
  const trackIds = artistTrackIdsStmt.all(artist.mbid).map(({ id }) => id);
  if (trackIds.length > 0) setTracksInUserLibrary(user, trackIds, false);
  if (user) {
    await libraryManager.setArtistMonitoring(artist.mbid, {
      monitoring: { monitored: false },
      user,
    });
  }
  return true;
}
