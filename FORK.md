# Separate Libraries (fork of lklynet/aurral)

This fork lets every listener on one Aurral server have their own Library while the music
stays in one Library folder and downloads only once.

Turn it on in **Settings > Library > Listeners > Separate Libraries** (admins only). With it
off, Aurral behaves exactly like upstream.

## What a listener sees

A listener's Library holds:

- albums and songs they requested (Add to Library, album requests, flow tracks they kept)
- albums they added with **Add to my Library** on an album page
- songs and albums they starred
- songs in their own static playlists and playlists shared with them (not smart playlists)
- for the first admin: music from before this feature, and albums nobody has claimed
  (music scanned in from folders, followed-artist downloads)

Library pages, search, Library radio and queues, and Subsonic browsing (artists, album lists,
random songs, genres, search, top songs, similar songs) show only that music. An album page
lists every song of the album and greys out the songs that aren't in the listener's Library.

Playing, playlists, stars, downloads and file reuse still see the whole Library, so a song
another listener already has is never downloaded again.

Admins can turn on **Show all music to me** to see everything.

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
- `backend/routes/library/handlers/myLibrary.ts`: `/api/library/my-library/*`.
- Frontend: `MyLibraryGroup.tsx` (settings), `pages/album/MyLibraryAlbum.tsx` (album button,
  greyed songs).

## Keeping up with upstream

Rebase on `lklynet/aurral` `main`. Conflicts are most likely in `libraryQuery/core.ts`,
`libraryQuery/pageSql.ts`, `libraryQuery/libraryPage.ts`, `routes/subsonic.ts` and
`pages/album/AlbumPage.tsx`. After a rebase run `pnpm run check`, `pnpm test` and
`.tests/library/user-library-scope.test.ts`. New upstream reads that bypass
`normalizeSource()` would show every listener's music; the scope test is the place to add
a case for them.
