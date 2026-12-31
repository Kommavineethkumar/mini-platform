// Keep a folder as it is now (Labs): the pure comparison, and the worker's actions on a fake disk.
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { contentHash, TRASH_DIR, TRASH_PREFIX } from "../src/core";
import { changesSince, changeWords, inOrder, KEPT_DIR, KEPT_PREFIX, MOST_KEPT, putBackLabel, putBackWords, readIndex, type KeptIndex, type Scan } from "../src/keepfolder/keep";
import type { PutBack } from "../src/keepfolder/putBack";
import { shareProblem } from "../src/shelf/shelf";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type Fake = ReturnType<typeof fakeCtx>;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 254, 3]);
const setup = (more: Record<string, string> = {}) => {
  const f = fakeCtx({ "Trip/plan.md": "one\ntwo\n", "Trip/budget.csv": "a,b\n1,2\n", "Trip/Photos/list.txt": "sea\n", "other.txt": "x", ...more });
  f.files.set("Trip/Photos/sea.png", { content: "", raw: PNG, kind: "file", mtime: 100 });
  return f;
};
const keep = (f: Fake, path = "Trip", name?: string) => worker["files.folder.checkpoint.create.v1"](name ? { path, name } : { path }, f.ctx);
const compare = (f: Fake, id: string) => worker["files.folder.checkpoint.compare.v1"]({ id }, f.ctx);
const restore = (f: Fake, id: string, items: Awaited<ReturnType<typeof compare>>["items"]) => worker["files.folder.checkpoint.restore.v1"]({ id, items }, f.ctx);
const undo = (f: Fake, out: PutBack) => worker["files.folder.checkpoint.undo.v1"](out.undo?.input as { id: string }, f.ctx);
let clock = 200;
const put = (f: Fake, path: string, content: string) => { f.files.set(path, { content, kind: "file", mtime: ++clock }); };
/** What a person sees: everything but the folders Files manages itself. */
const seen = (f: Fake) => Object.fromEntries([...f.files].filter(([p]) => !p.startsWith(".mini-")).map(([p, file]) => [p, (file.raw ?? Buffer.from(file.content)).toString("base64")]).sort());
const names = (items: { path: string; change: string }[]) => items.map((i) => `${i.change} ${i.path}`);

describe("what changed", () => {
  const scan = (files: Record<string, [number, number]>, folders: string[] = [], left: string[] = []): Scan => ({ folders: new Set(folders), files: new Map(Object.entries(files).map(([p, [size, mtime]]) => [p, { size, mtime }])), left: left.map((path) => ({ path, why: "protected" })), bytes: 0 });
  const kept: KeptIndex = { v: 1, folders: ["In", "Empty"], files: [["a.md", 3, 1], ["In/b.md", 4, 1], ["c.md", 5, 1]], left: [".npmrc"] };
  it("tells changed, gone and new apart, and asks about a file of the same size with another time", () => {
    const out = changesSince(kept, scan({ "a.md": [3, 1], "c.md": [5, 9], "In/b.md": [9, 9], "n.md": [1, 1], ".npmrc": [4, 1] }, ["In"]), contentHash);
    expect(names(out.items)).toEqual(["changed In/b.md", "gone Empty", "new n.md"]);
    expect(names(out.unsure)).toEqual(["changed c.md"]);
    expect(out.same).toBe(1);
  });
  it("takes a new folder as one item, but never one that holds something left out", () => {
    const files = { "a.md": [3, 1], "In/b.md": [4, 1], "c.md": [5, 1], "New/x.md": [1, 1], "New/Deep/y.md": [2, 1], "Keys/z.md": [1, 1] } satisfies Record<string, [number, number]>;
    const out = changesSince(kept, scan(files, ["In", "Empty", "New", "New/Deep", "Keys"], ["Keys/.env"]), contentHash);
    expect(names(out.items)).toEqual(["new New", "new Keys/z.md"]);
    expect(out.items[0]).toMatchObject({ kind: "dir", files: 2, size: 3 });
  });
  it("says it in plain words", () => {
    const item = (change: "changed" | "gone" | "new") => ({ path: "x", change, kind: "file" as const, size: 1, state: "" });
    expect(changeWords([])).toBe("Nothing changed");
    expect(changeWords([item("changed"), item("changed"), item("gone"), item("new")])).toBe("2 files changed, 1 is gone and 1 is new");
    expect(changeWords([item("gone")])).toBe("1 item is gone");
    expect(putBackLabel([item("changed"), item("gone")])).toBe("Put back 2 items");
    expect(putBackLabel([item("new")])).toBe("Move 1 item to Trash");
    expect(putBackLabel([item("new"), item("gone")])).toBe("Put back 1, move 1 to Trash");
    expect(putBackWords("Trip", 2, 1, [{ name: "a", reason: "b" }])).toBe("Put back 2 items in “Trip”. Moved 1 new item to Trash. 1 item was left as it is.");
    expect(putBackWords("", 2, 0, [], true)).toBe("The workspace folder is as it was before.");
  });
  it("refuses a stored list that points outside", () => {
    for (const bad of ["../x", "/x", "a//b", "a/../b", ""]) expect(readIndex(JSON.stringify({ v: 1, folders: [], files: [[bad, 1, 1]], left: [] })), bad).toBeUndefined();
    expect(readIndex(JSON.stringify(kept))).toEqual(kept);
  });
});

describe("keeping a folder", () => {
  it("copies text, pictures and subfolders into its own place and leaves the file checkpoints alone", async () => {
    const f = setup({ "Trip/.env": "KEY=1", "Trip/.git/HEAD": "ref", "Trip/node_modules/a/index.js": "x" });
    const before = seen(f), out = await keep(f, "Trip", "  Before the clean-up ");
    expect(out.kept).toMatchObject({ path: "Trip", name: "Before the clean-up", files: 4, leftCount: 3 });
    expect(out.kept.left.map((l) => [l.path, l.why]).sort()).toEqual([[".env", "protected"], [".git", "git"], ["node_modules", "installed"]]);
    expect(out.text).toContain("3 items are not in it.");
    expect(seen(f)).toEqual(before);
    expect(f.files.get(`${KEPT_DIR}/${out.kept.id}/files/Photos/sea.png`)?.raw).toEqual(PNG);
    expect(f.files.get(`${KEPT_DIR}/.gitignore`)?.content).toBe("*\n");
    expect([...f.store.keys()].filter((k) => k.startsWith("files:checkpoint:") || k.startsWith("files:snapshot:"))).toEqual([]);
    expect(JSON.stringify([...f.store.values()])).not.toContain("one\\ntwo");
  });
  it("says when nothing changed since the last time, also when only the times did", async () => {
    const f = setup(), first = await keep(f);
    put(f, "Trip/plan.md", "one\ntwo\n");
    const again = await keep(f, "Trip", "Again");
    expect(again).toMatchObject({ already: true, kept: { id: first.kept.id } });
    expect(again.text).toBe("Nothing in “Trip” changed since it was kept, so it is already kept.");
    put(f, "Trip/plan.md", "one\nTWO\n");
    expect((await keep(f)).already).toBe(false);
  });
  it("refuses, before copying, what is empty, too many or too big, and asks rather than deletes when it is full", async () => {
    const f = setup({ "Many/a.txt": "" });
    f.dirs.add("Empty");
    await expect(keep(f, "Empty")).rejects.toMatchObject({ message: "This folder is empty, so there is nothing to keep." });
    await expect(keep(f, "Nowhere")).rejects.toMatchObject({ code: "not_found" });
    await expect(keep(f, "other.txt")).rejects.toMatchObject({ code: "invalid_input" });
    for (let i = 0; i < 2000; i++) put(f, `Many/${i}.txt`, "");
    await expect(keep(f, "Many")).rejects.toThrow("This folder holds more than 2,000 items, the most Files can keep at once. Nothing was kept.");
    f.files.set("Big/film.bin", { content: "", kind: "file", mtime: 1, raw: { length: 101 * 1024 * 1024 } as Buffer });
    await expect(keep(f, "Big")).rejects.toThrow("larger than 100.0 MB");
    expect([...f.files.keys()].some((k) => k.startsWith(KEPT_DIR))).toBe(false);
    for (let i = 0; i < MOST_KEPT; i++) { put(f, "Trip/plan.md", `v${i}`); await keep(f); }
    put(f, "Trip/plan.md", "one more");
    await expect(keep(f)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("Delete one you no longer need") });
    expect((await worker["files.folder.checkpoint.list.v1"]({}, f.ctx)).kept).toHaveLength(MOST_KEPT);
  });
  it("keeps a file larger than the host reads at once, in pieces, and puts it back whole", async () => {
    const f = setup(), big = Buffer.alloc(11 * 1024 * 1024, 7);
    big[big.length - 1] = 9;
    f.files.set("Trip/film.bin", { content: "", raw: big, kind: "file", mtime: 100 });
    const { kept } = await keep(f);
    expect(Math.max(...f.calls.filter((c) => c.op === "read").map((c) => c.args.length ?? 0))).toBeLessThanOrEqual(3 * 1024 * 1024);
    f.files.delete("Trip/film.bin");
    await restore(f, kept.id, (await compare(f, kept.id)).items);
    expect(f.files.get("Trip/film.bin")?.raw?.equals(big)).toBe(true);
  });
  it("takes its own copies away when it cannot finish, and changes nothing else", async () => {
    const f = setup(), before = seen(f), cap = f.ctx.cap;
    f.ctx.cap = (async (c: string, op: string, args: { path?: string }) => { if (op === "create" && args.path?.endsWith("sea.png")) throw new Error("the disk is full"); return cap(c, op, args); }) as typeof cap;
    await expect(keep(f)).rejects.toThrow("Files could not keep this folder, and nothing in it changed. the disk is full");
    expect(seen(f)).toEqual(before);
    expect([...f.files.keys()].filter((k) => k.includes("/kf_"))).toEqual([]);
    expect([...f.store.keys()].filter((k) => k.startsWith(KEPT_PREFIX))).toEqual([]);
  });
  it("is hidden and closed like Trash, and follows a rename", async () => {
    const f = setup(), { kept } = await keep(f);
    const root = await worker["files.list.v1"]({ includeHidden: true }, f.ctx);
    expect(root.entries.map((e) => e.name)).not.toContain(KEPT_DIR);
    const managed = { code: "invalid_input", message: expect.stringContaining("Kept versions are managed by Files.") };
    await expect(worker["files.list.v1"]({ path: `${KEPT_DIR}/${kept.id}` }, f.ctx)).rejects.toMatchObject(managed);
    await expect(worker["files.trash.v1"]({ path: KEPT_DIR }, f.ctx)).rejects.toMatchObject(managed);
    await expect(worker["files.write.v1"]({ path: `${KEPT_DIR}/${kept.id}/files/plan.md`, content: "x" }, f.ctx)).rejects.toMatchObject(managed);
    await expect(worker["files.move.v1"]({ path: "other.txt", to: KEPT_DIR }, f.ctx)).rejects.toMatchObject(managed);
    await expect(keep(f, KEPT_DIR)).rejects.toMatchObject(managed);
    expect((await worker["files.search.v1"]({ query: "sea", includeHidden: true }, f.ctx)).results.some((r) => r.path.startsWith(KEPT_DIR))).toBe(false);
    expect((await worker["files.large.v1"]({}, f.ctx)).files.some((r) => r.path.startsWith(KEPT_DIR))).toBe(false);
    expect(shareProblem(`${KEPT_DIR}/${kept.id}/files/plan.md`)).toBe("This is a kept copy. Share the file in its own folder.");
    // The workspace folder can be kept too: without what Files manages itself.
    expect((await keep(f, "")).kept).toMatchObject({ path: "", files: 5, leftCount: 0 });
    await worker["files.rename.v1"]({ path: "Trip", name: "Trip 2026" }, f.ctx);
    expect(await compare(f, kept.id)).toMatchObject({ kept: { path: "Trip 2026" }, items: [] });
  });
});

describe("putting back", () => {
  const changed = async () => {
    const f = setup(), before = seen(f), { kept } = await keep(f);
    put(f, "Trip/plan.md", "all different\n");
    f.files.delete("Trip/Photos/sea.png"); f.files.delete("Trip/Photos/list.txt"); f.dirs.delete("Trip/Photos");
    put(f, "Trip/Agent/notes.md", "new"); put(f, "Trip/draft.txt", "mine");
    return { f, before, kept, now: seen(f), items: (await compare(f, kept.id)).items };
  };
  it("puts back what is named, in full, and one Undo takes it all back", async () => {
    const { f, before, kept, now, items } = await changed();
    expect(names(items)).toEqual(["changed plan.md", "gone Photos/list.txt", "gone Photos/sea.png", "new Agent", "new draft.txt"]);
    const out = await restore(f, kept.id, items);
    expect(out).toMatchObject({ left: [], back: ["Trip/plan.md", "Trip/Photos/list.txt", "Trip/Photos/sea.png"], trashed: ["Trip/Agent", "Trip/draft.txt"] });
    expect(out.text).toBe("Put back 3 items in “Trip”. Moved 2 new items to Trash.");
    expect(seen(f)).toEqual(before);
    // What was there is in Trash as one item a person can open, and nothing half made is left.
    const [item] = (await worker["files.trash.list.v1"](undefined, f.ctx)).items;
    expect(item).toMatchObject({ kind: "dir", name: "Trip (before putting back)", from: "Trip (before putting back)" });
    expect(f.files.get(`${TRASH_DIR}/${item?.id}/${item?.name}/plan.md`)?.content).toBe("all different\n");
    expect([...f.files.keys()].some((k) => k.includes("/put_"))).toBe(false);
    const back = await undo(f, out);
    expect(back).toMatchObject({ left: [], text: "“Trip” is as it was before." });
    expect(seen(f)).toEqual(now);
    expect(f.dirs.has("Trip/Photos")).toBe(false);
    expect((await compare(f, kept.id)).items.map((i) => i.path)).toEqual(items.map((i) => i.path));
    await expect(undo(f, out)).rejects.toMatchObject({ code: "not_found" });
  });
  it("leaves new files and everything that was not named", async () => {
    const { f, kept, now, items } = await changed();
    const out = await restore(f, kept.id, items.filter((i) => i.path === "Photos/sea.png"));
    expect(seen(f)).toEqual({ ...now, "Trip/Photos/sea.png": PNG.toString("base64") });
    // Nothing was replaced, so nothing is in Trash.
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toEqual([]);
    await undo(f, out);
    expect(seen(f)).toEqual(now);
  });
  it("leaves and names a file that changed since the comparison, or while it copies", async () => {
    const { f, kept, items } = await changed();
    put(f, "Trip/plan.md", "edited in between"); put(f, "Trip/Photos/list.txt", "made again"); put(f, "Trip/Agent/notes.md", "more");
    const out = await restore(f, kept.id, items);
    expect(out.left).toEqual(["plan.md", "Photos/list.txt", "Agent"].map((name) => ({ name, reason: "It changed since you compared" })));
    expect(f.files.get("Trip/plan.md")?.content).toBe("edited in between");
    expect(f.files.get("Trip/Photos/list.txt")?.content).toBe("made again");
    expect(f.files.get("Trip/Agent/notes.md")?.content).toBe("more");
    const cap = f.ctx.cap, fresh = (await compare(f, kept.id)).items.filter((i) => i.path === "plan.md");
    let once = true;
    f.ctx.cap = (async (c: string, op: string, args: { path?: string }) => { const r = await cap(c, op, args); if (once && op === "create" && args.path?.includes("/put_")) { once = false; put(f, "Trip/plan.md", "typed while copying"); } return r; }) as typeof cap;
    expect(await restore(f, kept.id, fresh)).toMatchObject({ back: [], left: [{ name: "plan.md", reason: "It changed since you compared" }] });
    expect(f.files.get("Trip/plan.md")?.content).toBe("typed while copying");
  });
  it("undo leaves what was edited since, keeps it in the list for later, and says so when Trash was emptied", async () => {
    const { f, kept, items } = await changed();
    const out = await restore(f, kept.id, items);
    put(f, "Trip/plan.md", "edited after");
    const half = await undo(f, out);
    expect(half).toMatchObject({ left: [{ name: "plan.md", reason: "It changed since it was put back" }] });
    expect(f.files.get("Trip/plan.md")?.content).toBe("edited after");
    // The version it replaced is still in Trash.
    expect([...f.files].filter(([p]) => p.startsWith(`${TRASH_DIR}/`) && p.endsWith("(before putting back)/plan.md")).map(([, file]) => file.content)).toEqual(["all different\n"]);
    const two = await changed(), again = await restore(two.f, two.kept.id, two.items);
    await worker["files.trash.empty.v1"](undefined, two.f.ctx);
    const late = await undo(two.f, again);
    expect(late.left.map((l) => l.name)).toEqual(["plan.md", "Agent", "draft.txt"]);
    expect(two.f.files.get("Trip/plan.md")?.content).toBe("one\ntwo\n");
  });
  it("puts a file back when its rename into place fails, and never writes through a link", async () => {
    const { f, kept, items, now } = await changed(), cap = f.ctx.cap;
    f.ctx.cap = (async (c: string, op: string, args: { path?: string }) => { if (op === "rename" && args.path?.includes("/put_")) throw new Error("the disk said no"); return cap(c, op, args); }) as typeof cap;
    const out = await restore(f, kept.id, items.filter((i) => i.change === "changed"));
    expect(out).toMatchObject({ back: [], left: [{ name: "plan.md", reason: "the disk said no" }] });
    expect(out.undo).toBeUndefined();
    expect(seen(f)).toEqual(now);
    expect([...f.store.keys()].filter((k) => k.startsWith(TRASH_PREFIX) || k.startsWith("files:put-back:"))).toEqual([]);
    f.ctx.cap = cap;
    f.files.set("Trip/Photos", { content: "", kind: "symlink", mtime: 1 });
    const linked = await restore(f, kept.id, (await compare(f, kept.id)).items.filter((i) => i.change === "gone"));
    expect(linked).toMatchObject({ back: [], leftCount: 2, left: [{ reason: "“Photos” is no longer a folder" }, {}] });
  });
  it("brings back a whole folder that is gone, and Undo takes it away again", async () => {
    const f = setup(), before = seen(f), { kept } = await keep(f);
    for (const key of [...f.files.keys()]) if (key.startsWith("Trip/")) f.files.delete(key);
    const out = await restore(f, kept.id, (await compare(f, kept.id)).items);
    expect(seen(f)).toEqual(before);
    await undo(f, out);
    expect(Object.keys(seen(f))).toEqual(["other.txt"]);
    expect(f.dirs.has("Trip")).toBe(false);
  });
  it("refuses a call without a comparison, and paths of its own", async () => {
    const { f, kept } = await changed(), now = seen(f);
    const call = (items: unknown) => worker["files.folder.checkpoint.restore.v1"]({ id: kept.id, items } as never, f.ctx);
    await expect(call(undefined)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(call([{ path: "plan.md" }])).rejects.toMatchObject({ code: "invalid_input" });
    expect(await call([{ path: "plan.md", change: "changed" }, { path: "../other.txt", change: "new", state: "1:100" }])).toMatchObject({ back: [], trashed: [], leftCount: 2 });
    for (const id of ["../x", "kf_1", 7]) await expect(compare(f, id as string)).rejects.toMatchObject({ code: "not_found" });
    expect(seen(f)).toEqual(now);
  });
  it("does not trust a list that was changed from outside", async () => {
    const { f, kept } = await changed(), path = `${KEPT_DIR}/${kept.id}/index.json`, index = JSON.parse(f.files.get(path)?.content ?? "") as KeptIndex;
    for (const bad of ["../other.txt", ".git/hooks/pre-commit", "keys/.env"]) {
      put(f, path, JSON.stringify({ ...index, files: [...index.files, [bad, 1, 1]] }));
      await expect(compare(f, kept.id), bad).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("You can delete it.") });
    }
    expect((await worker["files.folder.checkpoint.delete.v1"]({ id: kept.id }, f.ctx)).deleted).toBe(true);
  });
  it("deletes a kept version only when asked, and nothing else", async () => {
    const { f, kept, now } = await changed();
    await worker["files.folder.checkpoint.delete.v1"]({ id: kept.id }, f.ctx);
    expect(seen(f)).toEqual(now);
    expect([...f.files.keys()].some((k) => k.includes(kept.id))).toBe(false);
    expect((await worker["files.folder.checkpoint.list.v1"]({}, f.ctx)).kept).toEqual([]);
    await expect(compare(f, kept.id)).rejects.toThrow("That kept version was deleted.");
  });
});

it("the manifest says honestly what each action does, and asks for no new permission", () => {
  const effect = (name: string) => manifest.actions.find((a) => a.id === `files.folder.checkpoint.${name}.v1`)?.sideEffect;
  expect(["create", "restore", "undo", "list", "compare", "delete"].map(effect)).toEqual(["local", "local", "local", "none", "none", "destructive"]);
  expect(manifest.capabilities.map((c) => c.id)).toEqual(["host.fs", "host.git", "storage.kv", "actions.invoke", "shell.sidebar"]);
});

it("lists what changed by its kind and then by number, and asks no language anew for every two paths", () => {
  const item = (path: string, change: "new" | "changed") => ({ path, change, kind: "file" as const, size: 1, state: "" }) as unknown as Parameters<typeof inOrder>[0][number];
  const asked = vi.spyOn(String.prototype, "localeCompare");
  try {
    expect(inOrder([item("p 10", "new"), item("P 2", "new"), item("z", "changed")]).map((i) => i.path)).toEqual(["z", "P 2", "p 10"]);
    expect(asked).not.toHaveBeenCalled();
  } finally { asked.mockRestore(); }
});
