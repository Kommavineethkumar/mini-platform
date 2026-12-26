import { describe, expect, it } from "vitest";
import type { PaletteItem } from "../../state/rank";
import { countWords, foundIn, placeFor, stepPlace, stripParts } from "./foundIn";
import { asksForKept, keptFor, keptRow, placeKept } from "./keptRows";
import { TYPED_PLACES } from "./typedPlace";

const hits = (kind: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${kind}:${i}`, kind }) as never);
const search = { appId: "dev.mini.trips", appName: "Trips", label: "Trips", action: "trips.search.v1", asked: true, ours: true };
const thing = (id: string, more = {}): PaletteItem => ({ id: `thing:${id}`, kind: "thing", title: id, icon: "globe", data: { search, item: { id, title: id }, ...more } });
const words = (l: ReturnType<typeof foundIn>) => l.map((f) => `${f.place.label} ${countWords(f)}`);

describe("where it was found", () => {
  it("counts each place, says when a list was cut short, and leaves out what has nothing", () => {
    const list = foundIn([...hits("task", 5), ...hits("note", 2), ...hits("note", 2), ...hits("event", 3), ...hits("session", 1)], [thing("Lisbon"), thing("Oslo"), thing("add", { changes: true })]);
    expect(words(list)).toEqual(["Notes 2", "Tasks 5+", "Events 3+", "Terminal 1", "Trips 2"]);
  });
  it("adds files that are open to the files", () => { expect(words(foundIn([...hits("file", 1), ...hits("recent", 2)], []))).toEqual(["Files 3"]); });
  it("keeps the place that is on in sight and has a More only for two or more", () => {
    const list = foundIn(["note", "file", "tab", "chat", "task", "history", "event"].flatMap((k) => hits(k, 1)), []);
    expect(stripParts(list.slice(0, 5), undefined)).toMatchObject({ rest: [] });
    expect(stripParts(list, undefined).shown.map((f) => f.place.label)).toEqual(["Notes", "Files", "Tabs", "Chats"]);
    const on = stripParts(list, "events");
    expect(on.shown.map((f) => f.place.label)).toEqual(["Notes", "Files", "Tabs", "Events"]);
    expect(on.shown.length + on.rest.length).toBe(list.length);
  });
  it("steps through the places and back to everywhere", () => {
    const list = foundIn([...hits("note", 1), ...hits("file", 1)], []);
    expect([stepPlace(list, undefined, 1)?.word, stepPlace(list, "files", 1), stepPlace(list, undefined, -1)?.word]).toEqual(["notes", null, "files"]);
  });
  it("finds a place again by its word", () => {
    expect(placeFor("app:dev.mini.trips", TYPED_PLACES, [search])).toMatchObject({ label: "Trips", things: "dev.mini.trips", kinds: [] });
    expect(placeFor("app:gone", TYPED_PLACES, [search])).toBeUndefined();
    expect(placeFor("notes", [], [])).toBeUndefined();
    expect(placeFor("kind:capital", [], [])?.label).toBe("Capital");
  });
});

describe("kept searches as rows", () => {
  const k = (id: string, q: string, more = {}) => ({ id, ws: "a", q, at: 1, ...more });
  const list = [k("1", "budget", { place: "notes" }), k("2", "venue"), k("3", "x", { name: "Lisbon trip" }), k("4", "d"), k("5", "e")];
  const ids = (q: string, only?: string) => keptFor(list, q, only).map((x) => x.id);
  it("lists the last few with nothing typed, one by its words or name, and all when asked", () => {
    expect(ids("")).toEqual(["1", "2", "3", "4"]);
    expect(ids("", "notes")).toEqual(["1"]);
    expect(ids("budget")).toEqual(["1"]);
    expect(ids("venue")).toEqual([]); // It would only say what is typed again.
    expect(ids("lisbon")).toEqual(["3"]);
    expect(ids("my searches")).toHaveLength(5);
    expect(asksForKept("research")).toBe(false);
  });
  it("says what is new first, and stands after what was found first", () => {
    const row = keptRow(list[0], "Notes", 3);
    expect(row.sub).toBe("3 new · Only in Notes");
    const g = (title: string) => ({ kind: "note" as const, title, items: [] });
    expect(placeKept([g("Notes"), g("Files")], [row], "bud").map((x) => x.title)).toEqual(["Notes", "Your searches", "Files"]);
    expect(placeKept([g("Notes")], [row], "searches")[0].title).toBe("Your searches");
    expect(placeKept([g("Notes")], [], "")).toHaveLength(1);
  });
});
