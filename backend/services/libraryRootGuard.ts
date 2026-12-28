import fs from "node:fs/promises";
import { db } from "../config/db-sqlite.ts";
import { resolveDownloadRoot } from "./downloadFolderConfig.ts";
import { isLibraryScanExcludedDirectory } from "./libraryFileScanner.ts";

// Fork: when the Library folder is gone or empty, a scan marks its files unavailable instead of
// forgetting them (it looks like a disconnected drive or share). Retrying those "missing" songs
// would download the whole Library again into the empty folder, so missing-song searches wait
// for it to return.
const managedFilesStmt = db.prepare<[], { found: number }>(
  "SELECT 1 AS found FROM library_media_files WHERE source = 'aurral' AND available = 0 LIMIT 1",
);

export async function libraryFolderLooksDisconnected(root = resolveDownloadRoot()) {
  if (!managedFilesStmt.get()) return false;
  const entries = await fs.readdir(root).catch(() => null);
  if (entries === null) return true;
  return !entries.some((name) => !isLibraryScanExcludedDirectory(name));
}
