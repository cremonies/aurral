import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Minus, Plus } from "../../components/icons";
import type { LibraryMenuItem } from "../../components/LibraryItemMenu";
import type { MusicMenu } from "../../components/MusicItemMenu";
import type { SelectionMenu, TrackListRow } from "../../components/TrackList";
import { useToast } from "../../contexts/ToastContext";
import { DotLoader } from "../../components/DotLoader";
import TooltipButton from "../../components/TooltipButton";
import {
  albumMembershipQueryOptions,
  myLibrarySettingsQueryOptions,
  setAlbumInMyLibrary,
  setTracksInMyLibrary,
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
  const { showError } = useToast();
  const data = active ? membership.data : undefined;
  const mine = new Set(data?.trackIds ?? []);
  const isNotMine = (trackId: number | string | null | undefined) =>
    Boolean(data && !data.wholeAlbum && trackId != null && !mine.has(Number(trackId)));

  const change = (trackIds: number[], inLibrary: boolean) => {
    void setTracksInMyLibrary(trackIds, inLibrary).catch(() =>
      showError(inLibrary ? "Couldn't add to your Library" : "Couldn't remove from your Library"),
    );
  };

  // One menu entry for a song or a selection: add the songs that aren't the listener's yet,
  // or take theirs out.
  const menuItem = (trackIds: number[]): LibraryMenuItem | null => {
    if (!data || !trackIds.length) return null;
    const missing = trackIds.filter((id) => isNotMine(id));
    if (missing.length) {
      return {
        id: "my-library-add",
        label: "Add to my Library",
        icon: Plus,
        onSelect: () => change(missing, true),
      };
    }
    return {
      id: "my-library-remove",
      label: "Remove from my Library",
      icon: Minus,
      onSelect: () => change(trackIds, false),
    };
  };

  return {
    active,
    membership: data,
    isNotMine,
    markRow: <Row extends Pick<TrackListRow, "menu">>(row: Row, entry: EntryRef): Row => {
      const trackId = entry.libraryTrack?.id;
      const item = trackId == null ? null : menuItem([Number(trackId)]);
      if (!item) return row;
      const items = [...(row.menu?.items ?? []), { ...item, separatorBefore: true }];
      return {
        ...row,
        ...(isNotMine(trackId) && { notMine: true }),
        menu: { ...row.menu, items },
      };
    },
    // Adds the entry to the menu a selection already has.
    selectionMenu: (menu: MusicMenu | null, trackIds: number[]): MusicMenu | null => {
      const item = menuItem(trackIds);
      if (!item) return menu;
      return { ...menu, items: [...(menu?.items ?? []), { ...item, separatorBefore: true }] };
    },
  };
}

// Selecting songs on an album page also offers adding them to, or taking them out of, the
// listener's Library.
export function withMyLibrarySelection(
  base: SelectionMenu,
  entries: ({ key: string } & EntryRef)[],
  myLibrary: ReturnType<typeof useMyLibraryAlbum>,
): SelectionMenu {
  return (keys, retain) => {
    const wanted = new Set(keys.map(String));
    const trackIds = entries.flatMap((entry) =>
      wanted.has(entry.key) && entry.libraryTrack ? [Number(entry.libraryTrack.id)] : [],
    );
    return myLibrary.selectionMenu(base(keys, retain), trackIds);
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
