import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FILES_KEEP } from "../src/fill/open";
import { WANTED } from "../src/passon/apps";
import { ASKED } from "../src/sitting/time";
import { FILES_PICTURE } from "../src/cutout/sends";
import { ACTIONS as PAPER } from "../src/paper/places";
import { WANTED as LEARN } from "../src/learn/steps";
import { NOTES_ABOUT } from "../src/echoes/model";
import { SAVES } from "../src/tablemath/desk";
import { READING_NOTE_ACTIONS } from "@mini/sdk/readingNote";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { checkWidgetData } from "@mini/sdk";
import worker, { docKey, SWAP_ATTEMPTS } from "../src/worker";
import { createTestHost } from "@mini/sdk/testing";
import { KEPT_KEY, MAX_KEPT, MAX_RECENT, RECENT_KEY } from "../src/core";
import { makeHandlers } from "../src/handlers";

/** What an old host answers for an operation it has never heard of (crates/mini-caps/src/util.rs `unknown_op`). */
const noOp = (op: string) => Object.assign(new Error(`storage.kv has no operation \`${op}\``), { code: "invalid_input" });
/** Equality as the host has it: parsed JSON, where the order of an object's keys says nothing. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const WRITES = ["set", "delete", "compareExchangeMany"];
type BatchRead = { keys: string[] };
type Check = { present: false } | { present: true; value: unknown };
type BatchSwap = {
  expectedWorkspace?: string;
  checks: Record<string, Check>;
  entries?: Record<string, unknown>;
  deleteKeys?: string[];
};
type RecordedCall = { op: string; args: unknown };
type Answers = { swap?: (args: BatchSwap) => unknown; read?: (args: BatchRead) => unknown };

/**
 * The SDK test host's store behind a host of one of two ages. Both have `getMany` as the host has it (a missing key is left out, a stored
 * null is kept). `atomic` also has `compareExchangeMany`: every check, then every write, with nothing in between. `old` refuses
 * that name the way today's host does. `actor()` is one more caller on the same store whose writes can be held in transit, which
 * is how two windows overlap: `holdWrites()`, start the action, await `parked`, do anything else, `release()`.
 */
function host(kind: "atomic" | "old", answers: Answers = {}) {
  const { ctx: bare, kv: store } = createTestHost({ manifest });
  const calls: RecordedCall[] = [];
  const actor = () => {
    let gate: Promise<void> | undefined;
    let holding: string[] = [];
    let open = () => {}, arrived = () => {};
    const parked = new Promise<void>((r) => { arrived = r; });
    const ctx: WorkerCtx = {
      ...bare,
      async cap<T>(capability: string, op: string, args?: unknown): Promise<T> {
        if (gate && holding.includes(op)) { arrived(); await gate; }
        calls.push({ op, args });
        if (capability === "storage.kv" && op === "getMany") {
          const request = args as BatchRead;
          if (answers.read) return answers.read(request) as T;
          return { values: Object.fromEntries(request.keys.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])) } as T;
        }
        if (capability === "storage.kv" && op === "compareExchangeMany") {
          if (kind === "old") throw noOp(op);
          const request = args as BatchSwap;
          if (answers.swap) return answers.swap(request) as T;
          if (request.expectedWorkspace !== undefined && request.expectedWorkspace !== bare.context.workspace) throw Object.assign(new Error("storage.kv workspace changed; retry in the original workspace"), { code: "invalid_input" });
          for (const [k, c] of Object.entries(request.checks)) if (store.has(k) !== c.present || (c.present && canon(store.get(k)) !== canon(c.value))) return { swapped: false } as T;
          for (const [k, v] of Object.entries(request.entries ?? {})) store.set(k, structuredClone(v));
          for (const k of request.deleteKeys ?? []) store.delete(k);
          return { swapped: true } as T;
        }
        return bare.cap<T>(capability, op, args);
      },
    };
    return { ctx, parked, holdWrites: (which: string[] = WRITES) => { holding = which; gate = new Promise<void>((r) => { open = r; }); }, release: () => { gate = undefined; open(); } };
  };
  return { ctx: actor().ctx, store, calls, actor };
}
const ops = (h: { calls: { op: string }[] }) => h.calls.map((c) => c.op);
const swaps = (h: { calls: RecordedCall[] }) => h.calls.filter((c) => c.op === "compareExchangeMany").map((c) => c.args as BatchSwap);

describe("manifest and code agree", () => {
  it("the worker implements every worker action and nothing undeclared", () => {
    const declared = manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort();
    expect(Object.keys(worker).sort()).toEqual(declared);
  });
  it("the view handles every ui action", () => {
    const declared = manifest.actions.filter((a) => a.handler === "ui").map((a) => a.id).sort();
    const handlers = makeHandlers({} as never, {} as never);
    expect(Object.keys(handlers).sort()).toEqual(declared);
  });
  it("is read-only on files and asks for nothing else but the optional Portal reach for reviews, its own sidebar rows, named actions of other apps and saving one PDF from the web", () => {
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["host.fs", "storage.kv", "actions.invoke", "portal.api", "shell.views", "shell.sidebar", "web.pdf"]);
    expect(manifest.capabilities[3]!.reason).toMatch(/reading PDFs works without it/);
    expect(manifest.capabilities[0]).toMatchObject({ roots: ["${workspace}"], mode: "r" });
    // Save PDF to Notes and Where you used this PDF open Notes, which needs the person's say-so like any other view.
    expect(manifest.capabilities[4]?.reason).toMatch(/Open Notes when you choose/);
    // Pinned PDFs (Pins as places) are the person's own rows, private like the Editor's pinned files.
    expect(manifest.capabilities[5]).toMatchObject({ id: "shell.sidebar", privacy: "private" });
    // Each action of another app by its exact id: what the Labs tools and the note beside a PDF use and name in their code, and no more.
    const { actions = [] } = manifest.capabilities[2] as { actions?: string[] };
    expect([...actions].sort()).toEqual([...new Set<string>([FILES_KEEP, FILES_PICTURE, ...WANTED, ...ASKED, ...PAPER, ...LEARN, NOTES_ABOUT, ...SAVES, ...READING_NOTE_ACTIONS])].sort());
    // None of them deletes: an app of Mini's that has such an action marks it destructive.
    const apps = new URL("../../", import.meta.url), manifests = readdirSync(apps).map((app) => new URL(`${app}/manifest.json`, apps)).filter((file) => existsSync(file));
    const does = new Map(manifests.flatMap((file) => (JSON.parse(readFileSync(file, "utf8")) as { actions?: { id: string; sideEffect?: string }[] }).actions ?? []).map((a) => [a.id, a.sideEffect]));
    for (const id of actions) expect([id, does.get(id)]).toEqual([id, expect.stringMatching(/^(none|local|external)$/)]);
    // What Files may be asked to do is to make something new: a filled copy, a table's cells, their folder, a picture cut out. Nothing that writes over, moves or deletes.
    expect(actions.filter((id) => id.startsWith("files.")).sort()).toEqual(["files.create.v1", "files.folder.create.v1", "files.pdf.keep.v1", "files.picture.keep.v1"]);
    // The reason is one paragraph that names every switch, and says where the PDF's own path goes.
    const reason = manifest.capabilities[2]?.reason ?? "";
    expect(reason).not.toMatch(/\n/);
    for (const key of ["labsFillSign", "labsPassOn", "labsReadTo", "labsPaperTag", "labsLearnWords", "labsEchoes", "labsTableMath"]) expect(reason).toContain(`${manifest.settings.find((s) => s.key === key)?.title.replace("Labs: ", "")}:`);
    expect(reason).toMatch(/Notes gets the PDF's path/);
    // The host saves the PDF (web.pdf): the Reader gets neither the network nor a way of its own to write files.
    expect(manifest.capabilities[6]?.reason).toMatch(/when you choose/);
  });
  it("only writes through actions that say so, and never destroys", () => {
    const se = Object.fromEntries(manifest.actions.map((a) => [a.id, a.sideEffect]));
    expect(se["reader.progress.save.v1"]).toBe("local");
    expect(se["reader.prefs.save.v1"]).toBe("local");
    expect(se["reader.forget.v1"]).toBe("local");
    for (const id of ["reader.text.v1", "reader.search.v1", "reader.cite.v1", "reader.outline.v1", "reader.info.v1", "reader.selection.v1", "reader.library.list.v1"]) expect(se[id]).toBe("none");
    expect(Object.values(se)).not.toContain("destructive");
    expect(Object.values(se)).not.toContain("external");
  });
  it("declares open.file (the standard hand-off), open.pdf (its alias) and open.review (a review link) for the same view, and a widget that opens its own view", () => {
    expect(manifest.intents).toEqual([
      { intent: "open.file", title: "Open in Reader", view: "main", types: ["application/pdf"], extensions: ["pdf"] },
      { intent: "open.pdf", title: "Open in Reader", view: "main" },
      { intent: "open.review", title: "Open review in Reader", view: "main" },
    ]);
    expect(manifest.widgets[0]!.action).toBe("reader.widget.continue.v1");
  });
  it("keeps what you read private: a private widget whose preview marks the file name", () => {
    expect((manifest.widgets[0] as { privacy?: string }).privacy).toBe("private");
    expect(manifest.widgets[0]!.preview.items[0]).toMatchObject({ private: true });
  });
});

describe.each(["atomic", "old"] as const)("library and progress (%s host)", (kind) => {
  const fakeCtx = () => host(kind);
  it("remembers position, newest first, and builds a resume widget", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "a/one.pdf", title: "One", page: 3, pages: 11 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "b/two.pdf", page: 1, pages: 2 }, ctx);
    const list = await worker["reader.library.list.v1"](undefined, ctx);
    expect(list.documents.map((d) => [d.path, d.title, d.page, d.progress])).toEqual([["b/two.pdf", "two.pdf", 1, 0], ["a/one.pdf", "One", 3, 0.2]]);
    const widget = await worker["reader.widget.continue.v1"](undefined, ctx);
    expect(widget.items![0]).toMatchObject({ title: "two.pdf", open: { app: "dev.mini.reader", view: "main", params: { path: "b/two.pdf", page: 1 } } });
  });
  it("re-saving moves a PDF to the top without duplicating it and keeps its title", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "a.pdf", title: "Named", page: 2, pages: 5 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "b.pdf", page: 1, pages: 5 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 4, pages: 5 }, ctx);
    const docs = (await worker["reader.library.list.v1"](undefined, ctx)).documents;
    expect(docs.map((d) => d.path)).toEqual(["a.pdf", "b.pdf"]);
    expect(docs[0]).toMatchObject({ title: "Named", page: 4, progress: 0.75 });
  });
  it("stores a rotation with the position, cleans an invalid one, and keeps it when a save does not carry one", async () => {
    const { ctx, store } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "r.pdf", page: 1, pages: 5, rotation: 270 }, ctx);
    expect((store.get(docKey("r.pdf")) as { rotation?: number }).rotation).toBe(270);
    await worker["reader.progress.save.v1"]({ path: "r.pdf", page: 2, pages: 5 }, ctx);
    expect((store.get(docKey("r.pdf")) as { rotation?: number }).rotation).toBe(270);
    await worker["reader.progress.save.v1"]({ path: "r.pdf", page: 2, pages: 5, rotation: 45 as never }, ctx);
    expect((store.get(docKey("r.pdf")) as { rotation?: number }).rotation).toBe(0);
  });
  it("clamps the page into 1..pages and bounds the library", async () => {
    const { ctx, store } = fakeCtx();
    expect((await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 99, pages: 5 }, ctx)).saved.page).toBe(5);
    expect((await worker["reader.progress.save.v1"]({ path: "a.pdf", page: -3, pages: 5 }, ctx)).saved.page).toBe(1);
    for (let i = 0; i < MAX_RECENT + 5; i++) await worker["reader.progress.save.v1"]({ path: `f${i}.pdf`, page: 1, pages: 1 }, ctx);
    expect((await worker["reader.library.list.v1"]({ limit: 100 }, ctx)).documents).toHaveLength(MAX_RECENT);
    expect([...store.keys()].filter((k) => k.startsWith("reader:doc:"))).toHaveLength(MAX_RECENT);
  });
  it("puts a forgotten PDF back where it was in the list, unless it was opened again since", async () => {
    const { ctx } = host("atomic");
    for (const path of ["c.pdf", "b.pdf", "a.pdf"]) await worker["reader.progress.save.v1"]({ path, title: path.toUpperCase(), page: 4, pages: 9, rotation: 90 }, ctx);
    const list = async () => (await worker["reader.library.list.v1"](undefined, ctx)).documents;
    const before = await list(), b = before[1];
    if (!b) throw new Error("expected three PDFs");
    const back = { path: b.path, title: b.title, page: b.page, pages: b.pages, rotation: b.rotation, back: { index: 1, updatedAt: b.updatedAt } };
    await worker["reader.forget.v1"]({ path: "b.pdf" }, ctx);
    expect((await list()).map((d) => d.path)).toEqual(["a.pdf", "c.pdf"]);
    await worker["reader.progress.save.v1"](back, ctx);
    expect(await list()).toEqual(before);
    await worker["reader.forget.v1"]({ path: "b.pdf" }, ctx);
    await worker["reader.progress.save.v1"]({ path: "b.pdf", page: 7, pages: 9 }, ctx);
    await worker["reader.progress.save.v1"](back, ctx);
    expect((await list()).map((d) => [d.path, d.page])).toEqual([["b.pdf", 7], ["a.pdf", 4], ["c.pdf", 4]]);
  });

  it("forgetting removes the record and only the record", async () => {
    const { ctx, store } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 1, pages: 1 }, ctx);
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, ctx)).toEqual({ forgotten: true });
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, ctx)).toEqual({ forgotten: false });
    expect(store.has(docKey("a.pdf"))).toBe(false);
  });
  it("refuses paths outside the workspace, non-PDFs and secret locations", async () => {
    const { ctx } = fakeCtx();
    for (const path of ["../x.pdf", "/abs/x.pdf", "x.txt", ".env.pdf", "", ".aws/c.pdf"]) await expect(worker["reader.progress.save.v1"]({ path, page: 1, pages: 1 }, ctx)).rejects.toThrow();
  });
  it("an empty library renders an empty widget", async () => {
    const { ctx } = fakeCtx();
    const w = await worker["reader.widget.continue.v1"](undefined, ctx);
    expect(w.kind).toBe("empty");
    expect(w.glance?.text).toBe("Reader");
  });
  it("the continue widget shows only 'Reading · 42%' once redacted: titles are marked private, glance and subtitle carry progress only", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "secret/Divorce Papers.pdf", title: "Divorce Papers", page: 6, pages: 15 }, ctx); // 5/14 = 36%
    await worker["reader.progress.save.v1"]({ path: "books/novel.pdf", title: "Novel", page: 43, pages: 100 }, ctx); // 42/99 = 42%
    const w = await worker["reader.widget.continue.v1"](undefined, ctx);
    expect(w.glance).toEqual({ text: "Reading · 42%", icon: "reader" });
    expect([w.value, w.subtitle]).toEqual([57, "pages left"]);
    expect(w.glance!.text.length).toBeLessThanOrEqual(24);
    expect(w.items!.every((i) => (i as { private?: boolean }).private === true)).toBe(true);
    // Nothing a redacted audience can see (widget-level fields) names a file.
    expect(JSON.stringify({ title: w.title, subtitle: w.subtitle, glance: w.glance })).not.toMatch(/Divorce|Novel|\.pdf/);
  });
  it("puts what is still to be read first, and a finished PDF can be taken off the list and put back", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "book.pdf", title: "Book", page: 12, pages: 80 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "letter.pdf", title: "Letter", page: 3, pages: 3, rotation: 90 }, ctx);
    const w = await worker["reader.widget.continue.v1"](undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect([w.value, w.subtitle, w.glance.text]).toEqual([68, "pages left", "Reading · 14%"]);
    expect(w.items?.map((i) => [i.title, i.subtitle, i.action?.id])).toEqual([["Book", "Page 12 of 80 · 14%", undefined], ["Letter", "Finished · 3 pages", "reader.forget.v1"]]);
    const off = w.items?.[1]?.action;
    if (!off) throw new Error("no button");
    expect(off.done).not.toMatch(/Letter/);
    await worker["reader.forget.v1"](off.input, ctx);
    expect((await worker["reader.library.list.v1"](undefined, ctx)).documents.map((d) => d.path)).toEqual(["book.pdf"]);
    await worker["reader.progress.save.v1"](off.undo.input as never, ctx);
    expect((await worker["reader.library.list.v1"](undefined, ctx)).documents[0]).toMatchObject({ path: "letter.pdf", title: "Letter", page: 3, pages: 3, rotation: 90 });
    await worker["reader.forget.v1"]({ path: "book.pdf" }, ctx);
    expect(await worker["reader.widget.continue.v1"](undefined, ctx)).toMatchObject({ value: 1, subtitle: "finished", glance: { text: "All read" } });
  });
  it("a damaged or doubled list is put right by the next save instead of stopping it", async () => {
    const { ctx, store } = fakeCtx();
    await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 1, pages: 2 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "b.pdf", page: 1, pages: 2 }, ctx);
    store.set(RECENT_KEY, ["b.pdf", 7, "a.pdf", null, "b.pdf"]);
    await worker["reader.progress.save.v1"]({ path: "c.pdf", page: 1, pages: 2 }, ctx);
    expect(store.get(RECENT_KEY)).toEqual(["c.pdf", "b.pdf", "a.pdf"]);
    store.set(RECENT_KEY, "not a list");
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, ctx)).toEqual({ forgotten: false });
    await worker["reader.progress.save.v1"]({ path: "d.pdf", page: 1, pages: 2 }, ctx);
    expect(store.get(RECENT_KEY)).toEqual(["d.pdf"]);
  });
});

type Step = (ctx: WorkerCtx) => Promise<unknown>;
const save = (path: string, page: number, more: { title?: string; rotation?: 0 | 90 | 180 | 270 } = {}): Step => async (ctx) => worker["reader.progress.save.v1"]({ path, page, pages: 100, ...more }, ctx);
const forget = (path: string): Step => async (ctx) => worker["reader.forget.v1"]({ path }, ctx);

/** The library as stored and what the two actions answered, without the clock. */
type Outcome = { recent: string[]; docs: Record<string, unknown>; held: unknown; free: unknown };
const outcome = (store: Map<string, unknown>, held: unknown, free: unknown): Outcome =>
  JSON.parse(JSON.stringify({ recent: store.get(RECENT_KEY), docs: Object.fromEntries([...store].filter(([k]) => k.startsWith("reader:doc:")).sort(([a], [b]) => (a < b ? -1 : 1))), held, free }, (k, v) => (k === "updatedAt" ? 0 : v)));
async function seeded(seed: Step[]) {
  const h = host("atomic");
  for (const step of seed) await step(h.ctx);
  return h;
}
/** `held` reads, then everything it writes (or only the operations named) waits in transit while `free` runs from start to finish. */
async function overlapped(seed: Step[], held: Step, free: Step, holding?: string[]): Promise<Outcome> {
  const h = await seeded(seed);
  const a = h.actor(), b = h.actor();
  a.holdWrites(holding);
  const pending = held(a.ctx);
  await Promise.race([a.parked, pending]);
  const answered = await free(b.ctx);
  a.release();
  return outcome(h.store, await pending, answered);
}
/** The same two actions one after the other: the only two things an overlap may amount to. */
async function inTurn(seed: Step[], held: Step, free: Step, heldFirst: boolean): Promise<Outcome> {
  const h = await seeded(seed);
  const first = await (heldFirst ? held : free)(h.ctx);
  const second = await (heldFirst ? free : held)(h.ctx);
  return heldFirst ? outcome(h.store, first, second) : outcome(h.store, second, first);
}

// p1 is the newest and the last is the oldest, the next to be evicted. Its title tells a record that was kept from one written anew.
const OLDEST = `p${MAX_RECENT}.pdf`;
const FULL: Step[] = Array.from({ length: MAX_RECENT }, (_, i) => save(`p${MAX_RECENT - i}.pdf`, MAX_RECENT - i, i === 0 ? { title: "Oldest" } : {}));
const RACES: [string, Step[], Step, Step][] = [
  ["two saves of different PDFs", [save("x.pdf", 3)], save("a.pdf", 40), save("b.pdf", 7)],
  ["a page turn and a rotation of the same PDF", [save("a.pdf", 1, { title: "Named" })], save("a.pdf", 4), save("a.pdf", 2, { rotation: 90 })],
  ["a save that evicts the oldest PDF and a save of that PDF", FULL, save("new.pdf", 1), save(OLDEST, 77)],
  ["a save and a forget of the same PDF", [save("x.pdf", 3), save("a.pdf", 40, { title: "Named" })], save("a.pdf", 41), forget("a.pdf")],
  ["a forget and a save of another PDF", [save("x.pdf", 3), save("a.pdf", 40)], forget("a.pdf"), save("b.pdf", 7)],
];

describe.each(RACES)("overlapping: %s", (_name, seed, one, other) => {
  it.each([["the first", one, other], ["the second", other, one]] as const)("with %s held between its read and its write, ends as one of the two orders would", async (_which, held, free) => {
    const got = await overlapped(seed, held, free);
    // Every listed PDF has its record and no record is left without its entry.
    expect(Object.keys(got.docs).sort()).toEqual(got.recent.map(docKey).sort());
    expect([await inTurn(seed, held, free, true), await inTurn(seed, held, free, false)]).toContainEqual(got);
  });
});

describe("a PDF on a project's shelf keeps its page (shelf/keep.ts)", () => {
  const records = (h: { store: Map<string, unknown> }) => new Set([...h.store.keys()].filter((k) => k.startsWith("reader:doc:")));
  it("when newer PDFs push it out of the recents, whose lists stay as long as they were", async () => {
    const h = await seeded([save("kept.pdf", 12), save("loose.pdf", 5), ...FULL.slice(2)]);
    h.store.set(KEPT_KEY, ["never-opened.pdf", "kept.pdf"]);
    await worker["reader.progress.save.v1"]({ path: "new.pdf", page: 1, pages: 2 }, h.ctx);
    await worker["reader.progress.save.v1"]({ path: "newer.pdf", page: 1, pages: 2 }, h.ctx);
    expect(h.store.get(docKey("kept.pdf"))).toMatchObject({ path: "kept.pdf", page: 12 });
    expect(h.store.has(docKey("loose.pdf"))).toBe(false);
    expect(h.store.get(KEPT_KEY)).toEqual(["never-opened.pdf", "kept.pdf"]);
    const listed = (await worker["reader.library.list.v1"]({ limit: 100 }, h.ctx)).documents.map((d) => d.path);
    expect(listed).toHaveLength(MAX_RECENT);
    expect(listed).not.toContain("kept.pdf");
    expect(records(h).size).toBe(MAX_RECENT + 1);
  });
  it("lets the oldest past the cap go with their records, but not one that is a recent PDF, or the one being read", async () => {
    const h = await seeded([save("recent.pdf", 2)]);
    const kept = Array.from({ length: MAX_KEPT }, (_, i) => `k${i}.pdf`);
    for (const p of ["k0.pdf", "gone.pdf"]) h.store.set(docKey(p), { path: p, title: p, page: 3, pages: 9, progress: 0.3, updatedAt: 1 });
    h.store.set(KEPT_KEY, [...kept, "gone.pdf", "recent.pdf", "now.pdf"]);
    await worker["reader.progress.save.v1"]({ path: "now.pdf", page: 1, pages: 2 }, h.ctx);
    expect(h.store.get(KEPT_KEY)).toEqual(kept);
    expect(records(h)).toEqual(new Set(["k0.pdf", "recent.pdf", "now.pdf"].map(docKey)));
  });
  it("until the person removes it: its page goes too, in one swap, and Undo brings it back", async () => {
    const h = await seeded([save("a.pdf", 12)]);
    h.store.set(KEPT_KEY, ["b.pdf", "a.pdf"]);
    h.calls.length = 0;
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, h.ctx)).toEqual({ forgotten: true });
    expect(swaps(h)).toHaveLength(1);
    expect(h.store.get(KEPT_KEY)).toEqual(["b.pdf"]);
    expect(records(h).size).toBe(0);
    await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 12, pages: 80, back: { index: 0, updatedAt: 5 } }, h.ctx);
    expect(h.store.get(docKey("a.pdf"))).toMatchObject({ page: 12, updatedAt: 5 });
  });
  it("on a host from before swaps as well, and a damaged list keeps nothing and breaks nothing", async () => {
    const h = host("old");
    h.store.set(KEPT_KEY, ["p1.pdf"]);
    for (let i = 1; i <= MAX_RECENT + 2; i++) await worker["reader.progress.save.v1"]({ path: `p${i}.pdf`, page: 1, pages: 2 }, h.ctx);
    expect([h.store.has(docKey("p1.pdf")), h.store.has(docKey("p2.pdf"))]).toEqual([true, false]);
    h.store.set(KEPT_KEY, { v: 9 });
    await worker["reader.progress.save.v1"]({ path: "q.pdf", page: 1, pages: 2 }, h.ctx);
    expect(records(h).size).toBe(MAX_RECENT + 1); // p1 is no longer among the recents that are trimmed
  });
});

describe("the library changes in one host transaction", () => {
  it("a save that evicts sends the record, the list and the eviction as one guarded swap, and writes nothing beside it", async () => {
    const h = await seeded(FULL);
    const before = structuredClone(h.store.get(RECENT_KEY)) as string[];
    h.calls.length = 0;
    const { saved } = await worker["reader.progress.save.v1"]({ path: "new.pdf", page: 1, pages: 2 }, h.ctx);
    expect(ops(h)).toEqual(["getMany", "compareExchangeMany"]);
    expect(swaps(h)[0]).toEqual({
      expectedWorkspace: "local:ws_1",
      checks: { [docKey("new.pdf")]: { present: false }, [RECENT_KEY]: { present: true, value: before }, [KEPT_KEY]: { present: false } },
      entries: { [docKey("new.pdf")]: saved, [RECENT_KEY]: ["new.pdf", ...before.slice(0, MAX_RECENT - 1)] },
      deleteKeys: [docKey(OLDEST)],
    });
    expect(h.store.has(docKey(OLDEST))).toBe(false);
  });
  it("an eviction cannot land after the evicted PDF has been saved again", async () => {
    // Only a delete sent on its own can be held here: the list is already written when it waits, which is where a swap of the list
    // alone followed by separate deletes would take away the record the other save has just written.
    const got = await overlapped(FULL, save("new.pdf", 1), save(OLDEST, 77), ["delete"]);
    expect(got.recent.slice(0, 2)).toEqual([OLDEST, "new.pdf"]);
    expect(Object.keys(got.docs).sort()).toEqual(got.recent.map(docKey).sort());
  });
  it("a forget takes the entry and the record away in one swap guarded by the list", async () => {
    const h = await seeded([save("x.pdf", 3), save("a.pdf", 40)]);
    h.calls.length = 0;
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, h.ctx)).toEqual({ forgotten: true });
    expect(ops(h)).toEqual(["getMany", "compareExchangeMany"]);
    expect(swaps(h)[0]).toEqual({ expectedWorkspace: "local:ws_1", checks: { [RECENT_KEY]: { present: true, value: ["a.pdf", "x.pdf"] }, [KEPT_KEY]: { present: false } }, entries: { [RECENT_KEY]: ["x.pdf"] }, deleteKeys: [docKey("a.pdf")] });
    expect([...h.store.keys()].sort()).toEqual([docKey("x.pdf"), RECENT_KEY].sort());
  });
  it("tells a stored null from a missing key, so either can be swapped", async () => {
    const h = host("atomic");
    h.store.set(docKey("n.pdf"), null);
    await worker["reader.progress.save.v1"]({ path: "n.pdf", page: 2, pages: 5 }, h.ctx);
    expect(swaps(h)[0].checks).toEqual({ [docKey("n.pdf")]: { present: true, value: null }, [RECENT_KEY]: { present: false }, [KEPT_KEY]: { present: false } });
    expect(h.store.get(docKey("n.pdf"))).toMatchObject({ path: "n.pdf", title: "n.pdf", page: 2 });
  });
  it("six saves at once all land", async () => {
    const h = host("atomic");
    const paths = ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf", "f.pdf"];
    await Promise.all(paths.map((path, i) => save(path, i + 1)(h.actor().ctx)));
    expect([...(h.store.get(RECENT_KEY) as string[])].sort()).toEqual(paths);
    expect((await worker["reader.library.list.v1"]({ limit: 30 }, h.ctx)).documents).toHaveLength(paths.length);
    expect(ops(h)).not.toContain("set");
  });
  it("reads again after a refused swap, and gives up with a conflict once it has been refused too often", async () => {
    const h = host("atomic", { swap: () => ({ swapped: false }) });
    await expect(worker["reader.progress.save.v1"]({ path: "a.pdf", page: 1, pages: 2 }, h.ctx)).rejects.toMatchObject({ code: "conflict" });
    await expect(worker["reader.forget.v1"]({ path: "a.pdf" }, h.ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(ops(h)).toEqual(Array.from({ length: 2 * SWAP_ATTEMPTS }, () => ["getMany", "compareExchangeMany"]).flat());
    expect(h.store.size).toBe(0);
  });
  it.each([[{}], [null], [{ swapped: "true" }], [{ ok: true }]])("an answer that does not say whether it swapped (%j) is an error, not a reason to write again", async (answer) => {
    for (const act of [save("a.pdf", 1), forget("a.pdf")]) {
      const h = host("atomic", { swap: () => answer });
      await expect(act(h.ctx)).rejects.toThrow(/may or may not have changed/);
      expect(ops(h)).toEqual(["getMany", "compareExchangeMany"]);
    }
  });
  it.each([
    ["Storage unavailable", "internal"],
    ["storage.kv is not granted to dev.mini.reader", "permission_denied"],
    ["storage.kv workspace changed; retry in the original workspace", "invalid_input"],
    ["capability call timed out", "timeout"],
    // Near misses of an old host's refusal: another operation's name, a longer name, and a mock's wording no host uses.
    ["storage.kv has no operation `compareExchange`", "invalid_input"],
    ["Unknown capability op storage.kv/compareExchangeManyGuarded", "not_found"],
    ["unknown op compareExchangeMany", undefined],
  ])("a failed swap (%s) is thrown as it is and nothing is written separately", async (message, code) => {
    for (const act of [save("a.pdf", 1), forget("a.pdf")]) {
      const h = host("atomic", { swap: () => { throw Object.assign(new Error(message), code ? { code } : {}); } });
      await expect(act(h.ctx)).rejects.toThrow(message);
      expect(ops(h)).toEqual(["getMany", "compareExchangeMany"]);
    }
  });
  it("a failed read, or one that does not answer by key, is thrown before anything is written", async () => {
    for (const read of [() => { throw Object.assign(new Error("Storage unavailable"), { code: "internal" }); }, () => ({ values: [null, null] }), () => ({})]) {
      const h = host("atomic", { read });
      await expect(save("a.pdf", 1)(h.ctx)).rejects.toThrow(/Storage unavailable|Nothing was written/);
      expect(ops(h)).toEqual(["getMany"]);
    }
  });
});

describe("a host from before compareExchangeMany", () => {
  it.each([
    ["the Rust host", "storage.kv has no operation `compareExchangeMany`", "invalid_input"],
    ["the Rust host while an app migrates", "storage.kv has no operation compareExchangeMany.", "not_found"],
    ["the dev host", "Unknown capability op storage.kv/compareExchangeMany (the dev host implements storage.kv, host.fs, host.pty only)", "not_found"],
  ])("%s refuses the name before writing, and only then are the writes sent separately", async (_host, message, code) => {
    const h = host("atomic", { swap: () => { throw Object.assign(new Error(message), { code }); } });
    await worker["reader.progress.save.v1"]({ path: "a.pdf", title: "Named", page: 2, pages: 5 }, h.ctx);
    expect(ops(h)).toEqual(["getMany", "compareExchangeMany", "get", "get", "get", "set", "set"]);
    h.calls.length = 0;
    expect(await worker["reader.forget.v1"]({ path: "a.pdf" }, h.ctx)).toEqual({ forgotten: true });
    expect(ops(h)).toEqual(["getMany", "compareExchangeMany", "get", "get", "set", "delete"]);
    expect(h.store.get(RECENT_KEY)).toEqual([]);
    expect(h.store.has(docKey("a.pdf"))).toBe(false);
  });
  it("a host from before getMany as well is not asked to swap at all", async () => {
    const h = host("atomic", { read: () => { throw noOp("getMany"); } });
    await worker["reader.progress.save.v1"]({ path: "a.pdf", page: 2, pages: 5 }, h.ctx);
    expect(ops(h)).toEqual(["getMany", "get", "get", "get", "set", "set"]);
    expect((await worker["reader.library.list.v1"](undefined, h.ctx)).documents.map((d) => d.path)).toEqual(["a.pdf"]);
  });
  it("still loses an overlapping change there: the price of the separate writes, kept on record", async () => {
    const h = host("old");
    await save("x.pdf", 3)(h.ctx);
    const a = h.actor(), b = h.actor();
    a.holdWrites(["set", "delete"]);
    const pending = save("a.pdf", 40)(a.ctx);
    await a.parked;
    await save("b.pdf", 7)(b.ctx);
    a.release();
    await pending;
    expect(h.store.get(RECENT_KEY)).toEqual(["a.pdf", "x.pdf"]); // b.pdf's entry is gone though its record was written
    expect(h.store.has(docKey("b.pdf"))).toBe(true);
  });
});

it("keeps overlapping command-bar preference patches to different fields", async () => {
  const h = host("atomic");
  const first = h.actor();
  first.holdWrites();
  const changeTheme = worker["reader.prefs.save.v1"]({ mode: "sepia" }, first.ctx);
  await first.parked;
  await worker["reader.prefs.save.v1"]({ fit: "page" }, h.ctx);
  first.release();
  expect((await changeTheme).prefs).toMatchObject({ mode: "sepia", fit: "page" });
  expect((await worker["reader.prefs.get.v1"](undefined, h.ctx)).prefs).toMatchObject({ mode: "sepia", fit: "page" });
});

describe.each(["atomic", "old"] as const)("preferences (%s host)", (kind) => {
  const fakeCtx = () => host(kind);
  it("start at the defaults, merge patches and clamp bad values", async () => {
    const { ctx } = fakeCtx();
    expect((await worker["reader.prefs.get.v1"](undefined, ctx)).prefs).toMatchObject({ mode: "auto", hdr: false, fontPx: 19 });
    await worker["reader.prefs.save.v1"]({ mode: "sepia", fontPx: 22 }, ctx);
    const r = await worker["reader.prefs.save.v1"]({ hdr: true, fontPx: 9999, mode: "neon" as never, lineHeight: 0 }, ctx);
    expect(r.prefs).toMatchObject({ mode: "sepia", hdr: true, fontPx: 40, lineHeight: 1.2 });
    expect((await worker["reader.prefs.get.v1"](undefined, ctx)).prefs).toEqual(r.prefs);
  });
  it("saves and returns the page-layout prefs", async () => {
    const { ctx } = fakeCtx();
    await worker["reader.prefs.save.v1"]({ fit: "page", spread: "cover" }, ctx);
    expect((await worker["reader.prefs.get.v1"](undefined, ctx)).prefs).toMatchObject({ fit: "page", spread: "cover" });
  });
});
