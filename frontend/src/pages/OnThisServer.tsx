import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus } from "../components/icons";
import { DiscoverRail } from "../components/DiscoverRail";
import { MusicCard } from "../components/MusicCard";
import { ReleaseCoverImage } from "../components/ReleaseCoverImage";
import TooltipButton from "../components/TooltipButton";
import { useToast } from "../contexts/ToastContext";
import { readApiError } from "../utils/api/errors.ts";
import {
  myLibrarySettingsQueryOptions,
  serverSearchQueryOptions,
  setAlbumInMyLibrary,
  setTracksInMyLibrary,
} from "../utils/api/endpoints/myLibrary.ts";
import { getAlbumCardLink, getTrackAlbumLink } from "../utils/searchNavigation";

function AddButton({ label, onAdd }: { label: string; onAdd: () => Promise<unknown> }) {
  const { showError } = useToast();
  const [state, setState] = useState<"idle" | "saving" | "added">("idle");
  const add = async () => {
    setState("saving");
    try {
      await onAdd();
      setState("added");
    } catch (error) {
      setState("idle");
      showError(readApiError(error).message || "Couldn't add it to your Library.");
    }
  };
  const added = state === "added";
  return (
    <TooltipButton
      className="btn btn-ghost btn-icon"
      label={added ? "In your Library" : "Add to my Library"}
      aria-label={added ? `${label} is in your Library` : `Add ${label} to my Library`}
      disabled={state !== "idle"}
      onClick={() => void add()}
    >
      {added ? <Check aria-hidden /> : <Plus aria-hidden />}
    </TooltipButton>
  );
}

// Music other listeners already have. Adding it to your Library takes no download.
export default function OnThisServer({ query }: { query: string }) {
  const settings = useQuery(myLibrarySettingsQueryOptions()).data;
  const allowed = Boolean(settings?.canSearchServer);
  const results = useQuery(serverSearchQueryOptions(query, allowed)).data;
  if (!allowed || !results || (!results.albums.length && !results.tracks.length)) return null;
  return (
    <DiscoverRail title="On this server" subtitle="Already downloaded. Add it to your Library.">
      {results.albums
        .filter((album) => album.libraryId)
        .map((album) => (
          <div key={album.key} className="artist-discover-shelf-card">
            <MusicCard
              kind="album"
              name={album.title}
              link={getAlbumCardLink(album)}
              artwork={<ReleaseCoverImage src={album.coverUrl} alt="" loading="lazy" />}
              detail={album.artistName}
              trailing={
                <AddButton
                  label={album.title}
                  onAdd={() => setAlbumInMyLibrary(album.libraryId ?? "", true)}
                />
              }
            />
          </div>
        ))}
      {results.tracks.map((track) => (
        <div key={track.key} className="artist-discover-shelf-card">
          <MusicCard
            kind="track"
            name={track.title}
            link={getTrackAlbumLink(track)}
            artwork={<ReleaseCoverImage src={track.coverUrl} alt="" loading="lazy" />}
            detail={<>Song · {track.artistName}</>}
            trailing={
              <AddButton
                label={track.title}
                onAdd={() => setTracksInMyLibrary([Number(track.id)], true)}
              />
            }
          />
        </div>
      ))}
    </DiscoverRail>
  );
}
