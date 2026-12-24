import { queryOptions } from "@tanstack/react-query";
import { parseResponse } from "hono/client";
import { myLibraryClient } from "../clients/libraryMyLibrary.ts";
import { queryClient, queryKeys } from "../../../queryClient.ts";
import { invalidateLibraryViews } from "./library.ts";

// Per-user Library: what the signed-in listener sees, and the switches that control it.
export const myLibraryKeys = {
  settings: ["my-library", "settings"] as const,
  album: (albumId: string | number) => ["my-library", "album", String(albumId)] as const,
};

export const myLibrarySettingsQueryOptions = () =>
  queryOptions({
    queryKey: myLibraryKeys.settings,
    queryFn: ({ signal }) => parseResponse(myLibraryClient.settings.$get({}, { init: { signal } })),
    staleTime: 60_000,
  });

export const albumMembershipQueryOptions = (albumId: string | number | null | undefined) =>
  queryOptions({
    queryKey: myLibraryKeys.album(albumId ?? "none"),
    queryFn: ({ signal }) =>
      parseResponse(
        myLibraryClient.albums[":albumId"].$get(
          { param: { albumId: String(albumId) } },
          { init: { signal } },
        ),
      ),
    enabled: albumId != null && /^\d+$/.test(String(albumId)),
  });

// Everything that lists music changes with the listener's Library.
const refreshAfterChange = () =>
  Promise.all([
    invalidateLibraryViews(),
    queryClient.invalidateQueries({ queryKey: queryKeys.libraryPrefix }),
    queryClient.invalidateQueries({ queryKey: ["my-library"] }),
  ]);

export async function updateMyLibrarySettings(json: { enabled?: boolean; showAll?: boolean }) {
  const settings = await parseResponse(myLibraryClient.settings.$put({ json }));
  queryClient.setQueryData(myLibraryKeys.settings, settings);
  await refreshAfterChange();
  return settings;
}

export async function setAlbumInMyLibrary(albumId: string | number, inLibrary: boolean) {
  const request = { param: { albumId: String(albumId) } };
  const membership = await parseResponse(
    inLibrary
      ? myLibraryClient.albums[":albumId"].$post(request)
      : myLibraryClient.albums[":albumId"].$delete(request),
  );
  queryClient.setQueryData(myLibraryKeys.album(albumId), membership);
  await refreshAfterChange();
  return membership;
}
