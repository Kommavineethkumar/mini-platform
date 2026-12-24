// Where a file is used (Labs): asking the other apps, telling them, the words, and what is written down about moves Files did not
// make itself (src/usedin/). What another app does or says is never trusted.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createUsesClient, type AppUses } from "../src/usedin/client";
import { LATER_KEY, LATER_MS, laterAfter, moverOf, placesMoved, readLater, stillTrue, type Later } from "../src/usedin/later";
import { countWords, followedWords, leftWords, offerWords, withMore } from "../src/usedin/words";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOTE = { one: "note", many: "notes" };
const act = (ns: string, tail: "used" | "moved", o: Record<string, unknown> = {}) => ({ id: `${ns}.file.${tail}.v1`, appId: `dev.mini.${ns}`, appName: ns.slice(0, 1).toUpperCase() + ns.slice(1), sideEffect: tail === "used" ? "none" : "local", handler: "worker", ...o });
const use = (id: string, path = "a.md", o: Record<string, unknown> = {}) => ({ path, id, title: id, how: "names", open: { view: "main", params: { noteId: id } }, ...o });
const ok = (output: unknown) => ({ status: "ok", output });
const client = (answers: Record<string, (input: never) => unknown>, o: { askMs?: number; actions?: unknown[] } = {}) => {
  const invoke = vi.fn(async (action: string, input: unknown) => answers[action]?.(input as never));
  return { invoke, client: createUsesClient({ catalog: async () => ({ actions: o.actions ?? Object.keys(answers).map((id) => { const [ns = "", , tail] = id.split("."); return act(ns, tail as "used"); }) }), invoke, askMs: o.askMs ?? 60 }) };
};
afterEach(() => { vi.useRealTimers(); });

describe("asking", () => {
  it("shows what each app says, and nothing for one that fails, hangs, refuses or says nonsense", async () => {
    const { client: c } = client({
      "notes.file.used.v1": () => ok({ uses: [use("n_1")], total: 1, noun: NOTE }), "ascii.file.used.v1": () => { throw new Error("boom"); }, "slow.file.used.v1": () => new Promise(() => {}),
      "no.file.used.v1": () => ({ status: "denied", error: { code: "forbidden" } }), "odd.file.used.v1": () => ok({ uses: "yes" }), "other.file.used.v1": () => ok({ uses: [use("x", "secret.md")], total: 4 }), "empty.file.used.v1": () => undefined,
    });
    const heard: string[] = [];
    expect((await c.used(["a.md"], (a) => heard.push(a.appName))).map((a) => [a.appName, a.total])).toEqual([["Notes", 1]]);
    expect(heard).toEqual(["Notes"]);
  });
  it("without the catalogue there is nobody to ask", async () => {
    const c = createUsesClient({ catalog: async () => { throw new Error("no grant"); }, invoke: vi.fn() });
    expect(await c.used(["a.md"])).toEqual([]);
    expect(await c.moved([{ from: "a", to: "b" }])).toEqual([]);
  });
  it("an app whose rule asks the person is asked once, not at every file", async () => {
    const { client: c, invoke } = client({ "notes.file.used.v1": () => ({ status: "pending" }) });
    await c.used(["a.md"]); await c.used(["b.md"]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("many files go in calls of fifty, each thing counted once, and past the limit nothing is claimed", async () => {
    const paths = Array.from({ length: 120 }, (_, i) => `${i}.md`);
    const { client: c, invoke } = client({ "notes.file.used.v1": (input: { paths: string[] }) => ok({ uses: input.paths.slice(0, 2).map((p) => use("n_1", p)), total: 1 }) });
    expect(await c.used(paths)).toMatchObject([{ total: 1 }]);
    expect(invoke.mock.calls.map(([, input]) => (input as { paths: string[] }).paths.length)).toEqual([50, 50, 20]);
    expect(await c.used(Array.from({ length: 201 }, (_, i) => `${i}.md`))).toEqual([]);
  });
});

describe("telling", () => {
  it("tells moves in the order they were made, and a question waits for them", async () => {
    const order: string[] = [];
    let free = () => {};
    const { client: c } = client({
      "notes.file.used.v1": () => { order.push("used"); return ok({ uses: [], total: 0 }); },
      "notes.file.moved.v1": async ({ moves }: { moves: { to: string }[] }) => { if (moves[0]?.to === "b") await new Promise<void>((r) => { free = r; }); order.push(moves[0]?.to ?? ""); return ok({ changed: 1, noun: NOTE }); },
    }, { askMs: 10_000 });
    const all = Promise.all([c.moved([{ from: "a", to: "b" }]), c.moved([{ from: "b", to: "c" }]), c.used(["c"])]);
    await vi.waitFor(() => { free(); expect(order).toHaveLength(3); }, { timeout: 8000 });
    expect(order).toEqual(["b", "c", "used"]);
    expect((await all)[0]).toEqual([{ appName: "Notes", n: 1, noun: NOTE }]);
  });
  it("never puts two moves that touch into one call", async () => {
    const { client: c, invoke } = client({ "notes.file.used.v1": () => ok({ uses: [], total: 0 }), "notes.file.moved.v1": () => ok({ changed: 2 }) });
    expect(await c.moved([{ from: "b", to: "c" }, { from: "a", to: "b" }])).toEqual([{ appName: "Notes", n: 2 }]);
    expect(invoke.mock.calls.map(([, input]) => input)).toEqual([{ moves: [{ from: "b", to: "c" }] }, { moves: [{ from: "a", to: "b" }] }]);
  });
  it("an app that fails does not keep the next one, or the next move, from hearing", async () => {
    let n = 0;
    const { client: c } = client({ "bad.file.used.v1": () => ok({}), "bad.file.moved.v1": () => { throw new Error("boom"); }, "notes.file.used.v1": () => ok({}), "notes.file.moved.v1": () => ok({ changed: ++n }) });
    expect(await c.moved([{ from: "a", to: "b" }])).toMatchObject([{ n: 1 }]);
    expect(await c.moved([{ from: "b", to: "a" }])).toMatchObject([{ n: 2 }]);
  });
});

describe("the words", () => {
  const n = (count: number) => ({ appName: "Notes", n: count, noun: NOTE }), r = (count: number) => ({ appName: "Recipes", n: count, noun: { one: "routine", many: "routines" } });
  it("count things as people call them", () => {
    expect(countWords([n(1)])).toBe("1 note");
    expect(countWords([n(2), r(1)])).toBe("2 notes and 1 routine");
    expect(countWords([n(2), r(1), { appName: "Reader", n: 3 }])).toBe("2 notes, 1 routine and 3 in Reader");
  });
  it("say what follows a move, and nothing when nothing does", () => {
    expect(followedWords([n(2)], false)).toBe("2 notes still point to it.");
    expect(followedWords([n(1)], true)).toBe("1 note still points to them.");
    expect(followedWords([n(1), r(1)], false, true)).toBe("1 note and 1 routine point to it again.");
    expect(followedWords([], false)).toBe("");
    expect(withMore("Renamed to b.md", "2 notes still point to it.")).toBe("Renamed to b.md. 2 notes still point to it.");
    expect(withMore("Moved 2 items.", "")).toBe("Moved 2 items.");
  });
  it("say what is left without its file, as it is", () => {
    const app = (how: string, total: number): AppUses => ({ appId: "x", appName: "Notes", total, noun: NOTE, uses: [use("n_1", "a.md", { how }) as never] });
    expect(leftWords([app("shows", 2)], false)).toBe("2 notes still show it.");
    expect(leftWords([app("shows", 1)], true)).toBe("1 note still shows them.");
    expect(leftWords([app("names", 1), app("shows", 1)], false)).toBe("1 note and 1 note still point to it.");
    expect(leftWords([{ ...app("runs", 1), noun: { one: "routine", many: "routines" } }], false)).toBe("1 routine still runs on it.");
    expect(leftWords([], false)).toBe("");
  });
  it("say who moved a file when it was not the person", () => {
    expect(offerWords([n(1)], 1)).toBe("An agent or another app moved a file. 1 note still names the old place.");
    expect(offerWords([n(2)], 3)).toBe("An agent or another app moved 3 files. 2 notes still name the old places.");
    expect(offerWords([], 3)).toBe("");
  });
});

describe("moves Files' own view did not make", () => {
  const row = (from: string, to: string, by: Later["by"] = "other"): Later => ({ from, to, by, at: 1 });
  it("are told apart by the caller the host vouched for", () => {
    expect(moverOf({ kind: "user" }, undefined)).toBe("person");
    expect(moverOf({ kind: "app", appId: "dev.mini.files" }, undefined)).toBe("files");
    for (const [actor, task] of [[{ kind: "user" }, "run_1"], [{ kind: "app", appId: "dev.mini.files" }, "run_1"], [{ kind: "agent" }, undefined], [{ kind: "external" }, undefined], [{ kind: "app", appId: "dev.mini.recipes" }, undefined], [undefined, undefined]] as const) expect(moverOf(actor, task)).toBe("other");
  });
  it("go on to where the file is now, and are forgotten when it is back", () => {
    expect(laterAfter([row("a", "b")], [{ from: "b", to: "c" }], "files", 5)).toEqual([row("a", "c")]);
    expect(laterAfter([row("a", "b")], [{ from: "b", to: "a" }], "files", 5)).toEqual([]);
    expect(laterAfter([row("d/a", "d/b")], [{ from: "d", to: "e" }], "person", 5)).toEqual([row("d/a", "e/b"), { from: "d", to: "e", by: "person", at: 5 }]);
    expect(laterAfter([], [{ from: "a", to: "b" }], "files", 5)).toEqual([]);
    expect(laterAfter([], Array.from({ length: 150 }, (_, i) => ({ from: `a${i}`, to: `b${i}` })), "other", 5)).toHaveLength(100);
  });
  it("are read back strictly, for thirty days", () => {
    expect(readLater([row("a", "b"), row("../a", "b"), { ...row("c", "d"), by: "me" }, null, 4, { ...row("e", "f"), at: 1 - LATER_MS }], 1)).toEqual([row("a", "b")]);
    for (const bad of [null, "x", {}, 4]) expect(readLater(bad, 1)).toEqual([]);
  });
  it("hold only while the file is there and nothing has its old name", async () => {
    const there = new Set(["b", "c", "d"]);
    expect(await stillTrue([row("a", "b"), row("c", "d"), row("x", "gone")], async (p) => there.has(p))).toEqual([row("a", "b")]);
    expect(placesMoved([row("d", "e"), row("d/a", "e/b"), row("f", "g")])).toBe(2);
  });

  const as = (f: ReturnType<typeof fakeCtx>, actor: unknown, on = true, task?: string) => ({ ...f.ctx, actor, settings: on ? { labsUsedIn: true } : {}, ...(task ? { task } : {}) } as typeof f.ctx);
  it("are only written down by the worker, which tells no other app, whoever asked", async () => {
    const f = fakeCtx({ "a.md": "a", "Pictures/b.png": "b", "Inbox/c.png": "c" });
    // The fake host fails every `ctx.invoke`, so a call to another app would show.
    await worker["files.rename.v1"]({ path: "a.md", name: "b.md" }, as(f, { kind: "agent", appId: "dev.mini.agent" }));
    await worker["files.move.v1"]({ path: "Pictures/b.png", to: "Inbox" }, as(f, { kind: "user" }));
    await worker["files.tidy.apply.v1"]({ path: "Inbox", by: "kind" }, as(f, { kind: "external", name: "x" }));
    const rows = f.store.get(LATER_KEY) as Later[];
    expect(rows.map(({ from, to, by }) => [from, to, by])).toEqual([["a.md", "b.md", "other"], ["Pictures/b.png", "Inbox/Pictures/b.png", "person"], ["Inbox/b.png", "Inbox/Pictures/b.png", "other"], ["Inbox/c.png", "Inbox/Pictures/c.png", "other"]]);
    // Files' own view goes on from there: it tells the apps itself, and what waits knows the new place.
    await worker["files.rename.v1"]({ path: "b.md", name: "c.md" }, as(f, { kind: "app", appId: "dev.mini.files" }));
    expect((f.store.get(LATER_KEY) as Later[])[0]).toMatchObject({ from: "a.md", to: "c.md" });
  });
  it("leave no trace while the switch is off, or when Files' own view moved it", async () => {
    const f = fakeCtx({ "a.md": "a" });
    await worker["files.rename.v1"]({ path: "a.md", name: "b.md" }, as(f, { kind: "agent" }, false));
    await worker["files.rename.v1"]({ path: "b.md", name: "c.md" }, as(f, { kind: "app", appId: "dev.mini.files" }));
    expect(f.store.has(LATER_KEY)).toBe(false);
  });
});
