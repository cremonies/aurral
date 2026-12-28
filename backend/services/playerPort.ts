import { getRequestListener } from "@hono/node-server";
import { createServer, type Server } from "node:http";
import { logger } from "./logger.ts";

// Fork: AURRAL_PLAYER_PORT opens a second port that answers only the Subsonic API (/rest), for
// players away from home. The web app, its API, sign-in pages and websockets stay on the main
// port, so exposing this one exposes nothing else.

type Fetch = Parameters<typeof getRequestListener>[0];

// The path after resolving "..", percent-encoded dots and doubled slashes, or null when it
// isn't part of the player API.
export function playerApiUrl(rawUrl: string | undefined) {
  let url: URL;
  try {
    url = new URL(rawUrl || "/", "http://player.invalid");
  } catch {
    return null;
  }
  const pathname = url.pathname.replace(/\/{2,}/g, "/");
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("..") || decoded.includes("\\")) return null;
  if (pathname !== "/rest" && !pathname.startsWith("/rest/")) return null;
  return `${pathname}${url.search}`;
}

export function createPlayerServer(fetch: Fetch) {
  const listener = getRequestListener(fetch, { overrideGlobalObjects: false });
  const server = createServer((request, response) => {
    const url = playerApiUrl(request.url);
    if (!url) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    request.url = url;
    void listener(request, response);
  });
  server.on("upgrade", (_request, socket) => socket.destroy());
  return server;
}

let playerServer: Server | null = null;

export function startPlayerPort(fetch: Fetch) {
  const port = Number(process.env.AURRAL_PLAYER_PORT);
  if (!Number.isInteger(port) || port <= 0) return;
  playerServer = createPlayerServer(fetch);
  playerServer.on("error", (error) => {
    logger.error("system", "Could not open the player port", { port, reason: String(error) });
  });
  playerServer.listen({ port, host: process.env.AURRAL_HOST || undefined }, () => {
    logger.info("system", `Player API (Subsonic only) on port ${port}`);
  });
}

export function stopPlayerPort() {
  const server = playerServer;
  playerServer = null;
  if (!server) return Promise.resolve();
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
