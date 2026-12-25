import type { RequestUser } from "../../middleware/requestUser.ts";
import { searchLibrary } from "../unifiedSearchService.ts";
import { runWithoutUserLibraryScope } from "./scope.ts";
import { canSearchServer, getAlbumMembership, visibleTrackIdsFor } from "./store.ts";

// Music other listeners have that isn't in this listener's Library yet. Adding it takes no
// download, since the files are already on the server.
export function searchServerLibrary(
  query: string,
  { limit, user }: { limit?: unknown; user: RequestUser },
) {
  if (!canSearchServer(user)) return { query, albums: [], tracks: [] };
  const everything = runWithoutUserLibraryScope(() => searchLibrary(query, { limit, user }));
  const albums = everything.albums.filter(
    (album) => album.libraryId && !getAlbumMembership(user, Number(album.libraryId)).wholeAlbum,
  );
  const mine = visibleTrackIdsFor(
    user,
    everything.tracks.map((track) => Number(track.id)),
  );
  const tracks = everything.tracks.filter((track) => !mine.has(Number(track.id)));
  return { query, albums, tracks };
}
