import assert from "node:assert/strict";
import { test, afterAll } from "vite-plus/test";

import { cleanupIsolatedState, setupIsolatedBackend } from "../helpers/backendTestHarness.ts";
import { signedInAs } from "../helpers/honoApp.ts";
import { testUser } from "../helpers/userFixtures.ts";

const [state, { db }, libraryStore, subsonic, userLibrary, scope, { api }] =
  await setupIsolatedBackend(
    "user-library-scope",
    () => import("../../backend/config/db-sqlite.ts"),
    () => import("../../backend/services/libraryMediaStore.ts"),
    () => import("../../backend/services/subsonicLibraryService.ts"),
    () => import("../../backend/services/userLibrary/store.ts"),
    () => import("../../backend/services/userLibrary/scope.ts"),
    () => import("../../backend/routes/api.ts"),
  );

afterAll(() => cleanupIsolatedState(state));

function createUser(username: string, role = "user") {
  const row = db
    .prepare<[string, string], { id: number }>(
      "INSERT INTO users (username, password_hash, role, permissions) VALUES (?, '', ?, '{}') RETURNING id",
    )
    .get(username, role);
  assert.ok(row);
  return testUser(row.id, { username, role });
}

userLibrary.setUserLibrariesEnabled(true);
const admin = createUser("admin", "admin");
const listener = createUser("listener");
const other = createUser("other");

const artist = libraryStore.upsertLibraryArtist({
  identityKey: "artist:scope",
  name: "Scope Artist",
});

function addAlbum(title: string, songs: string[]) {
  const album = libraryStore.upsertLibraryAlbum({
    identityKey: `album:${title}`,
    artistId: artist.id,
    title,
    albumArtist: artist.name,
    releaseDate: "2020-01-01",
  });
  const tracks = songs.map((song, index) => {
    const track = libraryStore.upsertLibraryTrack({
      identityKey: `track:${title}:${song}`,
      title: song,
      artistName: artist.name,
    });
    libraryStore.linkLibraryAlbumTrack({
      albumId: album.id,
      trackId: track.id,
      trackNumber: index + 1,
    });
    libraryStore.upsertLibraryMediaFile({
      trackId: track.id,
      albumId: album.id,
      source: "aurral",
      path: `/music/${title}/${song}.flac`,
      format: "flac",
      available: true,
    });
    return track;
  });
  return { album, tracks };
}

const kept = addAlbum("Kept Album", ["One", "Two"]);
const shared = addAlbum("Shared Album", ["Three", "Four"]);

const albumNames = (user: ReturnType<typeof createUser>) =>
  userLibrary
    .runAsListener(user, () => subsonic.getAlbumList({ type: "alphabeticalByName" }, user))
    .map((album) => album.name)
    .sort();

test("a listener sees only the albums they added", () => {
  assert.deepEqual(albumNames(listener), []);
  userLibrary.addToUserLibrary(listener, "album", kept.album.identity_key, "added");
  assert.deepEqual(albumNames(listener), ["Kept Album"]);
  assert.deepEqual(albumNames(other), []);
});

test("albums nobody claimed belong to the first admin", () => {
  assert.deepEqual(albumNames(admin), ["Shared Album"]);
});

test("a starred song brings only that song of its album", () => {
  db.prepare(
    "INSERT INTO subsonic_stars (user_id, entity_kind, entity_key, created_at) VALUES (?, 'song', ?, ?)",
  ).run(other.id, shared.tracks[0]!.identity_key, Date.now());
  assert.deepEqual(albumNames(other), ["Shared Album"]);
  const membership = userLibrary.getAlbumMembership(other, shared.album.id);
  assert.equal(membership.wholeAlbum, false);
  assert.deepEqual(membership.trackIds, [shared.tracks[0]!.id]);
});

test("work outside a listener scope still sees the whole Library", () => {
  const names = subsonic
    .getAlbumList({ type: "alphabeticalByName" }, listener)
    .map((album) => album.name)
    .sort();
  assert.deepEqual(names, ["Kept Album", "Shared Album"]);
  assert.equal(scope.currentUserLibraryScope(), null);
});

test("an admin who shows all music sees every album", () => {
  userLibrary.setUserLibraryShowsAll(admin, true);
  assert.deepEqual(albumNames(admin), ["Kept Album", "Shared Album"]);
  userLibrary.setUserLibraryShowsAll(admin, false);
  assert.deepEqual(albumNames(admin), ["Shared Album"]);
});

test("with separate Libraries off, everyone sees the whole Library", () => {
  userLibrary.setUserLibrariesEnabled(false);
  assert.deepEqual(albumNames(listener), ["Kept Album", "Shared Album"]);
  userLibrary.setUserLibrariesEnabled(true);
});

test("removing an album takes it out of the listener's Library", () => {
  userLibrary.removeFromUserLibrary(listener, "album", kept.album.identity_key);
  assert.deepEqual(albumNames(listener), []);
});

test("the Library page lists only the signed-in listener's albums", async () => {
  userLibrary.addToUserLibrary(listener, "album", kept.album.identity_key, "added");
  const app = signedInAs(listener).route("/", api);
  const response = await app.request("/library?kind=albums&pageSize=20");
  assert.equal(response.status, 200);
  const page = (await response.json()) as { items: { title?: string; name?: string }[] };
  assert.deepEqual(
    page.items.map((item) => item.title ?? item.name),
    ["Kept Album"],
  );
});

test("an album page shows every song, and the membership route says which are the listener's", async () => {
  const app = signedInAs(other).route("/", api);
  const page = await app.request(`/library?kind=tracks&pageSize=20&albumId=${shared.album.id}`);
  assert.equal(page.status, 200);
  const body = (await page.json()) as { items: { title: string }[] };
  assert.deepEqual(body.items.map((track) => track.title).sort(), ["Four", "Three"]);

  const membership = await app.request(`/library/my-library/albums/${shared.album.id}`);
  assert.deepEqual(await membership.json(), {
    inLibrary: true,
    wholeAlbum: false,
    trackIds: [shared.tracks[0]!.id],
  });
});

test("adding and removing an album through the API changes what the listener lists", async () => {
  const app = signedInAs(other).route("/", api);
  const added = await app.request(`/library/my-library/albums/${kept.album.id}`, {
    method: "POST",
  });
  assert.equal(added.status, 200);
  assert.equal(((await added.json()) as { wholeAlbum: boolean }).wholeAlbum, true);
  assert.deepEqual(albumNames(other), ["Kept Album", "Shared Album"]);
  await app.request(`/library/my-library/albums/${kept.album.id}`, { method: "DELETE" });
  assert.deepEqual(albumNames(other), ["Shared Album"]);
});

test("a song requested by recording MBID shows once the Library has it", () => {
  userLibrary.addToUserLibrary(
    other,
    "recording",
    "ABCDEF00-0000-4000-8000-000000000001",
    "requested",
  );
  const recorded = addAlbum("Downloaded Later", ["Five"]);
  db.prepare("UPDATE library_tracks SET mbid = ? WHERE id = ?").run(
    "abcdef00-0000-4000-8000-000000000001",
    recorded.tracks[0]!.id,
  );
  assert.ok(albumNames(other).includes("Downloaded Later"));
  assert.ok(!albumNames(listener).includes("Downloaded Later"));
});

test("only an admin can turn on showing all music", async () => {
  const app = signedInAs(listener).route("/", api);
  const response = await app.request("/library/my-library/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ showAll: true }),
  });
  assert.equal(response.status, 403);
});

test("Library search finds only the listener's music", async () => {
  const app = signedInAs(listener).route("/", api);
  const response = await app.request("/search/library?q=Album&limit=20");
  assert.equal(response.status, 200);
  const text = JSON.stringify(await response.json());
  assert.ok(text.includes("Kept Album"));
  assert.ok(!text.includes("Shared Album"));
});

test("songs are added one by one, and taking one out of a whole album keeps the others", async () => {
  const songs = addAlbum("Picked Songs", ["Six", "Seven", "Eight"]);
  const app = signedInAs(listener).route("/", api);
  const put = (trackIds: number[], inLibrary: boolean) =>
    app.request("/library/my-library/tracks", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ trackIds, inLibrary }),
    });

  assert.equal((await put([songs.tracks[1]!.id], true)).status, 200);
  assert.deepEqual(userLibrary.getAlbumMembership(listener, songs.album.id).trackIds, [
    songs.tracks[1]!.id,
  ]);

  userLibrary.addToUserLibrary(listener, "album", songs.album.identity_key, "added");
  await put([songs.tracks[0]!.id], false);
  const after = userLibrary.getAlbumMembership(listener, songs.album.id);
  assert.equal(after.wholeAlbum, false);
  assert.deepEqual(
    after.trackIds.toSorted((a, b) => a - b),
    [songs.tracks[1]!.id, songs.tracks[2]!.id],
  );
});

test("search lists music on the server that isn't the listener's yet", async () => {
  const app = signedInAs(listener).route("/", api);
  const search = async () =>
    (await (await app.request("/search/server?q=Shared&limit=10")).json()) as {
      albums: { title: string }[];
    };
  assert.deepEqual(
    (await search()).albums.map((album) => album.title),
    ["Shared Album"],
  );
  userLibrary.addToUserLibrary(listener, "album", shared.album.identity_key, "added");
  assert.deepEqual((await search()).albums, []);
  userLibrary.removeFromUserLibrary(listener, "album", shared.album.identity_key);
  userLibrary.setListenersCanSeeServer(false);
  assert.deepEqual((await search()).albums, []);
  userLibrary.setListenersCanSeeServer(true);
});

test("following is per listener: the server watches the widest rules until the last one leaves", async () => {
  const follows = await import("../../backend/services/userLibrary/follows.ts");
  const mbid = "5b11f4ce-a62d-471e-81fc-a69a8278c7da";
  const followed = libraryStore.upsertLibraryArtist({
    identityKey: "artist:followed",
    mbid,
    name: "Followed Artist",
  });
  const old = libraryStore.upsertLibraryAlbum({
    identityKey: "album:followed-old",
    artistId: followed.id,
    title: "Old Record",
    albumArtist: followed.name,
  });
  const rules = (overrides: Partial<Parameters<typeof follows.combineRules>[0][number]>) => ({
    catalog: "none" as const,
    sinceYear: null,
    latestCount: 1,
    newReleases: false,
    types: ["album"],
    extraTypes: [],
    edition: "standard" as const,
    topTracks: 0,
    ...overrides,
  });

  const first = follows.followArtist(listener, mbid, {
    useDefault: false,
    rules: rules({ newReleases: true }),
  });
  assert.equal(first?.useDefault, false);
  assert.ok(
    db
      .prepare("SELECT 1 FROM user_library_items WHERE user_id = ? AND entity_key = ?")
      .get(listener.id, old.identity_key),
    "music already on the server joins the new follower's Library",
  );

  const both = follows.followArtist(other, mbid, {
    useDefault: false,
    rules: rules({ catalog: "all", types: ["ep"], topTracks: 5 }),
  });
  assert.deepEqual(both?.rules, {
    ...rules({ catalog: "all", newReleases: true, types: ["album", "ep"], topTracks: 5 }),
  });

  follows.addReleaseForFollowers(mbid, "album:new-release");
  const holders = db
    .prepare<[string], { user_id: number }>(
      "SELECT user_id FROM user_library_items WHERE entity_key = ? ORDER BY user_id",
    )
    .all("album:new-release")
    .map((row) => row.user_id);
  assert.deepEqual(holders, [listener.id, other.id]);

  const left = follows.followArtist(listener, mbid, null);
  assert.deepEqual(left?.rules?.types, ["ep"], "the other follower keeps the artist watched");
  assert.equal(follows.personalMonitoring(listener, mbid, { monitored: true }).monitored, false);
  assert.equal(follows.personalMonitoring(other, mbid, { monitored: true }).monitored, true);
  assert.equal(follows.followArtist(other, mbid, null), null, "nobody follows: stop watching");
});

test("page totals and artist lists change as soon as a listener adds or removes music", async () => {
  const app = signedInAs(other).route("/", api);
  const read = async (kind: string) =>
    (await (await app.request(`/library?kind=${kind}&pageSize=20`)).json()) as {
      total: number;
      items: { title?: string; name?: string }[];
    };
  const before = await read("albums");
  const artistsBefore = (await read("artists")).items.map((item) => item.name);
  userLibrary.addToUserLibrary(other, "album", kept.album.identity_key, "added");
  const after = await read("albums");
  assert.equal(after.total, before.total + 1);
  assert.ok(after.items.some((item) => (item.title ?? item.name) === "Kept Album"));
  const artistsAfter = (await read("artists")).items.map((item) => item.name);
  assert.ok(artistsAfter.length >= artistsBefore.length);
  userLibrary.removeFromUserLibrary(other, "album", kept.album.identity_key);
  assert.equal((await read("albums")).total, before.total);
  assert.deepEqual(
    (await read("artists")).items.map((item) => item.name),
    artistsBefore,
  );
});

test("a player can only stream or download songs the listener can see", () => {
  const stranger = createUser("stranger");
  const song = kept.tracks[0]!;
  const id = libraryStore.subsonicId("song", song.identity_key);
  assert.equal(subsonic.resolveStreamPath(id, stranger), null, "another listener's song by id");
  userLibrary.addToUserLibrary(stranger, "album", kept.album.identity_key, "added");
  assert.equal(subsonic.resolveStreamPath(id, stranger), "/music/Kept Album/One.flac");
  userLibrary.removeFromUserLibrary(stranger, "album", kept.album.identity_key);
  userLibrary.setUserLibrariesEnabled(false);
  assert.equal(subsonic.resolveStreamPath(id, stranger), "/music/Kept Album/One.flac");
  userLibrary.setUserLibrariesEnabled(true);
});

test("a song in the listener's own flow plays even when someone else downloaded it", async () => {
  const { flowPlaylistConfig } =
    await import("../../backend/services/playlists/flowPlaylistConfig.ts");
  const { DEFAULT_PERMISSIONS } = await import("../../lib/permissions.ts");
  const fan = { ...createUser("flow-fan"), permissions: DEFAULT_PERMISSIONS };
  const song = shared.tracks[1]!;
  const id = libraryStore.subsonicId("song", song.identity_key);
  assert.equal(subsonic.resolveStreamPath(id, fan), null);
  const flow = flowPlaylistConfig.createFlow({ name: "Fan Flow", size: 5, ownerUserId: fan.id });
  db.prepare(
    `INSERT INTO download_jobs (id, artist_name, track_name, owner_id, owner_type, status, final_path, created_at)
     VALUES ('job-fan', 'Scope Artist', 'Four', ?, ?, 'done', ?, ?)`,
  ).run(flow.id, flow.id, "/music/Shared Album/Four.flac", Date.now());
  assert.equal(subsonic.resolveStreamPath(id, fan), "/music/Shared Album/Four.flac");
});

test("playlist cleanup keeps a song another listener has in their Library", async () => {
  const { keptInListenerLibraries } =
    await import("../../backend/services/userLibrary/retention.ts");
  const owner = createUser("playlist-owner");
  const keeper = createUser("keeper");
  const song = shared.tracks[0]!;
  const file = "/music/Shared Album/Three.flac";

  userLibrary.addToUserLibrary(owner, "track", song.identity_key, "requested");
  assert.equal(keptInListenerLibraries(file, owner.id), false, "only the playlist's own request");

  userLibrary.addToUserLibrary(keeper, "album", shared.album.identity_key, "added");
  assert.equal(keptInListenerLibraries(file, owner.id), true, "another listener's album");
  userLibrary.removeFromUserLibrary(keeper, "album", shared.album.identity_key);
  assert.equal(keptInListenerLibraries(file, owner.id), false);

  userLibrary.addToUserLibrary(owner, "album", shared.album.identity_key, "added");
  assert.equal(keptInListenerLibraries(file, owner.id), true, "the owner added it on purpose");
  userLibrary.removeFromUserLibrary(owner, "album", shared.album.identity_key);

  userLibrary.addToUserLibrary(keeper, "track", song.identity_key, "requested");
  userLibrary.setUserLibrariesEnabled(false);
  assert.equal(keptInListenerLibraries(file, owner.id), false, "off: upstream rules only");
  userLibrary.setUserLibrariesEnabled(true);
  assert.equal(keptInListenerLibraries(file, owner.id), true, "another listener's request");
});

test("radio for a listener plays only their Library", async () => {
  const { buildRadio } = await import("../../backend/services/radio.ts");
  const dj = createUser("radio-listener");
  userLibrary.addToUserLibrary(dj, "album", kept.album.identity_key, "added");
  const options = {
    userId: dj.id,
    user: dj,
    seed: { trackIds: [String(kept.tracks[0]!.id)] },
    limit: 10,
    fill: "fallback" as const,
    similarArtists: async () => [],
    random: () => 0.5,
  };
  const everything = await buildRadio(options);
  const shown = await scope.runInUserLibraryScope(dj.id, () => buildRadio(options));
  const sharedIds = new Set(shared.tracks.map((track) => track.id));
  assert.ok(
    everything.some((id) => sharedIds.has(id)),
    "outside a scope radio sees everything",
  );
  assert.ok(shown.length > 0);
  assert.ok(!shown.some((id) => sharedIds.has(id)), "inside it, only the listener's songs");
});

test("a missing or empty Library folder pauses missing-song searches", async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const { libraryFolderLooksDisconnected } =
    await import("../../backend/services/libraryRootGuard.ts");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aurral-root-"));
  assert.equal(await libraryFolderLooksDisconnected(root), false, "no files went missing");
  db.prepare("UPDATE library_media_files SET available = 0 WHERE path = ?").run(
    "/music/Kept Album/Two.flac",
  );
  try {
    assert.equal(await libraryFolderLooksDisconnected(path.join(root, "gone")), true);
    assert.equal(await libraryFolderLooksDisconnected(root), true, "empty");
    await fs.mkdir(path.join(root, ".aurral-staging"));
    assert.equal(await libraryFolderLooksDisconnected(root), true, "only a hidden work folder");
    await fs.mkdir(path.join(root, "Scope Artist"));
    assert.equal(await libraryFolderLooksDisconnected(root), false);
  } finally {
    db.prepare("UPDATE library_media_files SET available = 1 WHERE path = ?").run(
      "/music/Kept Album/Two.flac",
    );
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a listener keeps an album and its songs when the album is matched again", () => {
  const matched = addAlbum("Matched Album", ["Five", "Six"]);
  const keeper = createUser("album-keeper");
  const songKeeper = createUser("song-keeper");
  userLibrary.addToUserLibrary(keeper, "album", matched.album.identity_key, "added");
  userLibrary.addToUserLibrary(songKeeper, "track", matched.tracks[1]!.identity_key, "added");

  // Match album gives it a release group, which changes the album's key.
  const result = libraryStore.setLibraryAlbumReleaseGroup(matched.album.id, "matched-group", {
    allowTagged: true,
  });
  assert.ok(result.album);
  assert.notEqual(result.album.identity_key, matched.album.identity_key);
  // Identifying a song changes its key the same way.
  libraryStore.rekeyLibraryTrack(matched.tracks[1]!.id, "recording:matched-six");

  assert.deepEqual(albumNames(keeper), ["Matched Album"]);
  assert.deepEqual(albumNames(songKeeper), ["Matched Album"]);
  assert.deepEqual(userLibrary.getAlbumMembership(songKeeper, result.album.id).trackIds, [
    matched.tracks[1]!.id,
  ]);
});

// Fork: apps that only offer Delete (Aurral Pocket) remove music from the listener's own Library.
test("a listener's Delete takes an album out of their Library and leaves its files", async () => {
  const deleter = createUser("deleter");
  userLibrary.addToUserLibrary(deleter, "album", kept.album.identity_key, "added");
  userLibrary.addToUserLibrary(other, "album", kept.album.identity_key, "added");
  const app = signedInAs({
    ...deleter,
    permissions: { deleteAlbum: true, deleteTrack: true },
  }).route("/", api);
  const response = await app.request(`/library/albums/${kept.album.id}?deleteFiles=true`, {
    method: "DELETE",
  });
  assert.equal(response.status, 200);
  assert.deepEqual(albumNames(deleter), []);
  assert.ok(albumNames(other).includes("Kept Album"));
  const files = db
    .prepare<[number], { n: number }>(
      "SELECT COUNT(*) AS n FROM library_media_files WHERE album_id = ? AND available = 1",
    )
    .get(kept.album.id);
  assert.equal(files?.n, 2);
});

test("a listener's Delete on a song keeps the album's other songs in their Library", async () => {
  const deleter = createUser("song-deleter");
  userLibrary.addToUserLibrary(deleter, "album", kept.album.identity_key, "added");
  const app = signedInAs({ ...deleter, permissions: { deleteTrack: true } }).route("/", api);
  const response = await app.request(`/library/tracks/${kept.tracks[0]!.id}`, {
    method: "DELETE",
  });
  assert.equal(response.status, 200);
  const membership = await app.request(`/library/my-library/albums/${kept.album.id}`);
  assert.deepEqual(await membership.json(), {
    inLibrary: true,
    wholeAlbum: false,
    trackIds: [kept.tracks[1]!.id],
  });
});

test("a listener's Delete on an artist takes all of the artist's albums out of their Library", async () => {
  const deleter = createUser("artist-deleter");
  userLibrary.addToUserLibrary(deleter, "album", kept.album.identity_key, "added");
  userLibrary.addToUserLibrary(deleter, "album", shared.album.identity_key, "added");
  const app = signedInAs({ ...deleter, permissions: { deleteArtist: true } }).route("/", api);
  const response = await app.request(`/library/artists/${artist.id}?deleteFiles=true`, {
    method: "DELETE",
  });
  assert.equal(response.status, 200);
  assert.deepEqual(albumNames(deleter), []);
  assert.ok(albumNames(other).length > 0);
});
