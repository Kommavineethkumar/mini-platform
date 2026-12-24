import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { followKept, keepRows, KEPT_MAX, keptGone, keptRows, keptTarget, LINE_MAX, moveKept, parseKept, putBack, serializeKept, setLine, takeOff, type KeptFile, type KeptFiles } from "./homeKept";
import type { SbEntry } from "./sidebarModel";

const B = "dev.mini.browser", N = "dev.mini.notes";
const ME = { workspace: "local:me" }, ACME = { account: "acc", org: "org", workspace: "acc/ws" };
const tree = { active: ME, local: [{ id: "local:me", name: "Personal" }], accounts: [{ id: "acc", status: "online", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Acme", role: "member", projects: [{ id: "p1", name: "Site" }] }] }] }] } as unknown as ContextsTree;
const tab = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: `https://${id}.test/`, ...x });
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, ...x });
const none: KeptFiles = new Map<string, KeptFile>([["local:me", { items: [], locked: false }], ["acc/ws", { account: "acc", items: [], locked: false }]]);
const keep = (files: KeptFiles, at: typeof ME, ...rows: SbEntry[]) => keepRows(files, at, rows, 1).files;
const titles = (files: KeptFiles, active: typeof ME = ME, entries: SbEntry[] = []) => keptRows(files, tree, active, entries).map((r) => r.item.title);
const row = (files: KeptFiles, title: string, entries: SbEntry[] = []) => { const r = keptRows(files, tree, ME, entries).find((x) => x.item.title === title); if (!r) throw new Error(`no ${title}`); return r; };

describe("what may be kept", () => {
  it("is what a project may hold: no private tab, no run, no sign-in details, nothing twice", () => {
    const r = keepRows(none, ME, [tab("a", { url: "https://ana:pw@a.test/x?access_token=1&q=2" }), tab("p", { private: true }), tab("h", { redacted: true }), { appId: "x", id: "r", kind: "run", title: "Run" }, note("n"), note("n")], 1);
    expect(r.files.get("local:me")?.items.map((i) => [i.title, i.url])).toEqual([["Page a", "https://a.test/x?q=2"], ["Note n", undefined]]);
    expect(r.added).toHaveLength(2);
    expect(keepRows(r.files, ME, [note("n"), tab("other", { url: "https://a.test/x?q=2" })], 1).files).toBe(r.files);
  });
  it("stops at the most a workspace holds, and writes nothing over a newer file", () => {
    const r = keepRows(none, ME, Array.from({ length: KEPT_MAX + 2 }, (_, i) => note(`${i}`)), 1);
    expect([r.added.length, r.full]).toEqual([KEPT_MAX, 2]);
    const newer: KeptFiles = new Map([["local:me", { items: [], locked: true }]]);
    expect(keepRows(newer, ME, [note("n")], 1).files).toBe(newer);
  });
});

describe("the order", () => {
  const files = keep(keep(none, ME, note("a"), note("b")), ACME, note("c"));
  it("is one across workspaces, the last kept on top, and each workspace has only its own", () => {
    expect(titles(files)).toEqual(["Note c", "Note a", "Note b"]);
    expect(files.get("local:me")?.items).toHaveLength(2);
    expect(keptRows(files, tree, ME, []).map((r) => [r.place.name, r.place.here])).toEqual([["Acme", false], ["Personal", true], ["Personal", true]]);
  });
  it("moves one step, past a thing of another workspace too, and not past the ends", () => {
    const rows = keptRows(files, tree, ME, []), last = row(files, "Note b"), first = row(files, "Note c");
    expect(titles(moveKept(files, rows, last.key, -1))).toEqual(["Note c", "Note b", "Note a"]);
    expect(titles(moveKept(files, rows, first.key, 1))).toEqual(["Note a", "Note c", "Note b"]);
    expect(moveKept(files, rows, first.key, -1)).toBe(files);
    expect(moveKept(files, rows, last.key, 1)).toBe(files);
  });
  it("moves things that two windows gave one number", () => {
    const same: KeptFiles = new Map([...files].map(([ws, f]) => [ws, { ...f, items: f.items.map((i) => ({ ...i, order: 0 })) }]));
    const rows = keptRows(same, tree, ME, []), key = rows[2]?.key ?? "";
    expect(keptRows(moveKept(same, rows, key, -1), tree, ME, [])[1]?.key).toBe(key);
  });
});

it("a line of one's own is one cut line, empty takes it away, and taking off and back changes nothing else", () => {
  const files = keep(none, ME, note("a"), note("b"));
  const lined = setLine(files, row(files, "Note a"), `  For\n Friday ${"x".repeat(100)}`);
  expect(row(lined, "Note a").item.line).toMatch(/^For Friday x+$/);
  expect(row(lined, "Note a").item.line).toHaveLength(LINE_MAX);
  expect(row(setLine(lined, row(lined, "Note a"), " "), "Note a").item).not.toHaveProperty("line");
  const r = row(lined, "Note a"), off = takeOff(lined, r);
  expect(titles(off)).toEqual(["Note b"]);
  expect(keptRows(putBack(off, r), tree, ME, [])[0]).toEqual(r);
  expect(putBack(lined, r)).toBe(lined);
});

it("names follow what is open, only in the place in front, and what is private now is left out", () => {
  const files = keep(keep(none, ME, tab("a"), note("n")), ACME, note("n"));
  const next = followKept(files, ME, [tab("a2", { url: "https://a.test/", title: "New name" }), note("n", { title: "Plan" })]);
  expect(titles(next)).toEqual(["Note n", "New name", "Plan"]);
  expect(followKept(next, ME, [note("n", { title: "Plan" })])).toBe(next);
  expect(titles(files, ME, [note("n", { private: true })])).toEqual(["Note n", "Page a"]);
});

it("a thing of a team's project is kept in that place, by the project's name", () => {
  const at = { ...ACME, project: "p1" }, files = keep(none, at, note("n"));
  expect(keptRows(files, tree, ACME, [note("n")])[0]).toMatchObject({ live: null, place: { name: "Acme, Site", here: false, context: at } });
  expect(keptRows(files, tree, at, [note("n")])[0]).toMatchObject({ live: { id: "n" }, place: { here: true } });
});

it("knows which view shows a thing in another workspace", () => {
  const at = (appId: string, kind: SbEntry["kind"], x: object = {}) => keptTarget({ appId, id: "i", kind, title: "T", addedAt: 0, ...x });
  expect(at(N, "item")).toEqual({ appId: N, params: { noteId: "i" } });
  expect(at("dev.mini.agent", "chat")?.params).toEqual({ conversationId: "i" });
  expect(at("dev.mini.teamboard", "task")?.params).toMatchObject({ task: "i" });
  expect([at("dev.mini.files", "item")?.params, at("dev.mini.editor", "item")?.params]).toEqual([{ path: "i" }, { path: "i" }]);
  expect(at(B, "tab", { url: "https://a.test/" })).toEqual({ appId: B, params: { url: "https://a.test/" } });
  expect([at("dev.mini.terminal", "session"), at("dev.mini.agent", "item")]).toEqual([null, null]);
});

describe("what is saved", () => {
  it("comes back as it was, without what does not read", () => {
    const f: KeptFile = { ...must(keep(none, ACME, tab("a"), note("n")).get("acc/ws")) };
    expect(parseKept(serializeKept(f))).toEqual(f);
    const raw = JSON.parse(serializeKept(f)) as { items: object[] };
    expect(parseKept(JSON.stringify({ ...raw, items: [{ appId: 1 }, ...raw.items, ...raw.items] })).items).toEqual(f.items);
  });
  it("from a newer Mini or damaged is locked, and still says whose it is", () => {
    expect(parseKept(JSON.stringify({ v: 2, account: "acc", items: [] }))).toEqual({ account: "acc", items: [], locked: true });
    expect(parseKept("{")).toEqual({ items: [], locked: true });
    expect(parseKept(null)).toEqual({ items: [], locked: false });
  });
  it("goes with an account that left, and stays while that is not known", () => {
    const accounts = (status: string, orgs = tree.accounts[0]?.orgs) => [{ ...tree.accounts[0], status, orgs }] as ContextsTree["accounts"];
    expect(keptGone([], "acc/ws", "acc")).toBe(true);
    expect(keptGone(accounts("signed_out"), "acc/ws", "acc")).toBe(true);
    expect(keptGone(accounts("online", []), "acc/ws", "acc")).toBe(true);
    expect([keptGone(accounts("online"), "acc/ws", "acc"), keptGone(accounts("offline", []), "acc/ws", "acc"), keptGone([], "local:me", undefined)]).toEqual([false, false, false]);
  });
});

function must<T>(v: T | undefined): T { if (v === undefined) throw new Error("missing"); return v; }
