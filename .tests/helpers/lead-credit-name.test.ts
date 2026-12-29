import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { leadCreditName } from "../../lib/artistCredit.ts";

test("a credit's lead artist names a Picks playlist; a band's own name stays whole", () => {
  assert.equal(
    leadCreditName("Angela Lansbury, Jerry Orbach & The Chorus of Beauty and the Beast", [
      "a",
      "b",
      "c",
    ]),
    "Angela Lansbury",
  );
  assert.equal(leadCreditName("Earth, Wind & Fire", ["one"]), "Earth, Wind & Fire");
  assert.equal(leadCreditName("Earth, Wind & Fire", undefined), "Earth, Wind & Fire");
});
