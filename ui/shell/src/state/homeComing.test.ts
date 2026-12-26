import { describe, expect, it } from "vitest";
import { comingAsk, comingOf, comingWords, readMade, type MadeEvent } from "./homeComing";
import { askThings } from "./homeWork";
import { itemKey, itemOf, type ProjectItem } from "./projects";
import type { SbEntry } from "./sidebarModel";

const N = "dev.mini.notes", C = "dev.mini.canvas", F = "dev.mini.files";
const row = (appId: string, id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "item", title: `Thing ${id}`, ...x });
const of = (...rows: SbEntry[]) => ({ items: rows.map((r, i) => itemOf(r, i + 1)).filter((i): i is ProjectItem => i !== null) });
const plain = (s: string) => s.replace(/\s/g, " ");
/** Local times around Thursday 24 December 2026, 9 AM. */
const at = (day: number, hour = 0, min = 0) => new Date(2026, 11, day, hour, min).getTime();
const now = at(24, 9);
const event = (id: string, start: number, end: number, title = `Event ${id}`): MadeEvent => ({ id, title, start, end });

describe("what Schedule is asked about", () => {
  it("is a thing by the part of its way back that names it", () => {
    expect([[N, "n_1"], [C, "canvas.copy.b1"], ["dev.mini.creative", "s-1"], ["dev.mini.agent", "c1"], [F, "open:plans/Launch.md"], [F, "open:plans/"], ["dev.mini.reader", "open:a.pdf"], ["dev.mini.reader", "a.pdf"], ["dev.mini.editor", "src/a.ts"]]
      .map(([app, id]) => comingAsk(app ?? "", id ?? "")?.params)).toEqual([
      { noteId: "n_1" }, { board: "canvas.copy.b1" }, { session: "s-1" }, { conversationId: "c1" }, { path: "plans/Launch.md" }, { folder: "plans" }, { path: "a.pdf" }, { path: "a.pdf" }, { path: "src/a.ts" },
    ]);
    expect(comingAsk(N, "n_1")?.app).toBe(N);
  });
  it("is never a shared board, an app with no way back, or a name Schedule would refuse", () => {
    expect([comingAsk(C, "w:acc/org/ws"), comingAsk(N, "all-notes"), comingAsk("dev.mini.tables", "t"), comingAsk("toString", "t"), comingAsk(F, "x".repeat(257)), comingAsk(F, "open:")]).toEqual([null, null, null, null, null, null]);
  });
});

describe("what it answers", () => {
  it("is read field by field; a private event says no title", () => {
    expect(readMade({ events: [{ id: "a", title: "Plan\nit", start: 1, end: 2 }, { id: "b", private: true, title: "Secret", start: 1, end: 2 }, { id: "c", start: 1, end: 2 }, { id: "d", start: 2, end: 2 }, { id: 5, start: 1, end: 2 }, { id: "e", start: "1", end: 2 }, null] }))
      .toEqual([event("a", 1, 2, "Plan it"), event("b", 1, 2, "Busy"), event("c", 1, 2, "An event")]);
    expect([readMade(null), readMade({ events: "no" })]).toEqual(["failed", "failed"]);
  });
});

describe("one list", () => {
  const p = of(row(N, "a", { title: "Plan" }), row(N, "b", { title: "Notes" }));
  const things = (entries: SbEntry[] = []) => askThings(p, entries, comingAsk);
  const said = new Map([
    [itemKey({ appId: N, id: "a" }), [event("late", at(26, 9), at(26, 10)), event("over", at(24, 7), at(24, 9))]],
    [itemKey({ appId: N, id: "b" }), [event("on", at(24, 8), at(24, 10))]],
  ]);
  it("is soonest first, says what each is for, and leaves out what is over", () => {
    expect(comingOf(things(), said, now)?.map((r) => [r.id, plain(r.sub), r.day])).toEqual([["on", "On now, until 10:00 AM · for Notes", now], ["late", "Saturday, 9:00 AM to 10:00 AM · for Plan", at(26, 9)]]);
    expect(comingOf(things(), said, at(27))).toBeNull();
  });
  it("drops the events of a thing that became private, with its name", () => {
    expect(comingOf(things([row(N, "b", { private: true })]), said, now)?.map((r) => r.id)).toEqual(["late"]);
  });
});

it("says when, in the person's words", () => {
  const w = (start: number, end: number) => plain(comingWords({ start, end }, now));
  expect(w(at(24, 10), at(24, 11, 30))).toBe("Today, 10:00 AM to 11:30 AM");
  expect(w(at(25, 10), at(25, 11))).toBe("Tomorrow, 10:00 AM to 11:00 AM");
  expect(w(at(25, 22), at(26, 1))).toBe("Tomorrow, 10:00 PM to 1:00 AM");
  expect(w(at(25, 9), at(28, 17))).toBe("Tomorrow, 9:00 AM to Monday at 5:00 PM");
  expect(w(at(23, 9), at(25, 17))).toBe("On now, until tomorrow at 5:00 PM");
  expect([w(at(24), at(25)), w(at(25), at(26)), w(at(25), at(28)), w(at(23), at(26))]).toEqual(["Today, all day", "Tomorrow, all day", "Tomorrow to Sunday", "On now, until tomorrow"]);
});
