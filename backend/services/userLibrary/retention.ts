import { db } from "../../config/db-sqlite.ts";
import { userLibrariesEnabled } from "./store.ts";

// A playlist that cleans up after itself must not delete a song another listener keeps: one
// they added to their Library, requested themselves, or that came with an album they added.
// The playlist owner's own "requested" entries come from that playlist's downloads, so they
// don't count; anything the owner added on purpose does.
const keptByListenerStmt = db.prepare<[string, number], { found: number }>(
  `SELECT 1 AS found
   FROM library_media_files AS file
   JOIN library_tracks AS track ON track.id = file.track_id
   WHERE file.path = ?
     AND EXISTS (
       SELECT 1 FROM user_library_items AS item
       WHERE NOT (item.user_id = ? AND item.origin = 'requested')
         AND (
           (item.entity_kind = 'track' AND item.entity_key = track.identity_key)
           OR (item.entity_kind = 'recording' AND track.mbid IS NOT NULL
               AND item.entity_key = track.mbid COLLATE NOCASE)
           OR (item.entity_kind = 'album' AND item.entity_key IN (
               SELECT album.identity_key
               FROM library_album_tracks AS album_track
               JOIN library_albums AS album ON album.id = album_track.album_id
               WHERE album_track.track_id = track.id))
         )
     )
   LIMIT 1`,
);

export function keptInListenerLibraries(
  filePath: string | null | undefined,
  playlistOwnerId: number | null | undefined,
) {
  if (!filePath || !userLibrariesEnabled()) return false;
  return Boolean(keptByListenerStmt.get(filePath, Number(playlistOwnerId ?? -1)));
}
