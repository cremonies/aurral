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
  setUserLibrariesEnabled,
  setUserLibraryShowsAll,
  trackKeyForId,
  userLibrariesEnabled,
  userLibraryShowsAll,
} from "../../../services/userLibrary/store.ts";

const entityId = v.pipe(v.string(), v.regex(/^\d+$/), v.transform(Number));
const settingsInput = v.object({
  enabled: v.optional(v.boolean()),
  showAll: v.optional(v.boolean()),
});

// Per-user Library: which music a listener sees, and the switches that control it.
export default new Hono<AppEnv>()
  .basePath("/library/my-library")
  .get("/settings", requireAuth, noCache, (c) =>
    c.json(
      {
        enabled: userLibrariesEnabled(),
        showAll: userLibraryShowsAll(c.var.user),
        canShowAll: c.var.user.role === "admin",
      },
      200,
    ),
  )
  .put("/settings", requireAuth, validate("json", settingsInput), (c) => {
    const { enabled, showAll } = c.req.valid("json");
    const isAdmin = c.var.user.role === "admin";
    if ((enabled !== undefined || showAll !== undefined) && !isAdmin) {
      return c.json({ error: "Forbidden", message: "Admin access required" }, 403);
    }
    if (enabled !== undefined) setUserLibrariesEnabled(enabled);
    if (showAll !== undefined) setUserLibraryShowsAll(c.var.user, showAll);
    return c.json(
      {
        enabled: userLibrariesEnabled(),
        showAll: userLibraryShowsAll(c.var.user),
        canShowAll: isAdmin,
      },
      200,
    );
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
  .post(
    "/tracks/:trackId",
    requireAuth,
    requireUserAccount,
    validate("param", v.object({ trackId: entityId })),
    (c) => {
      const key = trackKeyForId(c.req.valid("param").trackId);
      if (!key) return c.json({ error: "Track not found" }, 404);
      addToUserLibrary(c.var.user, "track", key, "added");
      return c.json({ inLibrary: true }, 200);
    },
  )
  .delete(
    "/tracks/:trackId",
    requireAuth,
    requireUserAccount,
    validate("param", v.object({ trackId: entityId })),
    (c) => {
      const key = trackKeyForId(c.req.valid("param").trackId);
      if (!key) return c.json({ error: "Track not found" }, 404);
      removeFromUserLibrary(c.var.user, "track", key);
      return c.json({ inLibrary: false }, 200);
    },
  );
