// @vitest-environment happy-dom
// "Pick up again": what is kept of a thing opened from the launcher, for how long, and what takes it out again.
import { beforeEach, describe, expect, it } from "vitest";
import { must } from "../testSupport";
import type { CrossHit } from "./crossSearch";
import {
  OPENED_DAYS, OPENED_KEY, OPENED_MAX, OPENED_OFF_KEY, OPENED_WORKSPACES, clearOpened, forgetBrowsedOpened, forgetOpened, hitOf, keepOpened, liftOpened,
  noteOpened, openedIn, openedList, openedOf, openedOn, pruneOpened, reloadOpened, withOpened, type Opened,
} from "./openedLately";

const NOW = 1_800_000_000_000, DAY = 86_400_000;
const note = (id: string, more: Partial<CrossHit> = {}): CrossHit => ({ id: `note:dev.mini.notes:${id}`, kind: "note", title: `Note ${id}`, appId: "dev.mini.notes", ref: id, workspace: "a", ...more });
const page = (n: number): CrossHit => ({ id: `history:dev.mini.browser:https://x.test/${n}`, kind: "history", title: `Page ${n}`, appId: "dev.mini.browser", url: `https://x.test/${n}`, workspace: "a" });
const titles = (l: readonly Opened[]) => l.map((o) => o.title);

beforeEach(() => { localStorage.clear(); openedOn.value = true; openedList.value = []; });

describe("what is kept", () => {
  it("keeps the kind, id, name and app, and nothing of what is inside", () => {
    const o = openedOf(note("1", { sub: "my secret plan", hay: "my secret plan in full" }), "a", NOW);
    expect(o).toEqual({ ws: "a", id: "note:dev.mini.notes:1", kind: "note", title: "Note 1", appId: "dev.mini.notes", ref: "1", at: NOW, n: 1 });
  });
  it("keeps a file without the line it was found on", () => {
    const o = openedOf({ id: "file:dev.mini.files:docs/a.md", kind: "file", title: "a.md", appId: "dev.mini.files", ref: "docs/a.md", line: 12, hay: "docs/a.md" }, "a", NOW);
    expect(o && hitOf(o)).toEqual({ id: "file:dev.mini.files:docs/a.md", kind: "file", title: "a.md", appId: "dev.mini.files", ref: "docs/a.md", workspace: "a" });
  });
  it("never keeps anything from the Vault, a bot, a recipe, or a thing without a workspace", () => {
    expect(openedOf(note("1", { appId: "dev.mini.vault" }), "a", NOW)).toBeNull();
    expect(openedOf(note("1", { kind: "bot" }), "a", NOW)).toBeNull();
    expect(openedOf(note("1", { kind: "recipe" }), "a", NOW)).toBeNull();
    expect(openedOf(note("1"), "", NOW)).toBeNull();
  });
  it("keeps a kind it does not know yet only when it can be opened again", () => {
    expect(openedOf(note("1", { kind: "event" as never }), "a", NOW)).toBeNull();
  });
});

describe("the list", () => {
  it("puts the last opened first, once, and counts how often", () => {
    let l = withOpened([], must(openedOf(note("1"), "a", NOW)));
    l = withOpened(l, must(openedOf(note("2"), "a", NOW + 1)));
    l = withOpened(l, must(openedOf(note("1"), "a", NOW + 2)));
    expect(l.map((o) => [o.title, o.n])).toEqual([["Note 1", 2], ["Note 2", 1]]);
  });
  it("lists a file once, however it was found", () => {
    const f = must(openedOf({ id: "file:dev.mini.files:a.md", kind: "file", title: "a.md", appId: "dev.mini.files", ref: "a.md" }, "a", NOW));
    const r = must(openedOf({ id: "recent:dev.mini.editor:a.md", kind: "recent", title: "a.md", appId: "dev.mini.editor", ref: "a.md" }, "a", NOW + 1));
    expect(withOpened([f], r).map((o) => o.kind)).toEqual(["recent"]);
  });
  it("stays within its limits: per workspace, in how many workspaces, and in days", () => {
    const of = (ws: string, i: number, at = NOW - i) => must(openedOf(note(`${i}`, { workspace: ws }), ws, at));
    expect(pruneOpened(Array.from({ length: 50 }, (_, i) => of("a", i)), NOW)).toHaveLength(OPENED_MAX);
    expect(pruneOpened(Array.from({ length: 20 }, (_, i) => of(`w${i}`, i)), NOW)).toHaveLength(OPENED_WORKSPACES);
    expect(pruneOpened([of("a", 1, NOW - (OPENED_DAYS + 1) * DAY)], NOW)).toEqual([]);
  });
  it("keeps each workspace's things apart", () => {
    noteOpened(note("1"), "a", NOW);
    noteOpened(note("2", { workspace: "b" }), "b", NOW + 1);
    expect(titles(openedIn(openedList.value, "a", NOW + 1))).toEqual(["Note 1"]);
    expect(titles(openedIn(openedList.value, "b", NOW + 1))).toEqual(["Note 2"]);
  });
});

describe("on this device", () => {
  it("sees what another window opened, and adds to it", () => {
    noteOpened(note("1"), "a", NOW);
    const other = must(localStorage.getItem(OPENED_KEY));
    clearOpened();
    localStorage.setItem(OPENED_KEY, other);
    noteOpened(note("2"), "a", NOW + 1);
    expect(titles(openedList.value)).toEqual(["Note 2", "Note 1"]);
  });
  it("reads nothing it did not write", () => {
    localStorage.setItem(OPENED_KEY, JSON.stringify([null, 3, { id: "x" }, { ...must(openedOf(note("1"), "a", NOW)), title: 4 }]));
    reloadOpened(NOW);
    expect(openedList.value).toEqual([]);
    localStorage.setItem(OPENED_KEY, "{broken");
    expect(() => reloadOpened(NOW)).not.toThrow();
  });
  it("forgets one thing in its own workspace only", () => {
    noteOpened(note("1"), "a", NOW);
    noteOpened(note("1", { workspace: "b" }), "b", NOW);
    forgetOpened("note:dev.mini.notes:1", "a");
    expect(openedList.value.map((o) => o.ws)).toEqual(["b"]);
  });
  it("empties when turned off, keeps nothing while off, and starts empty when turned on", () => {
    noteOpened(note("1"), "a", NOW);
    keepOpened(false);
    expect(localStorage.getItem(OPENED_KEY)).toBeNull();
    noteOpened(note("2"), "a", NOW);
    expect(openedList.value).toEqual([]);
    expect(localStorage.getItem(OPENED_OFF_KEY)).toBe("1");
    keepOpened(true);
    expect(openedList.value).toEqual([]);
    noteOpened(note("3"), "a", NOW);
    expect(titles(openedList.value)).toEqual(["Note 3"]);
  });
  it("loses the web pages opened in the range of a browsing-data clear, and nothing else", () => {
    const now = Date.now();
    noteOpened(page(1), "a", now - 3 * DAY);
    noteOpened(note("1"), "a", now - 1000);
    noteOpened(page(2), "a", now - 500);
    forgetBrowsedOpened({ until: now, agentOnly: true });
    expect(openedList.value).toHaveLength(3);
    forgetBrowsedOpened({ since: now - DAY, until: now });
    expect(titles(openedList.value)).toEqual(["Note 1", "Page 1"]);
    forgetBrowsedOpened({ until: now });
    expect(titles(openedList.value)).toEqual(["Note 1"]);
  });
});

describe("a thing opened often", () => {
  const often = (id: string, n: number): Opened => ({ ...must(openedOf(note(id), "a", NOW)), n });
  const hits = [note("1", { title: "Budget plan" }), note("2", { title: "Budget notes" }), note("3", { title: "Old budget" }), page(1)];
  it("goes before others its name matches as well, and never before a better match", () => {
    const top = [note("0", { title: "Budget" }), ...hits];
    expect(liftOpened(top, "budget", [often("2", 5)]).map((h) => h.ref ?? h.url)).toEqual(["0", "2", "1", "3", "https://x.test/1"]);
  });
  it("changes nothing for one opened once, or not found", () => {
    expect(liftOpened(hits, "budget", [often("2", 1), often("9", 9)])).toBe(hits);
  });
});
