// The rules of what is ready for a meeting (src/bring.ts), what the other apps find (src/bringFind.ts) and how it opens (src/bringOpen.ts).
import { expect, it, vi } from "vitest";
import {
  BRING_MAX, KEPT_MAX, NOTHING_KEPT, addThing, bringKey, bringTo, broughtTo, fileWay, followed, lastBrought, openPlan, openedSaid, putBack, readKept, readThing, removeThing, sameKey, setEvery, thingWhere, tidy, titleOf,
  type Brought, type BringTo, type Kept, type Thing,
} from "../src/bring";
import { arrange, canAsk, find, typedPage, type FindClient, type Found } from "../src/bringFind";
import { openAll, openThing, type BringHost } from "../src/bringOpen";
import { dayKey } from "../src/model";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const note = (id: string): Thing => ({ kind: "view", app: "dev.mini.notes", view: "main", params: { noteId: id } });
const page = (url: string): Thing => ({ kind: "page", url });
const file = (path: string): Thing => ({ kind: "file", path });
const NOW = new Date(2024, 1, 10, 9).getTime();
const series = (day: string): BringTo => ({ event: "w", day });
const put = (kept: Kept, to: BringTo, title: string, what: Thing, id = title): Kept => { const r = addThing(kept, to, { title, what }, NOW, id); if (!r.ok) throw new Error(r.why); return r.kept; };
const titles = (list: readonly Brought[]) => list.map((b) => b.title);

it("keeps each date of a repeating event apart, with what comes every time first", () => {
  let k = put(NOTHING_KEPT, series("2024-02-06"), "Plan", note("n1"));
  k = put(k, series("2024-02-13"), "Numbers", note("n2"));
  k = setEvery(put(k, series("2024-02-13"), "Board", page("https://a.example/")), series("2024-02-13"), "Board", true);
  expect(titles(broughtTo(k, series("2024-02-06")))).toEqual(["Board", "Plan"]);
  expect(titles(broughtTo(k, series("2024-02-13")))).toEqual(["Board", "Numbers"]);
  expect(titles(broughtTo(k, series("2024-02-20")))).toEqual(["Board"]);
  k = setEvery(k, series("2024-02-20"), "Board", false);
  expect(titles(broughtTo(k, series("2024-02-13")))).toEqual(["Numbers"]);
  expect(titles(broughtTo(k, series("2024-02-20")))).toEqual(["Board"]);
});

it("keeps a thing once for a time, whatever it is called, and coming every time replaces it on single dates", () => {
  const to = series("2024-02-06");
  let k = put(NOTHING_KEPT, to, "Plan", note("n1"));
  expect(addThing(k, to, { title: "Renamed", what: note("n1") }, NOW, "x")).toEqual({ ok: false, why: "here" });
  k = put(k, series("2024-02-13"), "Plan again", note("n1"));
  k = setEvery(k, to, "Plan", true);
  expect(titles(k.items)).toEqual(["Plan"]);
  expect(sameKey({ kind: "view", app: "a.b", view: "main", params: { a: 1, b: 2 } })).toBe(sameKey({ kind: "view", app: "a.b", view: "main", params: { b: 2, a: 1 } }));
});

it("keeps the order things were added in, also when a clock goes back or two are added in one moment", () => {
  let k: Kept = NOTHING_KEPT;
  for (const n of ["a", "b", "c"]) k = put(k, { event: "e" }, n, note(n));
  const r = addThing(k, { event: "e" }, { title: "d", what: note("d") }, NOW - 5000, "d");
  expect(r.ok && titles(broughtTo(r.kept, { event: "e" }))).toEqual(["a", "b", "c", "d"]);
});

it("says when a meeting is full, takes away and puts back once, and never drops what comes every time", () => {
  let k: Kept = NOTHING_KEPT;
  for (let i = 0; i < BRING_MAX; i++) k = put(k, { event: "e" }, `n${i}`, note(`n${i}`));
  expect(addThing(k, { event: "e" }, { title: "more", what: note("x") }, NOW, "x")).toEqual({ ok: false, why: "full" });
  const [first] = k.items as [Brought];
  const less = removeThing(k, first.id);
  expect(putBack(putBack(less, first), first).items).toHaveLength(BRING_MAX);

  const every: Brought = { id: "every", title: "Every", what: note("e"), at: 1 };
  const many: Brought[] = Array.from({ length: KEPT_MAX + 30 }, (_, i) => ({ id: `i${i}`, title: `i${i}`, what: note(`i${i}`), day: dayKey(NOW + i * 86_400_000), at: i }));
  const old: Brought = { id: "old", title: "Old", what: note("o"), day: "2023-01-02", at: 0 };
  const kept = tidy({ v: 1, items: [every, old, ...many] }, NOW).items;
  expect(kept).toHaveLength(KEPT_MAX);
  expect(kept[0]?.id).toBe("every");
  expect(kept.some((b) => b.id === "old" || b.id === "i0")).toBe(false);
  expect(kept[kept.length - 1]?.id).toBe(`i${KEPT_MAX + 29}`);
});

it("goes along with a date that became an event by itself, and with every later date", () => {
  let k = put(NOTHING_KEPT, series("2024-02-06"), "Early", note("1"));
  k = put(k, series("2024-02-13"), "Then", note("2"));
  k = put(k, series("2024-02-20"), "Later", note("3"));
  k = setEvery(put(k, series("2024-02-13"), "Always", note("4")), series("2024-02-13"), "Always", true);
  expect(titles(broughtTo(followed(k, "2024-02-13", false), { event: "new" }))).toEqual(["Then", "Always"]);
  const on = followed(k, "2024-02-13", true);
  expect(titles(broughtTo(on, { event: "new", day: "2024-02-13" }))).toEqual(["Always", "Then"]);
  expect(titles(broughtTo(on, { event: "new", day: "2024-02-20" }))).toEqual(["Always", "Later"]);
  expect(on.items.some((b) => b.title === "Early")).toBe(false);
});

it("offers what the last date had, only what is not here, and nothing for an event that does not repeat", () => {
  let k = put(NOTHING_KEPT, series("2024-01-30"), "Older", note("0"));
  k = put(k, series("2024-02-06"), "Plan", note("1"));
  k = put(k, series("2024-02-06"), "Numbers", note("2"));
  expect(lastBrought(k, series("2024-02-13"))).toMatchObject({ day: "2024-02-06", items: [{ title: "Plan" }, { title: "Numbers" }] });
  k = put(k, series("2024-02-13"), "Plan now", note("1"));
  expect(titles(lastBrought(k, series("2024-02-13"))?.items ?? [])).toEqual(["Numbers"]);
  k = put(k, series("2024-02-13"), "Numbers", note("2"), "again");
  expect(lastBrought(k, series("2024-02-13"))).toBeNull();
  expect(lastBrought(k, series("2024-01-30"))).toBeNull();
  expect(lastBrought(k, { event: "w" })).toBeNull();
});

it("reads what is stored as strictly as something that arrives", () => {
  expect(readKept(null)).toEqual(NOTHING_KEPT);
  expect(readKept({ v: 2, items: [] })).toEqual(NOTHING_KEPT);
  const good = { id: "a", title: "  A\u202e note\n", what: note("n1"), at: 1 };
  const bad = [
    null, { ...good }, { ...good, id: "" }, { ...good, id: "b", what: page("http://a.example/") }, { ...good, id: "c", what: page("https://me:pw@a.example/") }, { ...good, id: "d", what: page("https://192.168.0.1/") },
    { ...good, id: "e", what: page("javascript:alert(1)") }, { ...good, id: "f", what: file("../secret") }, { ...good, id: "g", what: file("/etc/passwd") }, { ...good, id: "h", what: file("C:\\x") }, { ...good, id: "h2", what: file("~/x") },
    { ...good, id: "i", what: { kind: "view", app: "core", view: "main", params: {} } }, { ...good, id: "j", what: { ...note("x"), params: "x" } }, { ...good, id: "k", what: { ...note("x"), params: { a: "x".repeat(5000) } } },
    { ...good, id: "l", day: "yesterday" }, { ...good, id: "m", at: Number.NaN },
  ];
  expect(readKept({ v: 1, items: [good, ...bad] }).items).toEqual([{ id: "a", title: "A note", what: note("n1"), at: 1 }]);
  expect(readThing({ kind: "file", path: "docs/a..b.md" })).toEqual(file("docs/a..b.md"));
  expect(titleOf("😀".repeat(300), "x")).toMatch(/^(?:😀)+…$/u);
  expect(bringTo("a", true, true, "2024-02-06")).toEqual({ event: "me:a", day: "2024-02-06" });
  expect(bringKey("team:a/b", "me:x")).toBe("schedule.bring.v1/team%3Aa%2Fb/me%3Ax");
});

it("plans one group of tabs and the rest side by side, and says what did not fit", () => {
  const list = [page("https://a.example/"), note("1"), file("a.md"), page("https://b.example/"), note("2")].map((what, i): Brought => ({ id: String(i), title: String(i), what, at: i }));
  const plan = openPlan(list);
  expect(plan).toEqual({ pages: ["https://a.example/", "https://b.example/"], others: [note("1"), file("a.md")], left: 1 });
  expect(openedSaid(plan)).toBe("Mini shows 3 side by side. One more is in the event.");
  expect(openedSaid(openPlan(list.slice(0, 3)))).toBeNull();
  expect(openPlan(list.filter((b) => b.what.kind !== "page")).left).toBe(0);
  expect([fileWay("a/Makefile"), fileWay("x.csv"), fileWay("x.PNG")]).toEqual([{ intent: "open.file", mime: "text/plain" }, { intent: "open.file" }, { intent: "show.file" }]);
  expect([thingWhere(file("a.md")), thingWhere(file("docs/x/a.md")), thingWhere(page("https://www.a.example/x")), thingWhere(note("1"))]).toEqual(["Workspace folder", "docs/x", "a.example", "In Notes"]);
});

// ------------------------------------------------------------------ looking

const answers: Record<string, unknown> = {
  "notes.search.v1": { notes: [{ id: "n1", text: "# Launch plan\nmore" }, { id: "", text: "x" }] },
  "notes.list.v1": { notes: [1, 2, 3, 4].map((n) => ({ id: `n${n}`, title: `Note ${n}` })) },
  "browser.tabs.list.v1": { tabs: [{ url: "https://a.example/launch", title: "Launch page", lastActive: 1 }, { url: "https://b.example/", title: "Other", lastActive: 9 }, { url: "https://c.example/launch", title: "Secret launch", private: true }, { url: "http://localhost:3000/", title: "launch local" }, { url: "https://d.example/launch", title: "Agent launch", agent: true }] },
  "browser.bookmarks.list.v1": { bookmarks: [{ url: "https://a.example/launch", title: "Same page" }, { url: "https://e.example/", title: "Our launch" }] },
  "reader.library.list.v1": { documents: [{ path: "papers/launch.pdf", title: "Launch paper" }] },
  "files.search.v1": { results: [{ path: "docs/launch.md", kind: "file" }, { path: "launch", kind: "dir" }, { path: "papers/launch.pdf", kind: "file" }, { path: ".ssh/launch", kind: "file", blocked: true }] },
  "editor.files.recent.v1": { files: [{ path: "src/a.ts" }] },
  "builder.apps.list.v1": { apps: [{ draftId: "d1", name: "Launch board" }], more: 0 },
};
const all = Object.keys(answers);
const clientOf = (over: Record<string, () => Promise<unknown>> = {}) => {
  const invoke = vi.fn(async (id: string, _input: unknown) => (over[id] ? over[id]() : answers[id]));
  return { invoke, actions: async () => ({ actions: all.map((id) => ({ id })) }) } satisfies FindClient;
};

it("finds in every app at once, each thing once, and leaves out private tabs, blocked files and pages that will not open", async () => {
  const client = clientOf(), can = await canAsk(client);
  const got = await find(client, can, "launch", () => {});
  expect(got.map((f) => f.title)).toEqual(["Launch plan", "Launch page", "Launch paper", "launch.md", "Launch board", "Our launch"]);
  expect(got.find((f) => f.title === "Launch board")?.what).toEqual({ kind: "view", app: "dev.mini.builder", view: "main", params: { project: "d1" } });
  expect(client.invoke.mock.calls.map(([id]) => id)).not.toContain("notes.list.v1");
});

it("starts with a few recent things of each, and asks for no bookmarks before anything is typed", async () => {
  const client = clientOf();
  const got = await find(client, await canAsk(client), "  ", () => {});
  expect(got.map((f) => f.title)).toEqual(["Note 1", "Note 2", "Note 3", "Other", "Launch page", "Launch paper", "a.ts", "Launch board"]);
  expect(client.invoke.mock.calls.map(([id]) => id)).not.toContain("browser.bookmarks.list.v1");
});

it("shows what answered while an app is slow, and goes on without one that refuses, is missing or says something odd", async () => {
  vi.useFakeTimers();
  try {
    const client = clientOf({ "notes.search.v1": () => new Promise(() => {}), "files.search.v1": async () => { throw new Error("no"); }, "builder.apps.list.v1": async () => "what" });
    const parts: string[][] = [];
    const done = find(client, new Set(all.filter((id) => id !== "reader.library.list.v1")), "launch", (f) => parts.push(f.map((x) => x.title)));
    await vi.advanceTimersByTimeAsync(10);
    expect(parts[parts.length - 1]).toEqual(["Launch page", "Our launch"]);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await done).map((f) => f.title)).toEqual(["Launch page", "Our launch"]);
    expect(client.invoke.mock.calls.map(([id]) => id)).not.toContain("reader.library.list.v1");
    expect([...await canAsk({ invoke: client.invoke, actions: async () => { throw new Error("no"); } })]).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it("takes an address as a page, and says why one cannot be", () => {
  expect(typedPage(" https://www.a.example/doc/?x=1#part ").found).toEqual({ title: "a.example/doc", what: page("https://www.a.example/doc/?x=1#part") });
  expect(typedPage("a.example/doc").found?.what).toEqual(page("https://a.example/doc"));
  expect(typedPage("www.a.example").found?.what).toEqual(page("https://www.a.example/"));
  for (const words of ["", "launch plan", "readme.md", "notes", "10:30"]) expect(typedPage(words)).toEqual({});
  for (const bad of ["http://a.example/", "https://localhost/x", "https://u:p@a.example/"]) expect(typedPage(bad).problem).toMatch(/https:\/\//);
  expect(typedPage("javascript:alert(1)")).toEqual({});
  const many: Found[] = Array.from({ length: 9 }, (_, i) => ({ title: `t${i}`, what: note(`t${i}`) }));
  expect(arrange([many], "")).toHaveLength(3);
  expect(arrange([many], "t")).toHaveLength(6);
});

// ------------------------------------------------------------------ opening

const hostOf = (apps: unknown = ["dev.mini.notes", "dev.mini.reader", "dev.mini.browser"].map((id) => ({ id, enabled: true }))) => ({
  request: vi.fn(async () => apps), openView: vi.fn(), send: vi.fn(async () => ({ ok: true })),
  openPages: vi.fn(async (urls: string[], _name: string, _current: () => boolean) => ({ opened: urls.length, failed: 0, grouped: urls.length, stale: false })),
}) satisfies BringHost;
const list = (...what: Thing[]): Brought[] => what.map((w, i) => ({ id: String(i), title: `T${i}`, what: w, at: i }));

it("opens everything: pages in one group, the first of the rest in place, the next beside it and a second note as its own view", async () => {
  const host = hostOf();
  expect(await openAll(list(note("1"), note("2"), file("papers/a.pdf")), "Review", host, () => true)).toEqual({ problem: null, said: null });
  expect(host.openPages).not.toHaveBeenCalled();
  expect(host.openView.mock.calls.map(([o]) => o)).toEqual([
    { app: "dev.mini.notes", view: "main", params: { noteId: "1" } },
    { app: "dev.mini.notes", view: "main", params: { noteId: "2" }, slot: "pane", arrive: "glow", newInstance: true },
    { app: "dev.mini.reader", view: "main", params: { path: "papers/a.pdf" }, slot: "pane", arrive: "glow" },
  ]);
  const second = hostOf();
  const urls = Array.from({ length: 10 }, (_, i) => `https://a.example/${i}`);
  await openAll(list(...urls.map(page), note("1"), file("a.md")), "Review", second, () => true);
  expect(second.openPages.mock.calls.map(([u, name]) => [u.length, name])).toEqual([[8, "Review"], [2, "Review"]]);
  expect(second.openView.mock.calls.map(([o]) => o)).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "1" }, slot: "pane", arrive: "glow" }]);
  expect(second.send).toHaveBeenCalledWith({ intent: "open.file", data: { path: `${WORKSPACE}/a.md`, mime: "text/plain" } });
});

it("says in words what did not open, and opens the rest", async () => {
  const host = hostOf([{ id: "dev.mini.canvas", enabled: false }]);
  host.openPages.mockResolvedValue({ opened: 0, failed: 2, grouped: 0, stale: false });
  const board: Thing = { kind: "view", app: "dev.mini.canvas", view: "main", params: {} };
  const r = await openAll(list(page("https://a.example/"), page("https://b.example/"), note("1"), board), "Review", host, () => true);
  expect(r.problem).toBe("2 pages could not be opened. Notes is not installed here. Install it from the Library, then try again. Canvas is turned off. Turn it on in the Library, then try again.");
  expect(host.openView).not.toHaveBeenCalled();
  // A list of apps that cannot be read stops nothing.
  const blind = hostOf({ error: "no" });
  expect(await openThing(list(note("1"))[0] as Brought, "Review", blind, () => true)).toBeNull();
  expect(blind.openView).toHaveBeenCalledTimes(1);
  blind.openView.mockImplementation(() => { throw new Error("no"); });
  expect(await openThing(list(note("1"))[0] as Brought, "Review", blind, () => true)).toBe("“T0” could not be opened. Try again.");
});

it("opens nothing once the person has moved on before the apps were read", async () => {
  const host = hostOf();
  await openAll(list(note("1")), "Review", host, () => false);
  await openThing(list(note("1"))[0] as Brought, "Review", host, () => false);
  expect(host.openView).not.toHaveBeenCalled();
});
