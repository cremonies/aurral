import { test, afterAll } from "vite-plus/test";
import assert from "node:assert/strict";
import { cleanupIsolatedState, setupIsolatedBackend } from "../helpers/backendTestHarness.ts";

const [isolatedState, { editionHoldingFiles }] = await setupIsolatedBackend(
  "aurral-rematch-edition",
  () => import("../../backend/services/library/rematch.ts"),
);

afterAll(async () => {
  await cleanupIsolatedState(isolatedState);
});

const release = (id: string, title: string, recordings: string[]) => ({
  id,
  title,
  status: "Official",
  country: [],
  label: [],
  labels: [],
  media: [{ format: "Digital Media", name: "", position: null }],
  trackCount: recordings.length,
  tracks: recordings.map((recordingId, index) => ({
    id: `${id}-${index + 1}`,
    recordingId,
    oldRecordingIds: [],
    title: `Song ${recordingId}`,
    trackNumber: index + 1,
    trackPosition: index + 1,
    mediumNumber: 1,
    durationMs: 180000,
    artistId: null,
  })),
  releaseDate: "1995-06-13",
  disambiguation: "",
});

// Pocahontas: two pressings of the 28-track soundtrack outnumber the Legacy Collection.
const group = {
  id: "f0000000-0000-4000-8000-000000000001",
  title: "Pocahontas",
  releases: [
    release("standard-1", "Pocahontas", ["r1", "r2", "r3"]),
    release("standard-2", "Pocahontas", ["r1", "r2", "r3"]),
    release("legacy", "The Legacy Collection: Pocahontas", ["r1", "r2", "r3", "r4", "r5"]),
  ],
} as unknown as Parameters<typeof editionHoldingFiles>[0];

test("a match moves an album to the edition that holds more of its files", () => {
  assert.equal(editionHoldingFiles(group, new Set(["r4", "r5", "r1"]))?.id, "legacy");
});

test("an album whose files the usual edition holds as well stays on it", () => {
  assert.equal(editionHoldingFiles(group, new Set(["r1", "r2"])), null);
  assert.equal(editionHoldingFiles(group, new Set()), null);
});
