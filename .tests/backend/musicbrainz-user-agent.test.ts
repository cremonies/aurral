import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { resolveMusicbrainzUserAgent } from "../../backend/services/apiClients/musicbrainzHttp.ts";

test("MusicBrainz sees the fork's own name, or the one the owner sets", () => {
  const own = resolveMusicbrainzUserAgent("");
  assert.doesNotMatch(own, /aurral/i);
  assert.match(own, /\( https:\/\/github\.com\/cremonies \)$/);
  assert.equal(
    resolveMusicbrainzUserAgent("  my-music/1.0 ( me@example.com ) "),
    "my-music/1.0 ( me@example.com )",
  );
});
