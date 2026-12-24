import { hc } from "hono/client";
import type myLibrary from "../../../../../backend/routes/library/handlers/myLibrary.ts";
import { API_BASE_URL, apiFetch } from "../core.ts";

export const myLibraryClient = hc<typeof myLibrary>(API_BASE_URL, { fetch: apiFetch }).library[
  "my-library"
];
