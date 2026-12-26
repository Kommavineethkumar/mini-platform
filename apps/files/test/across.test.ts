// "Copy to another workspace…" (Labs; docs/design/copy-to-workspace.md): what would go, the sending side, and Files' own action over there,
// each workspace a fake disk with the real worker.
import type { Context } from "@mini/types";
import { describe, expect, it } from "vitest";
import { MOST, planAcross } from "../src/across/plan";
import { ARRIVE_PREFIX, type ArriveInput, PIECE_BYTES } from "../src/across/receive";
import { type AcrossSteps, sendAcross, undoAcross } from "../src/across/send";
import type { JobWatch } from "../src/pick/job";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type F = ReturnType<typeof fakeCtx>;
const HERE: Context = { workspace: "local:here" }, THERE: Context = { workspace: "local:there" };
const ACME = (ws: string): Context => ({ account: "acct_1", org: "acme", workspace: `acct_1/${ws}` });
const at = (files: Record<string, string>, context: Context, actor: unknown = { kind: "app", appId: "dev.mini.files" }): F => { const f = fakeCtx(files); Object.assign(f.ctx, { actor, context }); return f; };
const b64 = (s: string) => Buffer.from(s).toString("base64");
const list = (f: F) => async (path: string) => worker["files.list.v1"]({ path, includeHidden: true, includeGit: true }, f.ctx);
const arrive = async (f: F, input: ArriveInput) => worker["files.arrive.v1"](input, f.ctx);
const names = (f: F) => [...f.files.keys()].filter((k) => !k.startsWith(".mini-trash")).sort();
const watch = (go: () => boolean = () => true): JobWatch => ({ go, progress: () => {}, moved: () => { throw new Error("nothing here moves"); }, words: (e) => (e as Error).message });
const steps = (from: F, to: F, over: Partial<AcrossSteps> = {}): AcrossSteps => ({
  read: async (path, offset, length) => { const r = await from.ctx.cap<{ data: string; size: number }>("host.fs", "read", { path: `\${workspace}/${path}`, offset, length, encoding: "base64" }); return { bytes: new Uint8Array(Buffer.from(r.data, "base64")), size: r.size }; },
  arrive: (input) => arrive(to, input),
  trash: async (path, state) => worker["files.trash.v1"]({ path, ...(state ? { expectedState: state } : {}) }, to.ctx),
  ...over,
});
const copy = async (from: F, to: F, places: { path: string; kind: string }[], o: { over?: Partial<AcrossSteps>; go?: () => boolean } = {}) =>
  sendAcross(await planAcross(places, list(from)), from.ctx.context, "Home", steps(from, to, o.over), watch(o.go));

const TRIP = { "Trip/plan.md": "Tram 28", "Trip/maps/old.txt": "map", "Trip/.env": "KEY=1", "Trip/.git/HEAD": "ref", "Trip/id.pem": "k", "note.md": "hello", "sub/note.md": "other" };
const FOLDER = [{ path: "Trip", kind: "dir" }];

describe("what would go", () => {
  it("takes a folder with what is in it, and leaves keys, links and git's history, by name", async () => {
    const f = at(TRIP, HERE);
    f.files.set("Trip/link", { content: "", kind: "symlink", mtime: 1 });
    const plan = await planAcross(FOLDER, list(f));
    expect(plan.items[0]).toMatchObject({ name: "Trip", kind: "dir", folders: ["Trip", "Trip/maps"] });
    expect(plan.items[0]?.files.map((x) => x.rel).sort()).toEqual(["Trip/maps/old.txt", "Trip/plan.md"]);
    expect(plan.files).toBe(2);
    expect(plan.left.map((l) => l.name).sort()).toEqual([".env", ".git", "id.pem", "link"]);
  });
  it("says so when nothing may go, or it is gone", async () => {
    const f = at(TRIP, HERE);
    await expect(planAcross([{ path: "Trip/.env", kind: "file" }], list(f))).rejects.toThrow("“.env” was not copied. Secret or private-key files are blocked.");
    await expect(planAcross([{ path: "gone.md", kind: "file" }], list(f))).rejects.toThrow("“gone.md” is not there any more. Nothing was copied.");
  });
  it("refuses too much whole, in words, before anything starts", async () => {
    const entries = (n: number, size: number, kind = "file") => async (folder: string) => ({ entries: folder ? Array.from({ length: n }, (_, i) => ({ path: `Big/${i}`, name: `${i}`, kind, size })) : [{ path: "Big", name: "Big", kind: "dir", size: 0 }] });
    const big = [{ path: "Big", kind: "dir" }];
    await expect(planAcross(big, entries(1, MOST.fileBytes + 1))).rejects.toThrow("“0” is larger than 50 MB, the most Files can copy to another workspace. Nothing was copied.");
    await expect(planAcross(big, entries(MOST.files + 1, 1))).rejects.toThrow("That is more than 200 files");
    await expect(planAcross(big, entries(5, 45 * 1024 * 1024))).rejects.toThrow("That is more than 200 MB");
    expect((await planAcross(big, entries(MOST.files, 1))).files).toBe(200);
  });
});

describe("a copy", () => {
  it("goes over whole, changes nothing here, and one Undo puts it in Trash there", async () => {
    const from = at(TRIP, HERE), to = at({ "mine.md": "mine" }, THERE), before = names(from);
    const { made, result } = await copy(from, to, FOLDER);
    expect(result.said).toBe("Copied “Trip” to Home. Left here: “.env”, “.git” and “id.pem”.");
    expect(result.failed).toEqual([]);
    expect(names(to)).toEqual(["Trip/maps/old.txt", "Trip/plan.md", "mine.md"]);
    expect(names(from)).toEqual(before);
    expect([...to.store.keys()].filter((k) => k.startsWith(ARRIVE_PREFIX))).toEqual([]);
    const back = await undoAcross(made, "Home", steps(from, to), watch());
    expect(back.result.said).toBe("Moved the copy to Trash in Home.");
    expect(back.gone).toEqual(["Trip"]);
    expect(names(to)).toEqual(["mine.md"]);
    expect((await worker["files.trash.list.v1"](undefined, to.ctx)).items).toMatchObject([{ name: "Trip" }]);
  });
  it("never replaces: a taken name gets a number, also for two of one name", async () => {
    const from = at(TRIP, HERE), to = at({ "note.md": "theirs", "trip/x.md": "x" }, THERE);
    const { result } = await copy(from, to, [{ path: "note.md", kind: "file" }, { path: "sub/note.md", kind: "file" }, ...FOLDER]);
    expect(names(to)).toEqual(["Trip 2/maps/old.txt", "Trip 2/plan.md", "note 2.md", "note 3.md", "note.md", "trip/x.md"]);
    expect(to.files.get("note.md")?.content).toBe("theirs");
    expect(to.files.get("note 2.md")?.content).toBe("hello");
    expect(to.files.get("note 3.md")?.content).toBe("other");
    expect(result.said).toContain("Copied 4 files to Home. “note 2.md”, “note 3.md” and “Trip 2” have a number, because their names were taken there.");
  });
  it("sends a large file in pieces, byte for byte, and an empty one", async () => {
    const from = at({ "empty.txt": "" }, HERE), to = at({}, THERE);
    const raw = Buffer.alloc(PIECE_BYTES * 2 + 5, 7); raw[PIECE_BYTES] = 200;
    from.files.set("film.mp4", { content: "", raw, kind: "file", mtime: 1 });
    await copy(from, to, [{ path: "film.mp4", kind: "file" }, { path: "empty.txt", kind: "file" }]);
    expect(names(to)).toEqual(["empty.txt", "film.mp4"]);
    expect(to.files.get("film.mp4")?.raw?.equals(raw)).toBe(true);
  });
  it("leaves out a file that changes on the way and says which", async () => {
    const from = at(TRIP, HERE), to = at({}, THERE), real = steps(from, to);
    const { result } = await copy(from, to, FOLDER, { over: { read: async (path, o, l) => { const got = await real.read(path, o, l); return path === "Trip/plan.md" ? { ...got, size: got.size + 1 } : got; } } });
    expect(names(to)).toEqual(["Trip/maps/old.txt"]);
    expect(result.said).toContain("Copied 1 of 2 files to Home.");
    expect(result.failed).toEqual([{ path: "Trip/plan.md", why: "It changed while it was being copied. Try again." }]);
    expect(result.missed).toBe("1 was not copied");
  });
  it("stops between files, keeps what went, and leaves no half file", async () => {
    const from = at({ "a.txt": "a" }, HERE), to = at({}, THERE);
    from.files.set("film.mp4", { content: "", raw: Buffer.alloc(PIECE_BYTES + 5, 1), kind: "file", mtime: 1 });
    let pieces = 0;
    const real = steps(from, to);
    const { made, result } = await copy(from, to, [{ path: "a.txt", kind: "file" }, { path: "film.mp4", kind: "file" }], { over: { read: (...x) => { pieces++; return real.read(...x); } }, go: () => pieces < 3 });
    expect(names(to)).toEqual(["a.txt"]);
    expect(made.map((m) => m.path)).toEqual(["a.txt"]);
    expect(result.said).toBe("Copied 1 of 2 files to Home. Stopped before the rest.");
  });
  it("says why when the workspace can't be written in, and copies nothing", async () => {
    const from = at(TRIP, HERE), { result } = await copy(from, at({}, THERE), FOLDER, { over: { arrive: async () => { throw new Error("That action's workspace or project is no longer available."); } } });
    expect(result.said).toBe("That action's workspace or project is no longer available.");
    expect(result.done).toEqual([]);
  });
  it("leaves a copy that changed since where it is", async () => {
    const from = at(TRIP, HERE), to = at({}, THERE), { made } = await copy(from, to, [{ path: "note.md", kind: "file" }]);
    to.files.set("note.md", { content: "edited there", kind: "file", mtime: 999 });
    const { result, gone } = await undoAcross(made, "Home", steps(from, to), watch());
    expect(gone).toEqual([]);
    expect(result.said).toBe("The copy is still in Home.");
    expect(result.failed[0]?.why).toContain("changed since");
  });
});

describe("files.arrive.v1", () => {
  const one = (from: Context | undefined): ArriveInput => ({ from, parts: [{ item: 0, path: "a.md", data: b64("a") }], end: true });
  it("answers Files' own screen only", async () => {
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "agent", appId: "dev.mini.agent" }, { kind: "agent", appId: "dev.mini.files" }, { kind: "external", agentId: "x" }, { kind: "system" }]) {
      const f = at({}, THERE, actor);
      await expect(arrive(f, one(HERE))).rejects.toMatchObject({ code: "forbidden" });
      expect(f.calls).toEqual([]);
    }
    const run = at({}, THERE); run.ctx.task = "run_1";
    await expect(arrive(run, one(HERE))).rejects.toMatchObject({ code: "forbidden" });
  });
  it("takes an organisation's files only in its own workspaces", async () => {
    const refused: [Context | undefined, Context][] = [[ACME("a"), HERE], [ACME("a"), { ...ACME("b"), org: "beta" }], [ACME("a"), { account: "acct_2", org: "acme", workspace: "acct_2/b" }], [undefined, HERE]];
    for (const [from, to] of refused) { const f = at({}, to); await expect(arrive(f, one(from))).rejects.toMatchObject({ code: "forbidden", message: "The files of an organisation stay in its workspaces." }); expect(names(f)).toEqual([]); }
    await expect(arrive(at({}, HERE), one(HERE))).rejects.toMatchObject({ code: "invalid_input" });
    expect((await arrive(at({}, ACME("b")), one(ACME("a")))).made).toMatchObject([{ path: "a.md" }]);
    expect((await arrive(at({}, ACME("b")), one(HERE))).made).toMatchObject([{ path: "a.md" }]);
  });
  it("keeps closed names, ways out and Files' own folders closed", async () => {
    const f = at({}, THERE);
    for (const path of [".env", "id.pem", "../a", "/etc/a", ".mini-trash", "a/b.md", " a.md", ""]) {
      const { missed, made } = await arrive(f, { from: HERE, parts: [{ item: 0, path, data: b64("a") }], end: true });
      expect([path, missed.length, made]).toEqual([path, 1, []]);
    }
    const inside = await arrive(f, { from: HERE, parts: [{ item: 0, path: "Trip", dir: true }, { item: 0, path: "Trip/.env", data: b64("a") }, { item: 0, path: "Other/a.md", data: b64("a") }, { item: 0, path: "Trip/a.md", data: "%%%%" }], end: true });
    expect(inside.missed.map((m) => m.path)).toEqual(["Trip/.env", "Other/a.md", "Trip/a.md"]);
    expect(names(f)).toEqual([]);
  });
  it("holds to the limits itself", async () => {
    const f = at({}, THERE), { id } = await arrive(f, { from: HERE, parts: [] });
    const key = ARRIVE_PREFIX + id, kept = f.store.get(key) as Record<string, unknown>;
    f.store.set(key, { ...kept, files: MOST.files });
    expect((await arrive(f, { id, parts: [{ item: 0, path: "a.md", data: b64("a") }] })).missed).toHaveLength(1);
    f.store.set(key, { ...kept, bytes: MOST.bytes });
    expect((await arrive(f, { id, parts: [{ item: 0, path: "a.md", data: b64("a") }] })).missed).toHaveLength(1);
    await expect(arrive(f, { id, parts: [{ item: 0, path: "a.md", data: Buffer.alloc(PIECE_BYTES + 3).toString("base64") }] })).rejects.toMatchObject({ code: "invalid_input" });
    expect(names(f)).toEqual([]);
  });
  it("knows no copy that is over, and clears one that broke off long ago", async () => {
    const f = at({}, THERE), a = await arrive(f, { from: HERE, parts: [{ item: 0, path: "film.mp4", data: b64("one"), more: true }] });
    expect(names(f)).toHaveLength(1);
    const key = ARRIVE_PREFIX + a.id;
    f.store.set(key, { ...(f.store.get(key) as object), at: Date.now() - 2 * 24 * 3600 * 1000 });
    const b = await arrive(f, { from: HERE, parts: [], end: true });
    expect(names(f)).toEqual([]);
    for (const id of [a.id, b.id]) await expect(arrive(f, { id, parts: [] })).rejects.toMatchObject({ code: "not_found" });
    await expect(arrive(f, { id: "nope" })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
