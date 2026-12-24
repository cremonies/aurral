import { db } from "../../config/db-sqlite.ts";
import { invalidateLibraryQueryCache } from "../libraryQuery/core.ts";
import { runInUserLibraryScope } from "./scope.ts";

export type UserLibraryKind = "album" | "track" | "recording";
// requested: the listener asked Aurral to download it. added: Add to my Library.
// kept: a flow song they kept. existing: music from before per-user Libraries.
export type UserLibraryOrigin = "requested" | "added" | "kept" | "existing";

type ScopeUser = { id: number | string; role?: string } | null | undefined;

// Requests can come from accounts that aren't users rows (API keys, local access); those
// have no Library of their own, so nothing is recorded for them.
const addItemStmt = db.prepare<[UserLibraryKind, string, UserLibraryOrigin, number, number]>(
  `INSERT OR IGNORE INTO user_library_items (user_id, entity_kind, entity_key, origin, created_at)
   SELECT users.id, ?, ?, ?, ? FROM users WHERE users.id = ?`,
);
const removeItemStmt = db.prepare<[number, UserLibraryKind, string]>(
  "DELETE FROM user_library_items WHERE user_id = ? AND entity_kind = ? AND entity_key = ?",
);
const removeAlbumTrackItemsStmt = db.prepare<[number, number, number]>(
  `DELETE FROM user_library_items
   WHERE user_id = ? AND (
     (entity_kind = 'track' AND entity_key IN (
       SELECT track.identity_key
       FROM library_album_tracks AS album_track
       JOIN library_tracks AS track ON track.id = album_track.track_id
       WHERE album_track.album_id = ?
     ))
     OR (entity_kind = 'recording' AND entity_key IN (
       SELECT lower(track.mbid)
       FROM library_album_tracks AS album_track
       JOIN library_tracks AS track ON track.id = album_track.track_id
       WHERE album_track.album_id = ? AND track.mbid IS NOT NULL
     ))
   )`,
);
const albumKeyByIdStmt = db.prepare<[number], { identity_key: string }>(
  "SELECT identity_key FROM library_albums WHERE id = ?",
);
const albumKeyByMbidStmt = db.prepare<[string, string], { identity_key: string }>(
  `SELECT identity_key FROM library_albums
   WHERE release_group_mbid = ? OR mbid = ?
   ORDER BY id LIMIT 1`,
);
const trackKeyByIdStmt = db.prepare<[number], { identity_key: string }>(
  "SELECT identity_key FROM library_tracks WHERE id = ?",
);
const albumIdByKeyStmt = db.prepare<[string], { id: number }>(
  "SELECT id FROM library_albums WHERE identity_key = ?",
);
const showAllStmt = db.prepare<[number], { show_all: number }>(
  "SELECT show_all FROM user_library_settings WHERE user_id = ?",
);
const setShowAllStmt = db.prepare<[number, number]>(
  `INSERT INTO user_library_settings (user_id, show_all) VALUES (?, ?)
   ON CONFLICT (user_id) DO UPDATE SET show_all = excluded.show_all`,
);
const enabledStmt = db.prepare<[], { value: string }>(
  "SELECT value FROM settings WHERE key = 'userLibrary:enabled'",
);
const setEnabledStmt = db.prepare<[string]>(
  `INSERT INTO settings (key, value) VALUES ('userLibrary:enabled', ?)
   ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
);
const revisionStmt = db.prepare<[], { revision: number }>(
  "SELECT revision FROM user_library_revision WHERE id = 1",
);
const albumMembershipStmt = db.prepare<[number, number, number, number], { origin: string }>(
  `SELECT origin FROM user_library_items
   WHERE user_id = ? AND entity_kind = 'album' AND entity_key = (
     SELECT identity_key FROM library_albums WHERE id = ?
   )
   UNION ALL
   SELECT 'starred' FROM subsonic_stars
   WHERE user_id = ? AND entity_kind = 'album' AND entity_key = (
     SELECT identity_key FROM library_albums WHERE id = ?
   )
   LIMIT 1`,
);
const visibleAlbumTracksStmt = db.prepare<[number, number], { track_id: number }>(
  `SELECT album_track.track_id
   FROM library_album_tracks AS album_track
   WHERE album_track.album_id = ?
     AND album_track.track_id IN (
       SELECT track_id FROM user_library_visible_tracks WHERE user_id = ?
     )`,
);

const userIdOf = (user: ScopeUser) => {
  const id = Number(user?.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const albumKeyForId = (albumId: number) =>
  albumKeyByIdStmt.get(albumId)?.identity_key ?? null;
export const trackKeyForId = (trackId: number) =>
  trackKeyByIdStmt.get(trackId)?.identity_key ?? null;
export const albumKeyForMbid = (mbid: string) =>
  mbid ? (albumKeyByMbidStmt.get(mbid, mbid)?.identity_key ?? null) : null;

const normalizedKey = (kind: UserLibraryKind, key: string) =>
  kind === "recording" ? key.trim().toLowerCase() : key;

export function addToUserLibrary(
  user: ScopeUser,
  kind: UserLibraryKind,
  key: string | null | undefined,
  origin: UserLibraryOrigin,
) {
  const userId = userIdOf(user);
  if (userId == null || !key) return false;
  return addItemStmt.run(kind, normalizedKey(kind, key), origin, Date.now(), userId).changes > 0;
}

const keepForStarsStmt = db.prepare<[number, string]>(
  `INSERT OR IGNORE INTO user_library_items (user_id, entity_kind, entity_key, origin, created_at)
   SELECT user_id, 'track', entity_key, 'kept', ?
   FROM subsonic_stars WHERE entity_kind = 'song' AND entity_key = ?`,
);

// A flow song kept because listeners starred it belongs to those listeners.
export const keepForStarringListeners = (trackKey: string) =>
  keepForStarsStmt.run(Date.now(), trackKey).changes > 0;

export function removeFromUserLibrary(
  user: ScopeUser,
  kind: UserLibraryKind,
  key: string | null | undefined,
) {
  const userId = userIdOf(user);
  if (userId == null || !key) return false;
  return db.transaction(() => {
    let changed = removeItemStmt.run(userId, kind, normalizedKey(kind, key)).changes > 0;
    if (kind === "album") {
      // Removing an album also drops songs of it that were added one by one.
      const albumId = albumIdByKeyStmt.get(key)?.id;
      if (albumId != null) {
        changed = removeAlbumTrackItemsStmt.run(userId, albumId, albumId).changes > 0 || changed;
      }
    }
    return changed;
  })();
}

export const userLibraryShowsAll = (user: ScopeUser) => {
  const userId = userIdOf(user);
  return user?.role === "admin" && userId != null && showAllStmt.get(userId)?.show_all === 1;
};

export function setUserLibraryShowsAll(user: ScopeUser, showAll: boolean) {
  const userId = userIdOf(user);
  if (userId == null) return false;
  setShowAllStmt.run(userId, showAll && user?.role === "admin" ? 1 : 0);
  // The listener's lists change without a Library or membership change, so drop cached pages.
  invalidateLibraryQueryCache({ persistedGenres: false });
  return true;
}

let seenRevision: number | null = null;

// Cached Library pages are shared by everyone in this process. A star, add or playlist edit
// changes one listener's view, so drop those caches before serving the next scoped read.
export function refreshUserLibraryCaches() {
  const revision = revisionStmt.get()?.revision ?? 0;
  if (seenRevision === revision) return;
  if (seenRevision !== null) invalidateLibraryQueryCache({ persistedGenres: false });
  seenRevision = revision;
}

// Separate Libraries are off until an admin turns them on; then every listener has their own.
// Read once per process: every Library read asks, and only this process's API changes it.
let enabledCache: boolean | null = null;

export const userLibrariesEnabled = () => (enabledCache ??= enabledStmt.get()?.value === "1");

export function setUserLibrariesEnabled(enabled: boolean) {
  setEnabledStmt.run(enabled ? "1" : "0");
  enabledCache = enabled;
  invalidateLibraryQueryCache({ persistedGenres: false });
}

// The listener whose Library a read should show, or null for the whole server.
export const userLibraryScopeFor = (user: ScopeUser) =>
  !userLibrariesEnabled() || userIdOf(user) == null || userLibraryShowsAll(user)
    ? null
    : userIdOf(user);

const userRoleStmt = db.prepare<[number], { role: string }>("SELECT role FROM users WHERE id = ?");
const visibleArtistIdsStmt = db.prepare<[number], { artist_id: number }>(
  `SELECT DISTINCT album.artist_id
   FROM library_album_tracks AS album_track
   JOIN library_albums AS album ON album.id = album_track.album_id
   WHERE album_track.track_id IN (
     SELECT track_id FROM user_library_visible_tracks WHERE user_id = ?
   )`,
);

// Background work for one listener (a flow's Library source) uses the same rules as their reads.
export function libraryScopeForUserId(userId: number | null | undefined) {
  if (userId == null) return null;
  const role = userRoleStmt.get(userId)?.role;
  return role ? userLibraryScopeFor({ id: userId, role }) : null;
}

export const visibleLibraryArtistIds = (userId: number) =>
  new Set(visibleArtistIdsStmt.all(userId).map((row) => row.artist_id));

export function runAsListener<T>(user: ScopeUser, run: () => T): T {
  const scopeUserId = userLibraryScopeFor(user);
  if (scopeUserId != null) refreshUserLibraryCaches();
  return runInUserLibraryScope(scopeUserId, run);
}

export function getAlbumMembership(user: ScopeUser, albumId: number) {
  const userId = userIdOf(user);
  if (userId == null) return { inLibrary: false, wholeAlbum: false, trackIds: [] as number[] };
  const whole = albumMembershipStmt.get(userId, albumId, userId, albumId);
  const trackIds = visibleAlbumTracksStmt.all(albumId, userId).map((row) => row.track_id);
  return { inLibrary: trackIds.length > 0, wholeAlbum: Boolean(whole), trackIds };
}
