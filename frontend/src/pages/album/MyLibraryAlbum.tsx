import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus } from "../../components/icons";
import { DotLoader } from "../../components/DotLoader";
import TooltipButton from "../../components/TooltipButton";
import {
  albumMembershipQueryOptions,
  myLibrarySettingsQueryOptions,
  setAlbumInMyLibrary,
} from "../../utils/api/endpoints/myLibrary.ts";

// With separate Libraries, an album page lists every song of the album and greys out the
// ones that aren't in the listener's Library.
type AlbumRef = { id: number | string } | null | undefined;
type EntryRef = { libraryTrack?: { id: number | string } | null };

export function useMyLibraryAlbum(album: AlbumRef) {
  const albumId = album?.id;
  const settings = useQuery(myLibrarySettingsQueryOptions());
  const active = Boolean(settings.data?.enabled && !settings.data.showAll);
  const membership = useQuery({
    ...albumMembershipQueryOptions(albumId),
    enabled: active && albumId != null,
  });
  const data = active ? membership.data : undefined;
  const mine = new Set(data?.trackIds ?? []);
  return {
    active,
    membership: data,
    isNotMine: (trackId: number | string | null | undefined) =>
      Boolean(data && !data.wholeAlbum && trackId != null && !mine.has(Number(trackId))),
    markRow: <Row extends object>(row: Row, entry: EntryRef) => {
      const trackId = entry.libraryTrack?.id;
      return data && !data.wholeAlbum && trackId != null && !mine.has(Number(trackId))
        ? { ...row, notMine: true }
        : row;
    },
  };
}

export function MyLibraryAlbumButton({
  albumId,
  title,
}: {
  albumId: number | string | null | undefined;
  title: string;
}) {
  const { active, membership } = useMyLibraryAlbum(albumId == null ? null : { id: albumId });
  const [busy, setBusy] = useState(false);
  if (!active || albumId == null || !membership) return null;
  const inLibrary = membership.wholeAlbum;
  const label = inLibrary ? "Remove from my Library" : "Add to my Library";
  return (
    <TooltipButton
      className="btn btn-ghost btn-icon"
      label={label}
      aria-label={`${label}: ${title || "album"}`}
      aria-pressed={inLibrary}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await setAlbumInMyLibrary(albumId, !inLibrary);
        } finally {
          setBusy(false);
        }
      }}
    >
      <MyLibraryAlbumIcon busy={busy} inLibrary={inLibrary} />
    </TooltipButton>
  );
}

function MyLibraryAlbumIcon({ busy, inLibrary }: { busy: boolean; inLibrary: boolean }) {
  if (busy) return <DotLoader size="sm" label={null} />;
  return inLibrary ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />;
}
