// Fork: matching an album finishes the job. Upstream's Match album only changes the database,
// refuses albums whose files already carry MusicBrainz IDs, and leaves the edition at the
// standard one even when the files are from another (Pocahontas's Legacy Collection). Here a
// match also picks the edition holding the album's files and retags them to it, so a wrong
// match can always be corrected and a rescan can't undo it.
import * as v from "valibot";
import { db } from "../../config/db-sqlite.ts";
import { musicbrainzGet } from "../apiClients/musicbrainzHttp.ts";
import { getAlbumByMbid, isMetadataNotFoundError } from "../providers/metadataProvider.ts";
import type { NormalizedAlbum, NormalizedRelease } from "../providers/metadataMappers.ts";
import { listsEveryTrack } from "../providers/metadataRanking.ts";
import { chooseLibraryRelease } from "../releaseResolver.ts";

const releaseGroupOfRelease = v.looseObject({
  "release-group": v.optional(v.looseObject({ id: v.string() })),
});

// A pasted link to one release (/release/…) names an edition; Match album wants its album.
export async function resolveAlbumMbid(mbid: string) {
  try {
    return { mbid, album: await getAlbumByMbid(mbid) };
  } catch (error) {
    if (!isMetadataNotFoundError(error)) throw error;
  }
  const release = await musicbrainzGet(releaseGroupOfRelease, `/release/${mbid}`, {
    inc: "release-groups",
  }).catch(() => ({ "release-group": undefined }));
  const groupMbid = release["release-group"]?.id.toLowerCase();
  if (!groupMbid) return null;
  return { mbid: groupMbid, album: await getAlbumByMbid(groupMbid) };
}

const ownedRecordingsStmt = db.prepare<[number], { mbid: string }>(
  `SELECT DISTINCT lower(track.mbid) AS mbid
   FROM library_album_tracks AS link
   JOIN library_tracks AS track ON track.id = link.track_id
   JOIN library_media_files AS media ON media.track_id = track.id AND media.available = 1
   WHERE link.album_id = ? AND track.mbid IS NOT NULL`,
);

export function ownedRecordings(albumId: number) {
  return new Set(ownedRecordingsStmt.all(albumId).map((row) => row.mbid));
}

const holds = (release: NormalizedRelease, owned: ReadonlySet<string>) =>
  release.tracks.filter((track) =>
    [track.recordingId, ...track.oldRecordingIds].some(
      (id) => id && owned.has(String(id).toLowerCase()),
    ),
  ).length;

// The edition holding the most of the album's files, when it holds more of them than the
// edition Aurral would use anyway; otherwise null, and the usual edition stays.
export function editionHoldingFiles(group: NormalizedAlbum, owned: ReadonlySet<string>) {
  if (owned.size === 0) return null;
  const usual = chooseLibraryRelease(group);
  const usualHolds = usual ? holds(usual, owned) : 0;
  let best: NormalizedRelease | null = null;
  let bestHolds = usualHolds;
  for (const release of group.releases.filter(listsEveryTrack)) {
    const count = holds(release, owned);
    if (count > bestHolds) {
      best = release;
      bestHolds = count;
    }
  }
  return best && best.id !== usual?.id ? best : null;
}
