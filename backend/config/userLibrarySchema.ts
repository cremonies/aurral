import type Database from "better-sqlite3";

// Per-user Library tables live outside the numbered migrations so the fork never takes a
// migration slot that upstream Aurral may use later. Every statement here is idempotent.
const ASSIGNED_EXISTING_KEY = "userLibrary:assignedExisting";

// A listener's music: albums and songs they requested or added (songs by Library id, or by
// recording MBID while a requested song is still downloading), songs and albums they
// starred, songs in their own or shared static playlists, and, for the first admin,
// albums nobody has claimed (music scanned in from folders, or added before this existed).
const VISIBLE_TRACKS_VIEW = `
  CREATE VIEW user_library_visible_tracks AS
    SELECT item.user_id, album_track.track_id
      FROM user_library_items AS item
      JOIN library_albums AS album ON album.identity_key = item.entity_key
      JOIN library_album_tracks AS album_track ON album_track.album_id = album.id
      WHERE item.entity_kind = 'album'
    UNION ALL
    SELECT item.user_id, track.id
      FROM user_library_items AS item
      JOIN library_tracks AS track ON track.identity_key = item.entity_key
      WHERE item.entity_kind = 'track'
    UNION ALL
    SELECT item.user_id, track.id
      FROM user_library_items AS item
      JOIN library_tracks AS track ON track.mbid = item.entity_key COLLATE NOCASE
      WHERE item.entity_kind = 'recording'
    UNION ALL
    SELECT star.user_id, track.id
      FROM subsonic_stars AS star
      JOIN library_tracks AS track ON track.identity_key = star.entity_key
      WHERE star.entity_kind = 'song'
    UNION ALL
    SELECT star.user_id, album_track.track_id
      FROM subsonic_stars AS star
      JOIN library_albums AS album ON album.identity_key = star.entity_key
      JOIN library_album_tracks AS album_track ON album_track.album_id = album.id
      WHERE star.entity_kind = 'album'
    UNION ALL
    SELECT playlist.owner_user_id, playlist_track.library_track_id
      FROM playlists AS playlist
      JOIN playlist_tracks AS playlist_track ON playlist_track.playlist_id = playlist.id
      WHERE playlist.owner_user_id IS NOT NULL
        AND playlist_track.library_track_id IS NOT NULL
        AND json_extract(playlist.import_source_json, '$.provider') IS NOT 'smart'
    UNION ALL
    SELECT member.user_id, playlist_track.library_track_id
      FROM playlist_members AS member
      JOIN playlists AS playlist ON playlist.id = member.playlist_id
      JOIN playlist_tracks AS playlist_track ON playlist_track.playlist_id = playlist.id
      WHERE playlist_track.library_track_id IS NOT NULL
        AND json_extract(playlist.import_source_json, '$.provider') IS NOT 'smart'
    UNION ALL
    SELECT owner.id, album_track.track_id
      FROM (SELECT MIN(id) AS id FROM users WHERE role = 'admin') AS owner
      JOIN library_albums AS album
      JOIN library_album_tracks AS album_track ON album_track.album_id = album.id
      WHERE owner.id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM user_library_items AS claimed
          WHERE claimed.entity_kind = 'album' AND claimed.entity_key = album.identity_key
        )
        AND NOT EXISTS (
          SELECT 1
          FROM library_album_tracks AS claimed_track
          JOIN library_tracks AS claimed_song ON claimed_song.id = claimed_track.track_id
          JOIN user_library_items AS claimed
            ON claimed.entity_kind = 'track' AND claimed.entity_key = claimed_song.identity_key
          WHERE claimed_track.album_id = album.id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM library_album_tracks AS claimed_track
          JOIN library_tracks AS claimed_song ON claimed_song.id = claimed_track.track_id
          JOIN user_library_items AS claimed
            ON claimed.entity_kind = 'recording'
            AND claimed.entity_key = claimed_song.mbid COLLATE NOCASE
          WHERE claimed_track.album_id = album.id AND claimed_song.mbid IS NOT NULL
        )
`;

const REVISION_TRIGGERS: [string, [name: string, event: string][]][] = [
  [
    "user_library_items",
    [
      ["insert", "INSERT"],
      ["delete", "DELETE"],
    ],
  ],
  [
    "subsonic_stars",
    [
      ["insert", "INSERT"],
      ["delete", "DELETE"],
    ],
  ],
  [
    "playlist_tracks",
    [
      ["insert", "INSERT"],
      ["delete", "DELETE"],
      ["update", "UPDATE OF library_track_id"],
    ],
  ],
  [
    "playlist_members",
    [
      ["insert", "INSERT"],
      ["delete", "DELETE"],
    ],
  ],
  [
    "playlists",
    [
      ["delete", "DELETE"],
      ["update", "UPDATE OF owner_user_id, import_source_json"],
    ],
  ],
];

export function initializeUserLibraries(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_library_items (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entity_kind TEXT NOT NULL CHECK (entity_kind IN ('album', 'track', 'recording')),
      entity_key TEXT NOT NULL,
      origin TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, entity_kind, entity_key)
    );
    CREATE INDEX IF NOT EXISTS idx_user_library_items_entity
      ON user_library_items (entity_kind, entity_key);
    CREATE TABLE IF NOT EXISTS user_library_settings (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      show_all INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS user_artist_follows (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      artist_mbid TEXT NOT NULL,
      use_default INTEGER NOT NULL DEFAULT 1,
      rules_json TEXT,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, artist_mbid)
    );
    CREATE TABLE IF NOT EXISTS user_library_revision (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      revision INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO user_library_revision (id, revision) VALUES (1, 0);
    DROP VIEW IF EXISTS user_library_visible_tracks;
    ${VISIBLE_TRACKS_VIEW};
  `);
  // Anything that changes what a listener sees bumps one counter, so each process knows
  // when its cached per-user Library pages are out of date.
  // Bumps count only while separate Libraries are on, so they cost nothing when they're off;
  // turning them on bumps the revision itself.
  for (const [table, events] of REVISION_TRIGGERS) {
    for (const [name, event] of events) {
      const trigger = `user_library_revision_${table}_${name}`;
      db.exec(`DROP TRIGGER IF EXISTS ${trigger};
        CREATE TRIGGER ${trigger} AFTER ${event} ON ${table}
        WHEN EXISTS (SELECT 1 FROM settings WHERE key = 'userLibrary:enabled' AND value = '1')
        BEGIN UPDATE user_library_revision SET revision = revision + 1 WHERE id = 1; END;`);
    }
  }

  const assigned = db.prepare("SELECT 1 FROM settings WHERE key = ?").get(ASSIGNED_EXISTING_KEY);
  if (assigned) return;
  db.transaction(() => {
    // Music from before per-user Libraries belongs to the first admin; other listeners start empty.
    db.prepare(
      `INSERT OR IGNORE INTO user_library_items (user_id, entity_kind, entity_key, origin, created_at)
       SELECT owner.id, 'album', album.identity_key, 'existing', ?
       FROM library_albums AS album
       JOIN (SELECT MIN(id) AS id FROM users WHERE role = 'admin') AS owner
       WHERE owner.id IS NOT NULL`,
    ).run(Date.now());
    db.prepare("INSERT INTO settings (key, value) VALUES (?, '1')").run(ASSIGNED_EXISTING_KEY);
  })();
}
