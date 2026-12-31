import { Fingerprint } from "./icons";
import Tooltip from "./Tooltip";

// Fork: an album Aurral couldn't match to MusicBrainz lists only its own files; Match album
// fixes it. The badge sits on the cover, on the album page and on Library cards.
export const isUnidentifiedAlbum = (
  album: { releaseGroupMbid?: string | null } | null | undefined,
) => Boolean(album && !album.releaseGroupMbid);

export function UnidentifiedBadge({ size = "large" }: { size?: "large" | "small" }) {
  return (
    <Tooltip content="Not identified. Use Match album to find it on MusicBrainz.">
      <span
        className={`album-header-cover__badge${size === "small" ? " album-header-cover__badge--small" : ""}`}
        data-unidentified
        role="img"
        aria-label="Not identified"
      >
        <Fingerprint aria-hidden="true" />
      </span>
    </Tooltip>
  );
}
