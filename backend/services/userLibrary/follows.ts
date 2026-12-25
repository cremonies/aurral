import { db } from "../../config/db-sqlite.ts";
import { FACTORY_MONITOR_RULES, normalizeMonitorRules, type MonitorRules } from "../monitoring.ts";
import { getMonitoringDefaults, readArtistMonitoring } from "../monitoringStore.ts";
import { addToUserLibrary, userLibrariesEnabled } from "./store.ts";

// Following an artist is per listener: the server watches an artist while anyone follows it,
// with the widest of their rules, and downloads each release once. Unfollowing only takes
// that listener off the list.

type Follower = { id: number | string; role?: string } | null | undefined;
type FollowRequest =
  | { useDefault: true; rules?: null }
  | { useDefault: false; rules: MonitorRules };
type FollowRow = { user_id: number; use_default: number; rules_json: string | null };

const followsStmt = db.prepare<[string], FollowRow>(
  "SELECT user_id, use_default, rules_json FROM user_artist_follows WHERE artist_mbid = ?",
);
const followStmt = db.prepare<[string, number], FollowRow>(
  `SELECT user_id, use_default, rules_json FROM user_artist_follows
   WHERE artist_mbid = ? AND user_id = ?`,
);
const upsertFollowStmt = db.prepare<[string, number, string | null, number, number]>(
  `INSERT INTO user_artist_follows (user_id, artist_mbid, use_default, rules_json, created_at)
   SELECT id, ?, ?, ?, ? FROM users WHERE id = ?
   ON CONFLICT (user_id, artist_mbid) DO UPDATE SET
     use_default = excluded.use_default, rules_json = excluded.rules_json`,
);
const deleteFollowStmt = db.prepare<[string, number]>(
  "DELETE FROM user_artist_follows WHERE artist_mbid = ? AND user_id = ?",
);
const firstAdminStmt = db.prepare<[], { id: number }>(
  "SELECT MIN(id) AS id FROM users WHERE role = 'admin'",
);
const artistIdStmt = db.prepare<[string], { id: number }>(
  "SELECT id FROM library_artists WHERE mbid = ?",
);
const artistAlbumKeysStmt = db.prepare<[string], { identity_key: string }>(
  `SELECT album.identity_key FROM library_albums AS album
   JOIN library_artists AS artist ON artist.id = album.artist_id
   WHERE artist.mbid = ?`,
);

const userIdOf = (user: Follower) => {
  const id = Number(user?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const followsActive = (user: Follower) => userLibrariesEnabled() && userIdOf(user) != null;

const parseRules = (json: string | null): MonitorRules => {
  let value: unknown = null;
  try {
    value = JSON.parse(json ?? "null");
  } catch {
    return FACTORY_MONITOR_RULES;
  }
  const normalized = normalizeMonitorRules(value);
  return "rules" in normalized ? normalized.rules : FACTORY_MONITOR_RULES;
};

const toRequest = (row: FollowRow): FollowRequest =>
  row.use_default
    ? { useDefault: true, rules: null }
    : { useDefault: false, rules: parseRules(row.rules_json) };

function saveFollow(userId: number, mbid: string, request: FollowRequest) {
  upsertFollowStmt.run(
    mbid,
    request.useDefault ? 1 : 0,
    request.useDefault ? null : JSON.stringify(request.rules),
    Date.now(),
    userId,
  );
}

// Artists watched before Libraries were separate belong to the first admin, like their music.
function claimUnfollowedArtist(mbid: string) {
  if (followsStmt.all(mbid).length) return;
  const artistId = artistIdStmt.get(mbid)?.id;
  const current = artistId == null ? null : readArtistMonitoring(artistId);
  const adminId = firstAdminStmt.get()?.id;
  if (!current || adminId == null) return;
  saveFollow(
    adminId,
    mbid,
    current.useDefault
      ? { useDefault: true, rules: null }
      : { useDefault: false, rules: current.rules },
  );
}

const CATALOG_RANK: Record<MonitorRules["catalog"], number> = {
  none: 0,
  latest: 1,
  since: 2,
  all: 3,
};

// The widest rules that cover every follower: anything one of them watches gets downloaded.
export function combineRules(all: MonitorRules[]): MonitorRules {
  const [first, ...rest] = all;
  if (!first) return FACTORY_MONITOR_RULES;
  return rest.reduce<MonitorRules>((wide, rules) => {
    const catalog =
      CATALOG_RANK[rules.catalog] > CATALOG_RANK[wide.catalog] ? rules.catalog : wide.catalog;
    const years = [wide, rules]
      .filter((entry) => entry.catalog === "since" && entry.sinceYear != null)
      .map((entry) => Number(entry.sinceYear));
    return {
      catalog,
      sinceYear: catalog === "since" && years.length ? Math.min(...years) : wide.sinceYear,
      latestCount: Math.max(wide.latestCount, rules.latestCount),
      newReleases: wide.newReleases || rules.newReleases,
      types: [...new Set([...wide.types, ...rules.types])],
      extraTypes: [...new Set([...wide.extraTypes, ...rules.extraTypes])],
      edition:
        wide.edition === "expanded" || rules.edition === "expanded" ? "expanded" : "standard",
      topTracks: Math.max(wide.topTracks, rules.topTracks),
    };
  }, first);
}

function serverRequest(mbid: string): FollowRequest | null {
  const requests = followsStmt.all(mbid).map(toRequest);
  if (!requests.length) return null;
  if (requests.every((request) => request.useDefault)) return { useDefault: true, rules: null };
  const defaults = getMonitoringDefaults().rules;
  return {
    useDefault: false,
    rules: combineRules(requests.map((request) => request.rules ?? defaults)),
  };
}

// Record one listener's follow (or unfollow) and return what the server should watch for this
// artist. Undefined when Libraries aren't separate: the request applies to the server as is.
export function followArtist(user: Follower, mbid: string, request: FollowRequest | null) {
  const userId = userIdOf(user);
  if (!followsActive(user) || userId == null) return undefined;
  claimUnfollowedArtist(mbid);
  if (request) {
    const isNew = !followStmt.get(mbid, userId);
    saveFollow(userId, mbid, request);
    if (isNew) addArtistMusicTo(userId, mbid);
  } else {
    deleteFollowStmt.run(mbid, userId);
  }
  return serverRequest(mbid);
}

// Music already on the server joins a new follower's Library without downloading it again.
function addArtistMusicTo(userId: number, mbid: string) {
  for (const { identity_key } of artistAlbumKeysStmt.all(mbid)) {
    addToUserLibrary({ id: userId }, "album", identity_key, "requested");
  }
}

// A release the server downloaded because of a follow goes into every follower's Library.
export function addReleaseForFollowers(mbid: string | null | undefined, albumKey: string | null) {
  if (!mbid || !albumKey || !userLibrariesEnabled()) return;
  claimUnfollowedArtist(mbid);
  for (const { user_id } of followsStmt.all(mbid)) {
    addToUserLibrary({ id: user_id }, "album", albumKey, "requested");
  }
}

// The request the server should act on for this listener's follow change.
export function serverFollowRequest(user: Follower, mbid: string, request: FollowRequest | null) {
  const followed = followArtist(user, mbid, request);
  return followed === undefined ? request : followed;
}

// What one listener follows, in the shape the artist page reads.
export function personalMonitoring<T extends { monitored: boolean }>(
  user: Follower,
  mbid: string,
  server: T,
) {
  const userId = userIdOf(user);
  if (!followsActive(user) || userId == null) return server;
  claimUnfollowedArtist(mbid);
  const row = followStmt.get(mbid, userId);
  if (!row) return { ...server, monitored: false, useDefault: true, rules: null };
  const request = toRequest(row);
  return {
    ...server,
    monitored: true,
    useDefault: request.useDefault,
    rules: request.useDefault ? getMonitoringDefaults().rules : request.rules,
  };
}
