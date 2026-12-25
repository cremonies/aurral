import { Hono } from "hono";
import * as v from "valibot";
import { noCache } from "../../../middleware/cacheHeaders.ts";
import { requireAuth, requireUserAccount } from "../../../middleware/guards.ts";
import type { AppEnv } from "../../../middleware/requestUser.ts";
import { validate } from "../../../middleware/validate.ts";
import {
  addToUserLibrary,
  albumKeyForId,
  getAlbumMembership,
  removeFromUserLibrary,
  setTracksInUserLibrary,
  setUserLibrariesEnabled,
  setListenersCanSeeServer,
  setUserLibraryShowsAll,
  canSearchServer,
  listenersCanSeeServer,
  userLibrariesEnabled,
  userLibraryShowsAll,
} from "../../../services/userLibrary/store.ts";

const entityId = v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number));
const settingsInput = v.object({
  enabled: v.optional(v.boolean()),
  showAll: v.optional(v.boolean()),
  serverSearch: v.optional(v.boolean()),
});

const settingsFor = (user: NonNullable<AppEnv["Variables"]["user"]>) => ({
  enabled: userLibrariesEnabled(),
  showAll: userLibraryShowsAll(user),
  canShowAll: user.role === "admin",
  serverSearch: listenersCanSeeServer(),
  canSearchServer: canSearchServer(user),
});

// Per-user Library: which music a listener sees, and the switches that control it.
export default new Hono<AppEnv>()
  .basePath("/library/my-library")
  .get("/settings", requireAuth, noCache, (c) => c.json(settingsFor(c.var.user), 200))
  .put("/settings", requireAuth, validate("json", settingsInput), (c) => {
    const { enabled, showAll, serverSearch } = c.req.valid("json");
    const changing = [enabled, showAll, serverSearch].some((value) => value !== undefined);
    if (changing && c.var.user.role !== "admin") {
      return c.json({ error: "Forbidden", message: "Admin access required" }, 403);
    }
    if (enabled !== undefined) setUserLibrariesEnabled(enabled);
    if (showAll !== undefined) setUserLibraryShowsAll(c.var.user, showAll);
    if (serverSearch !== undefined) setListenersCanSeeServer(serverSearch);
    return c.json(settingsFor(c.var.user), 200);
  })
  .get(
    "/albums/:albumId",
    requireAuth,
    requireUserAccount,
    noCache,
    validate("param", v.object({ albumId: entityId })),
    (c) => c.json(getAlbumMembership(c.var.user, c.req.valid("param").albumId), 200),
  )
  .post(
    "/albums/:albumId",
    requireAuth,
    requireUserAccount,
    validate("param", v.object({ albumId: entityId })),
    (c) => {
      const { albumId } = c.req.valid("param");
      const key = albumKeyForId(albumId);
      if (!key) return c.json({ error: "Album not found" }, 404);
      addToUserLibrary(c.var.user, "album", key, "added");
      return c.json(getAlbumMembership(c.var.user, albumId), 200);
    },
  )
  .delete(
    "/albums/:albumId",
    requireAuth,
    requireUserAccount,
    validate("param", v.object({ albumId: entityId })),
    (c) => {
      const { albumId } = c.req.valid("param");
      const key = albumKeyForId(albumId);
      if (!key) return c.json({ error: "Album not found" }, 404);
      removeFromUserLibrary(c.var.user, "album", key);
      return c.json(getAlbumMembership(c.var.user, albumId), 200);
    },
  )
  .put(
    "/tracks",
    requireAuth,
    requireUserAccount,
    validate(
      "json",
      v.object({
        trackIds: v.pipe(
          v.array(v.pipe(v.number(), v.integer(), v.minValue(1))),
          v.maxLength(1000),
        ),
        inLibrary: v.boolean(),
      }),
    ),
    (c) => {
      const { trackIds, inLibrary } = c.req.valid("json");
      return c.json({ changed: setTracksInUserLibrary(c.var.user, trackIds, inLibrary) }, 200);
    },
  );
