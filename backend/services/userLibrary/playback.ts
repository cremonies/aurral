import { db } from "../../config/db-sqlite.ts";
import { parseFriendMediaPath } from "../friendLibraries/friendLibraryStore.ts";
import { flowPlaylistConfig } from "../playlists/flowPlaylistConfig.ts";
import { userLibraryScopeFor, visibleTrackIdsFor } from "./store.ts";

type Listener = Parameters<typeof flowPlaylistConfig.getFlowsForUser>[0];

const trackIdStmt = db.prepare<[string], { id: number }>(
  "SELECT id FROM library_tracks WHERE identity_key = ?",
);

// A listener's playlists and flows can hold a song another listener downloaded first; those
// songs play for them even though they aren't in their Library.
function inListenersPlaylists(user: Listener, filePath: string) {
  const owners = [
    ...flowPlaylistConfig.getFlowsForUser(user),
    ...flowPlaylistConfig.getStaticPlaylistsForUser(user),
  ].map((playlist) => String(playlist.id));
  if (!owners.length) return false;
  const placeholders = owners.map(() => "?").join(",");
  return Boolean(
    db
      .prepare<string[], { found: number }>(
        `SELECT 1 AS found FROM download_jobs
         WHERE status = 'done' AND final_path = ?
           AND (owner_type IN (${placeholders}) OR owner_id IN (${placeholders})) LIMIT 1`,
      )
      .get(filePath, ...owners, ...owners),
  );
}

// With separate Libraries, a player can only stream or download music the listener can see:
// their Library, their playlists and their flows (friend libraries have their own sharing). Knowing another song's id isn't enough.
export function canPlayLibrarySong(user: Listener, identityKey: string, filePath: string) {
  if (userLibraryScopeFor(user) == null || parseFriendMediaPath(filePath)) return true;
  const trackId = trackIdStmt.get(identityKey)?.id;
  if (trackId == null) return false;
  if (visibleTrackIdsFor(user, [trackId]).has(trackId)) return true;
  return inListenersPlaylists(user, filePath);
}
