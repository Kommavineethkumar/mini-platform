// Which typed words mean "look only there", and which are an ordinary search.
import { must } from "../../testSupport";
import { describe, expect, it } from "vitest";
import { PLACE_OFFERS, TYPED_PLACES, offerRows, offeredBy, offeredPlaces, placeSays, placesNow, readPlace, widenRow } from "./typedPlace";

const all = TYPED_PLACES;
const read = (t: string) => { const r = readPlace(t, all); return r ? [r.place.word, r.rest] : null; };

describe("readPlace", () => {
  it("takes the place and leaves what to look for", () => {
    expect(read("in notes budget")).toEqual(["notes", "budget"]);
    expect(read("notes: budget")).toEqual(["notes", "budget"]);
    expect(read("In Files  tax invoice 2025")).toEqual(["files", "tax invoice 2025"]);
    for (const w of ["tabs", "chats", "tasks", "history", "bookmarks", "settings", "apps"]) expect(read(`in ${w} x`), w).toEqual([w, "x"]);
  });
  it("takes either word for Creative's sessions, while Creative is on", () => {
    expect([read("in sessions retro"), read("in creative retro")]).toEqual([["sessions", "retro"], ["sessions", "retro"]]);
    expect(readPlace("in sessions retro", placesNow([]))).toBeNull();
    expect(readPlace("in sessions retro", placesNow([], (id) => id === "dev.mini.creative"))?.place.kinds).toEqual(["live"]);
    expect(offeredPlaces("in cr", all).map((p) => p.label)).toEqual(["Creative sessions"]);
  });
  it("takes it as soon as the word is finished", () => {
    expect(read("in notes ")).toEqual(["notes", ""]);
    expect(read("notes: ")).toEqual(["notes", ""]);
  });
  it("leaves ordinary searches as they are", () => {
    for (const t of ["", "in", "in ", "in no", "in notes", "notes", "notes budget", "in progress", "in progress tasks", "files changed", "sign in notes budget", "inbox", "in notesapp x",
      "note: buy milk", "notes:", "notes:budget", "file:///tmp/a", "https://notes.test/ a", "in notes\nsecond line", "notes: a\nb", "todo: call"]) expect(read(t), JSON.stringify(t)).toBeNull();
  });
  it("only knows places something can answer for", () => {
    expect(readPlace("in notes budget", placesNow([]))).toBeNull();
    expect(readPlace("in settings theme", placesNow([]))?.place.word).toBe("settings");
    expect(readPlace("in notes budget", placesNow([{ id: "notes.search.v1" }]))?.place.word).toBe("notes");
  });
});

describe("offeredPlaces", () => {
  const offer = (t: string) => offeredPlaces(t, all).map((p) => p.word);
  it("offers places while one is being typed", () => {
    expect(offer("in ")).toHaveLength(PLACE_OFFERS);
    expect(offer("in ")[0]).toBe("notes");
    expect(offer("in no")).toEqual(["notes"]);
    expect(offer("in t")).toEqual(["tabs", "tasks", "team"]);
    expect(offer("in notes")).toEqual(["notes"]);
  });
  it("offers nothing for words that become none", () => {
    for (const t of ["", "in", "no", "in progress", "in no x"]) expect(offer(t), t).toEqual([]);
  });
  it("names each in plain words", () => {
    const row = must(offerRows(offeredPlaces("in no", all))[0], "the row");
    expect(row.title).toBe("Search only in Notes");
    expect(offeredBy(row)?.word).toBe("notes");
    expect(offeredBy(widenRow("x"))).toBeNull();
  });
});

it("says what a place has not got, and only once it has looked", () => {
  const notes = must(all[0], "Notes");
  expect(placeSays(notes, "", false)).toBe("Only in Notes. Type what to look for.");
  expect(placeSays(notes, "budget", true)).toBe('Looking for “budget” in Notes…');
  expect(placeSays(notes, "budget", false)).toBe('Nothing in Notes matches “budget”.');
});

it("has one place for each word, and a name for each", () => {
  const words = all.flatMap((p) => [p.word, ...(p.also ? [p.also] : [])]);
  expect(new Set(words).size).toBe(words.length);
  for (const p of all) expect(!!p.scope !== !!p.kinds?.length, p.word).toBe(true);
});
