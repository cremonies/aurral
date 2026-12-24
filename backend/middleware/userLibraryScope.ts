import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./requestUser.ts";
import { runAsListener, userLibraryScopeFor } from "../services/userLibrary/store.ts";

// Reads that list or play Library music show only the listener's own music. Everything
// else (downloads, file details, album pages, requests) keeps reading the whole Library,
// so Aurral never downloads a song again because another listener already has it.
const SCOPED_READS: Record<string, RegExp[]> = {
  GET: [
    /^\/library\/?$/,
    /^\/library\/home$/,
    /^\/library\/albums$/,
    /^\/library\/artists$/,
    /^\/library\/artists\/[^/]+$/,
    /^\/library\/artists\/[^/]+\/queue$/,
    /^\/library\/tracks$/,
    /^\/library\/playback-queue$/,
    /^\/library\/recent$/,
    /^\/library\/recent-releases$/,
    /^\/library\/releases$/,
    /^\/library\/lookup\/[^/]+$/,
    /^\/search(\/library)?$/,
  ],
  POST: [
    /^\/library\/lookup\/batch$/,
    /^\/library\/albums\/lookup\/batch$/,
    /^\/library\/tracks\/queue$/,
    /^\/library\/radio$/,
    /^\/library\/bridge$/,
  ],
};

const apiPath = (path: string) => (path.startsWith("/api/") ? path.slice(4) : path);

export const isScopedLibraryRead = (method: string, path: string) =>
  (SCOPED_READS[method] ?? []).some((pattern) => pattern.test(apiPath(path)));

export const userLibraryScope = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  // An album page lists every song of the album; the page greys out the ones not in the
  // listener's Library (see /library/my-library/albums/:albumId).
  const albumPage = c.req.query("albumId") != null;
  if (
    !user ||
    albumPage ||
    !isScopedLibraryRead(c.req.method, c.req.path) ||
    userLibraryScopeFor(user) == null
  ) {
    await next();
    return;
  }
  await runAsListener(user, () => next());
  // Lists differ per listener, so shared caches must not keep them.
  const cacheControl = c.res.headers.get("Cache-Control");
  if (cacheControl?.includes("public")) {
    c.res.headers.set("Cache-Control", cacheControl.replace("public", "private"));
  }
});
