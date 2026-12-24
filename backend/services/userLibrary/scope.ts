import { AsyncLocalStorage } from "node:async_hooks";

// Per-user Library: reads that list music run inside a scope naming the listener.
// Library queries add the scope to their source filter, so every list, search and
// count shows only that listener's music. Work that decides what to download or
// reuse never runs inside a scope and keeps seeing the whole Library.
const scope = new AsyncLocalStorage<number | null>();

const USER_SCOPE_MARK = "@user:";

export const runInUserLibraryScope = <T>(userId: number | null | undefined, run: () => T): T =>
  scope.run(Number.isSafeInteger(userId) && Number(userId) > 0 ? Number(userId) : null, run);

export const runWithoutUserLibraryScope = <T>(run: () => T): T => scope.run(null, run);

export const currentUserLibraryScope = (): number | null => scope.getStore() ?? null;

export function withUserLibraryScope(sourceFilter: string | null): string | null {
  const userId = currentUserLibraryScope();
  if (userId == null) return sourceFilter;
  return `${sourceFilter ?? ""}${USER_SCOPE_MARK}${userId}`;
}

export function splitSourceFilter(sourceFilter: string | null): {
  base: string | null;
  userId: number | null;
} {
  if (!sourceFilter) return { base: null, userId: null };
  const at = sourceFilter.indexOf(USER_SCOPE_MARK);
  if (at === -1) return { base: sourceFilter, userId: null };
  const userId = Number(sourceFilter.slice(at + USER_SCOPE_MARK.length));
  return {
    base: sourceFilter.slice(0, at) || null,
    userId: Number.isSafeInteger(userId) && userId > 0 ? userId : null,
  };
}

// userId is a checked integer, so the literal is safe in SQL built without parameters.
export const userVisibleTrackSql = (alias: string, userId: number) =>
  `${alias}.track_id IN (SELECT track_id FROM user_library_visible_tracks WHERE user_id = ${userId})`;
