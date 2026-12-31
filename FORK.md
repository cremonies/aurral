# Separate Libraries (fork of lklynet/aurral)

This fork lets every listener on one Aurral server have their own Library while the music
stays in one Library folder and downloads only once.

Turn it on in **Settings > Library > Listeners > Separate Libraries** (admins only). With it
off, Aurral behaves exactly like upstream.

## What a listener sees

A listener's Library holds:

- albums and songs they requested (Add to Library, album requests, flow tracks they kept)
- albums they added with **Add to my Library** on an album page, and songs they added one by
  one (song menu, or select several songs and use the selection bar)
- the music of artists they follow: what was already on the server when they followed, and
  every release the server downloads for that artist afterwards
- songs and albums they starred
- songs in their own static playlists and playlists shared with them (not smart playlists)
- for the first admin: music from before this feature, and albums nobody has claimed
  (music scanned in from folders), and artists followed before this feature

Library pages, search, Library radio and queues, and Subsonic browsing (artists, album lists,
random songs, genres, search, top songs, similar songs) show only that music. An album page
lists every song of the album and greys out the songs that aren't in the listener's Library.

Playing, playlists, stars, downloads and file reuse still see the whole Library, so a song
another listener already has is never downloaded again.

Admins can turn on **Show all music to me** to see everything.

## Finding music already on the server

Search has an **On this server** section: albums and songs other listeners have that aren't in
your Library yet. **+** adds them without downloading anything. Admins can turn this off for
listeners with **Listeners can see the whole server**.

## Following artists

Each listener follows artists on their own, with their own watch rules. The server watches an
artist while at least one listener follows it, using the widest of the followers' rules
(any back catalogue choice, release types, edition and top-track count combined), so each
release downloads once. Unfollowing takes only you off the list; the artist stops being
watched when the last follower leaves. Albums stay in your Library after you unfollow.

A flow's **Library** source picks artists from the flow owner's Library.

## How it works

- `backend/config/userLibrarySchema.ts`: tables `user_library_items`, `user_library_settings`,
  `user_library_revision`, the view `user_library_visible_tracks`, and triggers. Created at
  startup with idempotent statements, outside the numbered upstream migrations, so the fork
  never takes a migration slot upstream may use later.
- `backend/services/userLibrary/scope.ts`: an AsyncLocalStorage scope naming the listener.
  `normalizeSource()` adds it to the Library source filter, and the media predicates in
  `libraryQuery/core.ts` and `pageSql.ts` restrict media to the listener's visible tracks.
- `backend/middleware/userLibraryScope.ts` and the Subsonic dispatcher choose which reads run
  inside the scope.
- `backend/services/userLibrary/store.ts`: membership, settings, cache refresh.
- `backend/services/userLibrary/follows.ts`: per-listener follows (`user_artist_follows`),
  combined rules, and filing new releases into followers' Libraries. Hooked into
  `services/library/monitoring.ts` (`addArtist`, `setArtistMonitoring`,
  `acquireSingleRelease`) and the artist monitoring GET route.
- `backend/services/userLibrary/serverSearch.ts`: `/api/search/server`.
- `backend/routes/library/handlers/myLibrary.ts`: `/api/library/my-library/*`.
- Frontend: `MyLibraryGroup.tsx` (settings), `pages/album/MyLibraryAlbum.tsx` (album button,
  greyed songs, song menu and selection items), `pages/OnThisServer.tsx` (search section).

## Keeping up with upstream

Rebase on `lklynet/aurral` `main`. Conflicts are most likely in `libraryQuery/core.ts`,
`libraryQuery/pageSql.ts`, `libraryQuery/libraryPage.ts`, `routes/subsonic.ts`,
`services/library/monitoring.ts` and `pages/album/AlbumPage.tsx`. After a rebase run `pnpm run check`, `pnpm test` and
`.tests/library/user-library-scope.test.ts`. New upstream reads that bypass
`normalizeSource()` would show every listener's music; the scope test is the place to add
a case for them.

## Staging next to the Library

Set `AURRAL_STAGING_DIR` (for example `/music/.aurral-staging`) to put every download source's
work folder there instead of `/config/_staging`. Folders whose names start with a dot inside the
Library folder are never treated as Library music.

## Hardening for players away from home

- **Player port.** Set `AURRAL_PLAYER_PORT` (for example `4534`) to open a second port that
  answers only the Subsonic API under `/rest`. Everything else (the web app, `/api`, sign-in
  pages, websockets) returns 404 there, including paths that try to climb out of `/rest` with
  `..` or encoded dots. Put HTTPS in front of it and expose only that port; keep the main port on
  your home network or Tailscale. Code: `backend/services/playerPort.ts`, started in
  `backend/server.ts`.
- **Streaming follows the Library.** With separate Libraries on, Subsonic `stream` and `download`
  only serve songs in the listener's Library, their playlists and their flows (friend libraries
  keep their own sharing rules). Knowing another song's id is not enough. Code:
  `backend/services/userLibrary/playback.ts`, checked in `resolveStreamPath`.

## Playlist cleanup respects other Libraries

With **Keep tracks removed on sync** off, or when deleting a playlist with its downloads, Aurral
deletes files the playlist downloaded once nothing else needs them. With separate Libraries on,
a song also counts as needed while it is in any other listener's Library (added, requested, or
part of an album they added), or the playlist owner added it on purpose. Code:
`backend/services/userLibrary/retention.ts`, checked in `wantedElsewhere` in
`backend/services/playlists/playlistLibrary.ts`.

## Radio stays in the listener's Library

With separate Libraries on, radio, song radio, autoplay and Subsonic instant mix pick only from
the listener's own Library (including their playlists). Code: `onlyListenerTracks` in
`backend/services/userLibrary/store.ts`, applied in `backend/services/radio.ts`.

## Disconnected Library folder

If the Library folder is missing or empty while scans have marked its files unavailable,
Aurral's daily missing-song search waits instead of downloading the whole Library again.
Code: `backend/services/libraryRootGuard.ts`, checked in `runMissingTrackSearch`.

## Songs from another edition of the album

Upstream rejects a downloaded file whose track number points at a different song on the
edition Aurral chose ("sibling-track-index"). Soundtracks number their editions differently
(songs-only CD against the full digital release), so correct deemix files were thrown away and
replaced by YouTube copies. The fork accepts the file when it names the requested song exactly,
by its artist, within 2 seconds of its length, from an album with a different track count.
deemix files are also accepted at the same count in another order (Turning Red's Japanese
edition puts its own song first): their tags come from Deezer's catalogue, never shifted by
hand. Soulseek files still need a different count. Needs deemix's **Track Total** tag turned on. Code: `isSameSongFromAnotherEdition` in
`backend/services/trackMatching/nativeMatcher.ts`.

## Soundtracks with the same name as a remake

When an imported song's catalogue ID points to an album the source names differently, Aurral
searches for the album by the source's name. Remakes reuse soundtrack names ("Aladdin (Original
Motion Picture Soundtrack)" is the 1992 and the 2019 film; Moana 2016 and 2026), so the search
landed on the remake and the song took the remake's recording, length and tags. With the
recording verified, the fork only accepts a searched album that lists that recording, and falls
back to the recording's own album when the one it found doesn't. Code: `holdsRecording` and
`keepRecordingAlbum` in `backend/services/downloadJobs/trackSearchContext.ts`.

## Downloaded playlist songs are watched

Filing an album lists its other songs, unwatched, before their files arrive. A playlist song
downloaded after that landed on its listed row and kept the row's flag, so every playlist song
after the first on an album showed as "Not watching". A file Aurral downloads now watches its
song when it is first indexed; rescans leave songs the listener unwatched alone. Code:
`watchDownloadedSong` in `backend/services/libraryFileScanner.ts`.

## Albums Aurral could not read keep deemix's album artist

When MusicBrainz is unavailable, a track knows its album only by name. Aurral then wrote the
song's own singer as the album artist, so a soundtrack split into one album per singer
(Pocahontas, Disney Classics). A deemix track without an album ID now keeps the album tags
deemix wrote. Turn on deemix's **Save only the main album artist**, or a cast album is credited
to "Alan Menken, The Little Mermaid - Cast, Disney" as one artist. Code: `keepsDeliveredAlbum`
in `backend/services/download/sourcePipeline.ts`.

## The main edition, not a regional one

Upstream picks the tracklist most releases of an album share. A soundtrack's regional
editions each add a local song, so three 33-track releases (Japanese, Taiwanese) outnumbered
the two 32-track worldwide ones, and Turning Red was filed as 私ときどきレッサーパンダ. The fork
chooses among releases titled like the album when there are any. Code: `mainEditionReleases`
in `lib/metadataRanking.ts`.

## Album artist IDs follow the album artist

A file whose album artist tag names someone other than the song's singer (deemix writes
"Disney" for Zootopia 2) no longer gets the singer's ID as its album artist's. That gave an
artist named Disney Shakira's photo, and two "Disney" artists. Code: `namesAnotherArtist` in
`backend/services/libraryFileScanner.ts`.

## Song artists open their catalogue page

The Library lists album artists, so a song's other singers have no Library page and the
playlist link said "Couldn't find Dwayne Johnson in your library". Artist and album links now
fall back to the catalogue page. Code: `catalogArtist` in
`frontend/src/navigation/resolveLinks.ts`.

## MusicBrainz sees the fork's own name

MusicBrainz answered every request named `Aurral/…` with 503 for days, while a request with
another name got 200 from the same NAS at the same moment. Its rules ask for an app name and a
way to reach the maintainer, so the fork sends `cremonies-music/<version> ( https://github.com/cremonies )`.
Set `AURRAL_MUSICBRAINZ_USER_AGENT` to use your own, e.g.
`my-music/1.0 ( you@example.com )`. Code: `resolveMusicbrainzUserAgent` in
`backend/services/apiClients/musicbrainzHttp.ts`.

## Matching an album finishes the job

Upstream's Match album changes only the database, is hidden once the files carry MusicBrainz
IDs, and keeps the standard edition even when the files are from another. In the fork:

- **Match album is always offered**, so a wrong match can be corrected.
- **A match retags the files**, after moving the album to the edition holding most of them
  (Pocahontas's files land on the 42-track Legacy Collection, not the 28-track soundtrack).
  If the retag fails, the match stays and the toast says why.
- **A pasted release link** (`/release/…`) finds its album.
- **Various Artists albums search** instead of filtering a discography that never holds them,
  and a typed title the artist's discography doesn't have searches too.

Code: `backend/services/library/rematch.ts`, `retagMatchedAlbum` in
`backend/routes/library/handlers/matches.ts`, `useAlbumMatches` in
`frontend/src/pages/library/MatchModal.tsx`.

## The server's language

Set `AURRAL_LANGUAGE` (an ISO 639-1 code; default `en`) in the compose. The catalogue records no
language, so `lib/language.ts` reads it from clues: a title's writing system, words that name a
dub ("Banda sonora en español"), and releases sold in one country. A clue that doesn't settle it
gives no language, never a guess.

- **Search** leaves out albums and songs in another language (unless that is all it found),
  and **artist and label pages** and the **edition picker** leave out releases plainly in
  another language. **Match** still lists them, last, so any album can be matched.
- **Search and Match** look up albums that share a title (MusicBrainz keeps each dub of a
  soundtrack as its own album: "Pocahontas" in Spanish, French, Hungarian…), label each with its
  language, and list other languages after the rest. Code: `backend/services/albumLanguages.ts`.
- **Editions**: the standard edition is chosen among releases not plainly in another language.
- **Playlist recommendations and Flows** pick songs plainly in another language (a Japanese
  "Let It Go") only after the rest run out.

Radio plays songs from the Library itself, and Discover recommends artists, so neither filters.

## Library touches

- **Soundtracks found through their songs.** Each scan still matches untagged albums one at a
  time and stops at the first unreachable lookup (upstream). An album its artist and title
  don't find (Various Artists, or "Walt Disney Records The Legacy Collection: Pocahontas") now
  takes the album its songs' ISRCs name, when that album lists most of their recordings. Code:
  `releaseGroupFromIsrcs` in `backend/services/libraryIndexService.ts`.
- **"Not identified" marks.** A fingerprint icon marks an album without a MusicBrainz album and
  a song without a MusicBrainz recording.
- **Each credited artist is a link** in Library song lists, when the credit splits into as many
  names as the song has artist IDs. Code: `creditParts` and `CreditLinks`.
- **Picks playlists** are named after the lead artist (`leadCreditName` in `lib/artistCredit.ts`).
- **Deleting songs or an album drops them from the player queue** (`dropLibraryTracks`).

## Editions in the album's own language

Album editions in the standard release's own language are kept even when it isn't the server language, so a Japanese album still offers its Japanese editions.

## An album named by one of its editions keeps its IDs

Spotify can name an edition instead of the album, sometimes with the label in front ("Walt Disney Records The Legacy Collection: Pocahontas" for the Legacy Collection edition of the Pocahontas soundtrack). The album the catalogue gives for the song's ISRC now stays when the source's name matches one of its editions, so no album search is needed.

## Downloads skip editions in another language

A deemix or YouTube Music result from an edition in another language than the server's (`AURRAL_LANGUAGE`), such as the Chinese Turning Red soundtrack, is rejected unless the request itself is in that language, or an ISRC or recording ID proves it is the same recording. Soulseek folders are named by their uploaders, so they are not judged this way. A source's cover from such an edition is not written into the file.

## deemix reads the album's tracklist when its track search misses

Deezer's track search leaves some songs out that its albums still list ("Kiss the Girl" by Samuel E. Wright on The Little Mermaid Special Edition, "One Jump Ahead" by Brad Kane on Aladdin). When the track queries find nothing usable, Aurral searches Deezer for the requested album, reads up to three tracklists (exact names first) and adds the songs with a matching title. The matcher still judges each by title, artist and length.

## A single named after the song gives way to the album it is known from

An ISRC can lead to a short single named after the song (the 3-track "Colors of the Wind") while the source named the album. When the single's name doesn't match the source's album, Aurral looks up the recording's releases on MusicBrainz (an ID lookup) and files the song under the album most of them belong to, if one clearly leads.

## Downloads join an album the Library already has

When a song's recording ID is known and the album its ID gives isn't the one the source named (or is dropped), Aurral first checks the Library: if exactly one album there already lists that recording, the song is filed under it. No metadata request is needed. Albums chosen by clicking in Aurral are kept as chosen.

## Listeners keep albums and songs when they are matched again

Matching an album, or a scan identifying it or a song, gives it a new key. Each listener's own Library now moves with it, the same way favorites and ratings do, so the album or song stays in their Library.

## "Not identified" status filter

The Library's status filter has a **Not identified** option on Tracks, Albums and Artists. It lists songs without a MusicBrainz recording ID, albums without a release group and artists without an artist ID.
