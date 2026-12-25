import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import PillToggle from "../../../components/PillToggle";
import { readApiError } from "../../../utils/api/errors.ts";
import {
  myLibrarySettingsQueryOptions,
  updateMyLibrarySettings,
} from "../../../utils/api/endpoints/myLibrary.ts";
import { SettingsGroup, SettingsNote, SettingsRow } from "../SettingsLayout";

// Per-user Library switches. Only admins reach the Library settings page.
export function MyLibraryGroup() {
  const query = useQuery(myLibrarySettingsQueryOptions());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = query.data;
  if (!settings?.canShowAll) return null;

  const save = async (change: Parameters<typeof updateMyLibrarySettings>[0]) => {
    setSaving(true);
    setError(null);
    try {
      await updateMyLibrarySettings(change);
    } catch (failure) {
      setError(readApiError(failure).message || "Couldn't save the change.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsGroup
      title="Listeners"
      note="Music stays in one Library folder and downloads once. Separate Libraries only change what each listener sees."
    >
      <SettingsRow
        label="Separate Libraries"
        htmlFor="my-library-enabled"
        help="Each listener sees the albums and songs they requested, added, starred or have in their playlists. Music from before belongs to the first admin."
      >
        <PillToggle
          id="my-library-enabled"
          checked={settings.enabled}
          disabled={saving}
          aria-label="Separate Libraries"
          onChange={(event) => void save({ enabled: event.target.checked })}
        />
      </SettingsRow>
      {settings.enabled ? (
        <SettingsRow
          label="Show all music to me"
          htmlFor="my-library-show-all"
          help="See every listener's music in Library, search and Subsonic apps."
        >
          <PillToggle
            id="my-library-show-all"
            checked={settings.showAll}
            disabled={saving}
            aria-label="Show all music to me"
            onChange={(event) => void save({ showAll: event.target.checked })}
          />
        </SettingsRow>
      ) : null}
      {settings.enabled ? (
        <SettingsRow
          label="Listeners can see the whole server"
          htmlFor="my-library-server-search"
          help="Search shows other listeners' music under On this server, so it can be added without downloading it again."
        >
          <PillToggle
            id="my-library-server-search"
            checked={settings.serverSearch}
            disabled={saving}
            aria-label="Listeners can see the whole server"
            onChange={(event) => void save({ serverSearch: event.target.checked })}
          />
        </SettingsRow>
      ) : null}
      {error ? <SettingsNote tone="warning">{error}</SettingsNote> : null}
    </SettingsGroup>
  );
}
