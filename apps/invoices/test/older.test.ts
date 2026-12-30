// Records as they were stored before a line could have taxes of its own (fixtures/older.json, written by that version): what is read of
// them, on paper, in the year's files and in storage, is what that version read, to the last letter.
import { expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import older from "./fixtures/older.json";
import { readAll } from "./older";

it("reads what was stored before exactly as it was read then", async () => {
  const host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: older.kv }), restore = host.clock.install();
  try {
    const now = await readAll(host), was = older.read as Record<string, unknown>;
    for (const key of Object.keys(was)) expect(JSON.stringify(now[key], null, 1), key).toBe(JSON.stringify(was[key], null, 1));
    expect(Object.keys(now)).toEqual(Object.keys(was));
  } finally { restore(); }
});
