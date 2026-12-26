import { afterEach, expect, it, vi } from "vitest";
import { hitsFromNotes } from "./crossSearch";
import { hitsFromEvents } from "./crossSources";
import { headOf } from "./headOf";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
const FAMILY = "👨‍👩‍👧", FLAG = "🇮🇳";

it("cuts plain words at the length, and keeps a short text as it is", () => {
  expect([headOf("Budget", 3), headOf("Budget", 6), headOf("Budget", 0)]).toEqual(["Bud", "Budget", ""]);
});
it("leaves out a character the cut would split", () => {
  expect(headOf("ab👍cd", 3)).toBe("ab");
  expect(headOf("ab👍cd", 4)).toBe("ab👍");
  expect(headOf(`ab${FAMILY}cd`, 5)).toBe("ab");
  expect(headOf(`${FLAG}${FLAG}`, 6)).toBe(FLAG);
  expect(headOf("cafe\u0301s", 4)).toBe("caf");
});
it("never leaves half an emoji on a device that cannot tell characters apart", async () => {
  vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
  vi.resetModules();
  expect((await import("./headOf")).headOf("ab👍cd", 3)).toBe("ab");
});
it("a found note's title and an event's title end on a whole emoji", () => {
  const note = hitsFromNotes({ notes: [{ id: "n", title: `${"a".repeat(78)}👍 plan for the week` }] }, "", "notes")[0];
  expect(note?.title).toBe(`${"a".repeat(78)}…`);
  const start = new Date(2026, 11, 24, 15).toISOString(), end = new Date(2026, 11, 24, 16).toISOString();
  const event = hitsFromEvents([{ id: "e", title: `${"a".repeat(118)}👍 plan`, start, end, day: "2026-12-24" }], "", "schedule", new Date(2026, 11, 24, 9).getTime())[0];
  expect(event?.title).toBe(`${"a".repeat(118)}…`);
});
