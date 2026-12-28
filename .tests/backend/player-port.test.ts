import assert from "node:assert/strict";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "vite-plus/test";

import { createPlayerServer, playerApiUrl } from "../../backend/services/playerPort.ts";

test("only the Subsonic API passes the player port", () => {
  assert.equal(playerApiUrl("/rest/ping.view?u=a"), "/rest/ping.view?u=a");
  assert.equal(playerApiUrl("/rest"), "/rest");
  assert.equal(playerApiUrl("/rest//stream"), "/rest/stream");
  for (const blocked of [
    "/",
    "/api/settings",
    "/restore",
    "/rest/../api/users",
    "/rest/%2e%2e/api/users",
    "/rest/%2E%2E%2Fapi",
    "/rest/..%5capi",
    "/login",
    "//rest/stream",
  ]) {
    assert.equal(playerApiUrl(blocked), null, blocked);
  }
});

test("the player port answers the API and refuses the app", async () => {
  const seen: string[] = [];
  const server = createPlayerServer((req) => {
    seen.push(new URL(req.url).pathname);
    return new Response("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const get = (path: string) =>
    new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
  try {
    assert.equal(await get("/rest/ping.view"), 200);
    assert.equal(await get("/api/settings"), 404);
    assert.equal(await get("/rest/%2e%2e/api/settings"), 404);
    assert.equal(await get("/"), 404);
    assert.deepEqual(seen, ["/rest/ping.view"]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
