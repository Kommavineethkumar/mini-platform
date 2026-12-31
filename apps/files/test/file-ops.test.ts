import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { BOOKMARK_KEY, RECENT_KEY, TRASH_DIR, TRASH_PREFIX, nextFreeName, sortEntries, type FileEntry } from "../src/core";
import { WORKSPACE } from "../src/policy";
import { explain } from "../src/api";
import { fakeCtx } from "./fake-ctx";

const entry = (name: string, kind: "file" | "dir", size = 0, mtime: number | null = 0): FileEntry =>
  ({ path: name, name, kind, size, mtime, hidden: false, blocked: false });
const failing = (f: ReturnType<typeof fakeCtx>, when: (capability: string, op: string, args: { path?: unknown }) => boolean, error: Error = new Error("Synthetic host failure")) => {
  const base = f.ctx.cap.bind(f.ctx);
  f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
    if (when(capability, op, (args ?? {}) as { path?: unknown })) throw error;
    return base<T>(capability, op, args);
  };
};
const trashed = (f: ReturnType<typeof fakeCtx>) => [...f.files.keys()].filter((k) => k.startsWith(`${TRASH_DIR}/`) && !k.endsWith("/.gitignore"));

describe("a free name beside the ones taken", () => {
  it("adds 2 before the extension, then counts up", () => {
    expect(nextFreeName("report.txt", ["report.txt"])).toBe("report 2.txt");
    expect(nextFreeName("report.txt", ["report.txt", "report 2.txt"])).toBe("report 3.txt");
    expect(nextFreeName("report 2.txt", ["report.txt", "report 2.txt"])).toBe("report 3.txt");
    expect(nextFreeName("archive.tar.gz", ["archive.tar.gz"])).toBe("archive.tar 2.gz");
  });
  it("keeps a number that is part of the name: it counts on from a copy only when the name without the number is taken", () => {
    expect(nextFreeName("Budget 2024.xlsx", ["Budget 2024.xlsx"])).toBe("Budget 2024 2.xlsx");
    expect(nextFreeName("Budget 2024.xlsx", ["Budget 2024.xlsx", "Budget 2024 2.xlsx"])).toBe("Budget 2024 3.xlsx");
    expect(nextFreeName("Chapter 1", ["Chapter 1"], "dir")).toBe("Chapter 1 2");
    expect(nextFreeName("Chapter 1", ["Chapter 1", "Chapter 2"], "dir")).toBe("Chapter 1 2");
    // "report 2.txt" beside "report.txt" is a copy, so the next copy is "report 3.txt".
    expect(nextFreeName("Report 2.txt", ["report.txt", "report 2.txt"])).toBe("Report 3.txt");
    expect(nextFreeName("docs 2", ["docs", "docs 2"], "dir")).toBe("docs 3");
  });
  it("keeps the whole name for a folder and for a name that is only an extension", () => {
    expect(nextFreeName("v1.2", ["v1.2"], "dir")).toBe("v1.2 2");
    expect(nextFreeName("docs", ["docs", "docs 2"], "dir")).toBe("docs 3");
    expect(nextFreeName(".gitignore", [".gitignore"])).toBe(".gitignore 2");
  });
  it("returns the name unchanged when it is free, and treats names that differ only by case as taken", () => {
    expect(nextFreeName("report.txt", ["other.txt"])).toBe("report.txt");
    expect(nextFreeName("Report.txt", ["report.txt"])).toBe("Report 2.txt");
    expect(nextFreeName("a.txt", ["a.txt", "A 2.TXT"])).toBe("a 3.txt");
  });
  it("takes two ways to write one accent as one name, as a Mac's disk does", () => {
    expect(nextFreeName("Caf\u00e9.txt", ["Cafe\u0301.txt"])).toBe("Caf\u00e9 2.txt");
    expect(nextFreeName("Cafe\u0301.txt", ["Caf\u00e9.txt", "CAF\u00c9 2.txt"])).toBe("Cafe\u0301 3.txt");
  });
  it("stays within the 255 bytes a disk gives a name, and cuts no letter in two", () => {
    const bytes = (name: string) => new TextEncoder().encode(name).length;
    const long = `${"\u00e9".repeat(125)}.txt`; // 254 bytes
    const next = nextFreeName(long, [long]);
    expect(bytes(next)).toBeLessThanOrEqual(255);
    expect(next).toBe(`${"\u00e9".repeat(124)} 2.txt`);
    const faces = `${"\u{1f600}".repeat(62)}.txt`;
    expect(nextFreeName(faces, [faces])).toBe(`${"\u{1f600}".repeat(62)} 2.txt`);
    // A Mac's disk counts letters: a name that is longer than that already keeps its length.
    const mac = `${"\u4e2d".repeat(200)}.txt`;
    expect(nextFreeName(mac, [mac])).toBe(`${"\u4e2d".repeat(199)} 2.txt`);
  });
  it("stays within 255 characters", () => {
    const long = `${"n".repeat(251)}.txt`;
    const next = nextFreeName(long, [long]);
    expect(next).toHaveLength(255);
    expect(next.endsWith(" 2.txt")).toBe(true);
  });
});

describe("sorts by name, date and size, folders first, and remembers the choice", () => {
  const rows = [entry("b.txt", "file", 5, 300), entry("zeta", "dir", 0, 50), entry("a.txt", "file", 900, 100), entry("Alpha", "dir", 0, 400), entry("c10.txt", "file", 20, null), entry("c2.txt", "file", 20, 200)];
  const names = (by: Parameters<typeof sortEntries>[1]) => sortEntries(rows, by).map((r) => r.name);
  it("by name: folders first, then A to Z, with numbers in counting order", () => {
    expect(names("name")).toEqual(["Alpha", "zeta", "a.txt", "b.txt", "c2.txt", "c10.txt"]);
  });
  it("by date: folders first, newest first, items without a date last", () => {
    expect(names("date")).toEqual(["Alpha", "zeta", "b.txt", "c2.txt", "a.txt", "c10.txt"]);
  });
  it("by size: folders first by name, then the largest file first, equal sizes by name", () => {
    expect(names("size")).toEqual(["Alpha", "zeta", "a.txt", "c2.txt", "c10.txt", "b.txt"]);
  });
  it("does not change the list it was given, and falls back to name for an unknown choice", () => {
    const before = rows.map((r) => r.name);
    sortEntries(rows, "size");
    expect(rows.map((r) => r.name)).toEqual(before);
    expect(sortEntries(rows, "colour" as never).map((r) => r.name)).toEqual(names("name"));
  });
});

describe("Trash", () => {
  it("moves a file or folder to Trash and restores it to where it was", async () => {
    const f = fakeCtx({ "notes/todo.txt": "buy milk", "notes/keep.txt": "keep", "src/app/main.ts": "code", "src/app/util.ts": "more" });
    const file = await worker["files.trash.v1"]({ path: "notes/todo.txt" }, f.ctx);
    expect(file.item).toMatchObject({ name: "todo.txt", from: "notes/todo.txt", kind: "file", size: 8 });
    expect(f.files.has("notes/todo.txt")).toBe(false);
    expect(trashed(f)).toEqual([`${TRASH_DIR}/${file.item.id}/todo.txt`]);
    const folder = await worker["files.trash.v1"]({ path: "src/app" }, f.ctx);
    expect(folder.item).toMatchObject({ name: "app", from: "src/app", kind: "dir" });
    expect([...f.files.keys()].some((k) => k.startsWith("src/"))).toBe(false);
    // Nothing was deleted or read: each item went with one rename.
    expect(f.calls.some((c) => c.capability === "host.fs" && (c.op === "remove" || c.op === "read" || c.op === "write"))).toBe(false);

    const listed = await worker["files.trash.list.v1"](undefined, f.ctx);
    expect(listed.items.map((i) => i.from)).toEqual(["src/app", "notes/todo.txt"]);

    await expect(worker["files.trash.restore.v1"]({ id: file.item.id }, f.ctx)).resolves.toMatchObject({ path: "notes/todo.txt", from: "notes/todo.txt", keptBoth: false });
    expect(f.files.get("notes/todo.txt")?.content).toBe("buy milk");
    // The folder it came from ("src") no longer exists: it is made again.
    await expect(worker["files.trash.restore.v1"]({ id: folder.item.id }, f.ctx)).resolves.toMatchObject({ path: "src/app", keptBoth: false });
    expect(f.files.get("src/app/main.ts")?.content).toBe("code");
    expect(f.files.get("src/app/util.ts")?.content).toBe("more");
    expect(trashed(f)).toEqual([]);
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toEqual([]);
    expect([...f.store.keys()].filter((k) => k.startsWith(TRASH_PREFIX))).toEqual([]);
  });

  it("restoring over an existing name keeps both", async () => {
    const f = fakeCtx({ "a.txt": "first", "docs/x.md": "old docs" });
    const one = await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    const dir = await worker["files.trash.v1"]({ path: "docs" }, f.ctx);
    f.files.set("a.txt", { content: "second", kind: "file", mtime: 5 });
    f.files.set("docs/y.md", { content: "new docs", kind: "file", mtime: 5 });
    await expect(worker["files.trash.restore.v1"]({ id: one.item.id }, f.ctx)).resolves.toMatchObject({ path: "a 2.txt", from: "a.txt", keptBoth: true });
    await expect(worker["files.trash.restore.v1"]({ id: dir.item.id }, f.ctx)).resolves.toMatchObject({ path: "docs 2", from: "docs", keptBoth: true });
    expect(f.files.get("a.txt")?.content).toBe("second");
    expect(f.files.get("a 2.txt")?.content).toBe("first");
    expect(f.files.get("docs/y.md")?.content).toBe("new docs");
    expect(f.files.get("docs 2/x.md")?.content).toBe("old docs");
    // No rename ever asked the host to replace anything.
    expect(f.calls.filter((c) => c.op === "rename").every((c) => c.args.overwrite === undefined)).toBe(true);
  });

  it("puts an item back into the folder it was in, though that was renamed or moved since", async () => {
    const f = fakeCtx({ "Docs/a.txt": "a", "Docs/b.txt": "b", "Docs2/c.txt": "c", "Old/keep.txt": "k" });
    await worker["files.bookmark.add.v1"]({ path: "Docs/a.txt" }, f.ctx);
    const { item } = await worker["files.trash.v1"]({ path: "Docs/a.txt" }, f.ctx), other = await worker["files.trash.v1"]({ path: "Docs2/c.txt" }, f.ctx);
    await worker["files.rename.v1"]({ path: "Docs", name: "Papers" }, f.ctx);
    await worker["files.move.v1"]({ path: "Papers", to: "Old" }, f.ctx);
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items.map((i) => i.home)).toEqual([undefined, "Old/Papers/a.txt"]);
    await expect(worker["files.trash.restore.v1"]({ id: item.id }, f.ctx)).resolves.toMatchObject({ path: "Old/Papers/a.txt", from: "Docs/a.txt", keptBoth: false });
    expect(f.files.has("Docs/a.txt")).toBe(false);
    expect(f.store.get(BOOKMARK_KEY)).toEqual(["Old/Papers/a.txt"]);
    await expect(worker["files.trash.restore.v1"]({ id: other.item.id }, f.ctx)).resolves.toMatchObject({ path: "Docs2/c.txt" });
  });

  it("says which file is in the way when a folder it was in is a file now, and what to do", async () => {
    const f = fakeCtx({ "A/B/c.txt": "c" });
    const { item } = await worker["files.trash.v1"]({ path: "A/B/c.txt" }, f.ctx);
    f.files.set("A", { content: "x", kind: "file", mtime: 1 });
    await expect(worker["files.trash.restore.v1"]({ id: item.id }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "“c.txt” cannot go back: A is a file now, not a folder. Rename that file, then put this back. It is still in Trash." });
    expect(trashed(f)).toHaveLength(1);
    await worker["files.rename.v1"]({ path: "A", name: "A.txt" }, f.ctx);
    await expect(worker["files.trash.restore.v1"]({ id: item.id }, f.ctx)).resolves.toMatchObject({ path: "A/B/c.txt" });
  });

  it("does not take a trashed item along with another file that has its name now", async () => {
    const f = fakeCtx({ "a.txt": "old", "in/x.txt": "x" });
    const { item } = await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    await worker["files.create.v1"]({ path: "a.txt", content: "new" }, f.ctx);
    await worker["files.move.v1"]({ path: "a.txt", to: "in" }, f.ctx);
    await expect(worker["files.trash.restore.v1"]({ id: item.id }, f.ctx)).resolves.toMatchObject({ path: "a.txt" });
  });

  it("keeps two trashed items with the same name apart and restores each", async () => {
    const f = fakeCtx({ "a.txt": "one" });
    const first = await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    f.files.set("a.txt", { content: "two", kind: "file", mtime: 5 });
    const second = await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    expect(trashed(f)).toHaveLength(2);
    await worker["files.trash.restore.v1"]({ id: second.item.id }, f.ctx);
    await worker["files.trash.restore.v1"]({ id: first.item.id }, f.ctx);
    expect(f.files.get("a.txt")?.content).toBe("two");
    expect(f.files.get("a 2.txt")?.content).toBe("one");
  });

  it("restores a name exactly as it was, spaces included", async () => {
    const f = fakeCtx({ "notes/ draft .txt": "kept", "notes/other.txt": "o" });
    const out = await worker["files.trash.v1"]({ path: "notes/ draft .txt" }, f.ctx);
    await expect(worker["files.trash.restore.v1"]({ id: out.item.id }, f.ctx)).resolves.toMatchObject({ path: "notes/ draft .txt", keptBoth: false });
    expect(f.files.get("notes/ draft .txt")?.content).toBe("kept");
  });

  it("hides the Trash folder from the list and from search", async () => {
    const f = fakeCtx({ "a.txt": "needle", "b.txt": "needle" });
    await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    const listing = await worker["files.list.v1"]({ includeHidden: true }, f.ctx);
    expect(listing.entries.map((e) => e.name)).toEqual(["b.txt"]);
    const found = await worker["files.search.v1"]({ query: "needle", includeHidden: true }, f.ctx);
    expect(found.results.map((r) => r.path)).toEqual(["b.txt"]);
  });

  it("refuses the workspace folder, the Trash folder, a blocked path and a missing item, in plain words", async () => {
    const f = fakeCtx({ "a.txt": "x", ".env": "SECRET" });
    await expect(worker["files.trash.v1"]({ path: "" }, f.ctx)).rejects.toThrow("The workspace folder itself cannot be moved to Trash.");
    await expect(worker["files.trash.v1"]({ path: "../a.txt" }, f.ctx)).rejects.toThrow("This path leaves the active workspace and is blocked.");
    await expect(worker["files.trash.v1"]({ path: ".env" }, f.ctx)).rejects.toThrow("Secret or private-key files are blocked.");
    await expect(worker["files.trash.v1"]({ path: "gone.txt" }, f.ctx)).rejects.toMatchObject({ code: "not_found", message: "gone.txt no longer exists." });
    await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    await expect(worker["files.trash.v1"]({ path: TRASH_DIR }, f.ctx)).rejects.toThrow("Trash is managed by Files. Open Trash to put items back or empty it.");
    await expect(worker["files.move.v1"]({ path: "a.txt", to: TRASH_DIR }, f.ctx)).rejects.toThrow("Trash is managed by Files.");
    await expect(worker["files.trash.restore.v1"]({ id: "t_missing" }, f.ctx)).rejects.toMatchObject({ code: "not_found", message: "That item is no longer in Trash." });
    await expect(worker["files.trash.restore.v1"]({ id: "../../a" }, f.ctx)).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses to write, create, rename, list, checkpoint or restore inside Trash, and Trash still lists, restores and empties", async () => {
    const MANAGED = { code: "invalid_input", message: "Trash is managed by Files. Open Trash to put items back or empty it." };
    const f = fakeCtx({ "a.txt": "kept", "b.txt": "b", "c.txt": "c" });
    const { item } = await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    const held = `${TRASH_DIR}/${item.id}/a.txt`;
    const before = JSON.stringify([...f.files]);
    await expect(worker["files.write.v1"]({ path: held, content: "changed" }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.write.v1"]({ path: `${TRASH_DIR}/new.txt`, content: "x", createDirs: true }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.create.v1"]({ path: `${TRASH_DIR}/${item.id}/extra.txt`, content: "x" }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.rename.v1"]({ path: held, name: "renamed.txt" }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.rename.v1"]({ path: `${TRASH_DIR}/${item.id}`, name: "t_other" }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.rename.v1"]({ path: TRASH_DIR, name: "bin" }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.rename.v1"]({ path: "b.txt", name: TRASH_DIR }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.list.v1"]({ path: TRASH_DIR, includeHidden: true }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.list.v1"]({ path: `${TRASH_DIR}/${item.id}` }, f.ctx)).rejects.toMatchObject(MANAGED);
    await expect(worker["files.checkpoint.create.v1"]({ path: held }, f.ctx)).rejects.toMatchObject(MANAGED);
    // A checkpoint record that names a Trash path (written before this rule) is not put back into Trash.
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path: "c.txt" }, f.ctx);
    const key = [...f.store.keys()].find((k) => (f.store.get(k) as { id?: string } | null)?.id === checkpoint.id);
    if (!key) throw new Error("no checkpoint row");
    f.store.set(key, { ...(f.store.get(key) as object), path: held });
    await expect(worker["files.checkpoint.restore.v1"]({ id: checkpoint.id }, f.ctx)).rejects.toMatchObject(MANAGED);
    expect(JSON.stringify([...f.files])).toBe(before);
    expect(f.calls.filter((c) => c.capability === "host.fs" && ["write", "create", "rename"].includes(c.op) && JSON.stringify(c.args).includes(TRASH_DIR) && !JSON.stringify(c.args).includes(".gitignore")).length).toBe(1);

    // Files' own Trash is unchanged: the item is listed, comes back, and the rest empties.
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items.map((i) => i.id)).toEqual([item.id]);
    await expect(worker["files.trash.restore.v1"]({ id: item.id }, f.ctx)).resolves.toMatchObject({ path: "a.txt", keptBoth: false });
    expect(f.files.get("a.txt")?.content).toBe("kept");
    await worker["files.trash.v1"]({ path: "b.txt" }, f.ctx);
    await expect(worker["files.trash.empty.v1"](undefined, f.ctx)).resolves.toEqual({ removed: 1 });
    expect(trashed(f)).toEqual([]);
  });

  it("follows a folder through two changes: puts an item back under the name and place the folder has now", async () => {
    const f = fakeCtx({ "Plans/2026/a.txt": "x", "Plans/2026/b.txt": "b", "Other/c.txt": "c" });
    const { item } = await worker["files.trash.v1"]({ path: "Plans/2026/a.txt" }, f.ctx);
    await worker["files.rename.v1"]({ path: "Plans", name: "Trips" }, f.ctx);
    await worker["files.move.v1"]({ path: "Trips/2026", to: "Other" }, f.ctx);
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toMatchObject([{ from: "Plans/2026/a.txt", home: "Other/2026/a.txt" }]);
    await expect(worker["files.trash.restore.v1"]({ id: item.id }, f.ctx)).resolves.toMatchObject({ path: "Other/2026/a.txt", from: "Plans/2026/a.txt", keptBoth: false });
    expect(f.files.get("Other/2026/a.txt")?.content).toBe("x");
    expect(f.dirs.has("Plans")).toBe(false);

    // A folder that got its old name back is where the item came from again.
    const b = (await worker["files.trash.v1"]({ path: "Other/2026/b.txt" }, f.ctx)).item;
    await worker["files.rename.v1"]({ path: "Other", name: "More" }, f.ctx);
    await worker["files.rename.v1"]({ path: "More", name: "Other" }, f.ctx);
    await expect(worker["files.trash.restore.v1"]({ id: b.id }, f.ctx)).resolves.toMatchObject({ path: "Other/2026/b.txt", keptBoth: false });
  });

  it("leaves the item where it was when the move to Trash fails", async () => {
    const f = fakeCtx({ "a.txt": "x" });
    failing(f, (cap, op) => cap === "host.fs" && op === "rename");
    await expect(worker["files.trash.v1"]({ path: "a.txt" }, f.ctx)).rejects.toThrow("Synthetic host failure");
    expect(f.files.get("a.txt")?.content).toBe("x");
    expect([...f.store.keys()].filter((k) => k.startsWith(TRASH_PREFIX))).toEqual([]);
  });

  it("says in words that a file on another disk can't go to Trash, and leaves it", async () => {
    const f = fakeCtx({ "usb/a.txt": "x" });
    failing(f, (cap, op) => cap === "host.fs" && op === "rename", Object.assign(new Error("the destination is on a different drive; rename needs the same one"), { code: "invalid_input" }));
    await expect(worker["files.trash.v1"]({ path: "usb/a.txt" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "“a.txt” is on another disk than Trash, so Files can’t move it there. It was left where it is." });
    expect(f.files.has("usb/a.txt")).toBe(true);
    expect([...f.store.keys()].filter((k) => k.startsWith(TRASH_PREFIX))).toEqual([]);
  });

  it("takes a trashed file out of Recent and offers one undo that puts it back", async () => {
    const f = fakeCtx({ "a.txt": "x", "b.txt": "y" });
    await worker["files.read.v1"]({ path: "a.txt" }, f.ctx);
    await worker["files.read.v1"]({ path: "b.txt" }, f.ctx);
    const out = await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    expect((f.store.get(RECENT_KEY) as { path: string }[]).map((r) => r.path)).toEqual(["b.txt"]);
    expect(out.undo).toEqual({ action: "files.trash.restore.v1", input: { id: out.item.id }, title: "Put “a.txt” back from Trash" });
    expect(manifest.actions.find((a) => a.id === out.undo?.action)?.sideEffect).toBe("local");
  });

  it("empties Trash for good, including what its list no longer knows about", async () => {
    const f = fakeCtx({ "a.txt": "x", "docs/b.txt": "y", "keep.txt": "z" });
    await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    const dir = await worker["files.trash.v1"]({ path: "docs" }, f.ctx);
    f.store.delete(TRASH_PREFIX + dir.item.id);
    await expect(worker["files.trash.empty.v1"](undefined, f.ctx)).resolves.toEqual({ removed: 2 });
    expect(trashed(f)).toEqual([]);
    expect([...f.store.keys()].filter((k) => k.startsWith(TRASH_PREFIX))).toEqual([]);
    expect(f.files.get("keep.txt")?.content).toBe("z");
    // Only entries inside the Trash folder were removed.
    const removes = f.calls.filter((c) => c.capability === "host.fs" && c.op === "remove");
    expect(removes).toHaveLength(2);
    expect(removes.every((c) => String(c.args.path).startsWith(`${WORKSPACE}/${TRASH_DIR}/t_`))).toBe(true);
    await expect(worker["files.trash.empty.v1"](undefined, f.ctx)).resolves.toEqual({ removed: 0 });
  });

  it("lists what is in the Trash folder though nothing says where it was, and puts it back into the workspace folder", async () => {
    // Trashed from another workspace that has this folder too, or before Files lost its own storage.
    const f = fakeCtx({ "docs/a.txt": "x", "docs/deep/b.txt": "y", "a.txt": "another" });
    const file = await worker["files.trash.v1"]({ path: "docs/a.txt" }, f.ctx), dir = await worker["files.trash.v1"]({ path: "docs/deep" }, f.ctx);
    f.store.clear();
    f.dirs.add(`${TRASH_DIR}/t_empty`);
    f.files.set(`${TRASH_DIR}/t_secret/.env`, { content: "SECRET", kind: "file", mtime: 1 });
    const { items } = await worker["files.trash.list.v1"](undefined, f.ctx);
    expect(items).toHaveLength(2);
    expect(items).toContainEqual({ id: file.item.id, name: "a.txt", from: "a.txt", kind: "file", size: 1, trashedAt: 100, placeUnknown: true });
    expect(items).toContainEqual(expect.objectContaining({ id: dir.item.id, name: "deep", kind: "dir", placeUnknown: true }));
    await expect(worker["files.trash.look.v1"]({ id: file.item.id }, f.ctx)).resolves.toMatchObject({ text: "x" });
    await expect(worker["files.trash.restore.v1"]({ id: file.item.id }, f.ctx)).resolves.toMatchObject({ path: "a 2.txt", from: "a.txt", keptBoth: true });
    await expect(worker["files.trash.restore.v1"]({ id: dir.item.id }, f.ctx)).resolves.toMatchObject({ path: "deep" });
    expect(f.files.get("deep/b.txt")?.content).toBe("y");
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toEqual([]);
  });

  it("forgets nothing while the disk with the Trash folder on it is away", async () => {
    const f = fakeCtx({ "docs/a.txt": "x" });
    const { item } = await worker["files.trash.v1"]({ path: "docs/a.txt" }, f.ctx);
    const disk = new Map(f.files), dirs = new Set(f.dirs);
    f.files.clear(); f.dirs.clear(); // the place it is mounted on is there, and empty
    for (const ask of [worker["files.trash.look.v1"], worker["files.trash.restore.v1"]]) {
      await expect(ask({ id: item.id }, f.ctx)).rejects.toMatchObject({ code: "not_found", message: "The Trash folder can’t be found right now. If this folder is on another disk, connect it and try again." });
    }
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items).toMatchObject([{ id: item.id, from: "docs/a.txt" }]);
    for (const [path, file] of disk) f.files.set(path, file);
    for (const dir of dirs) f.dirs.add(dir);
    await expect(worker["files.trash.restore.v1"]({ id: item.id }, f.ctx)).resolves.toMatchObject({ path: "docs/a.txt" });
  });

  it("says what is left when part of Trash cannot be deleted, and keeps it listed", async () => {
    const f = fakeCtx({ "a.txt": "x", "b.txt": "y" });
    const a = await worker["files.trash.v1"]({ path: "a.txt" }, f.ctx);
    await worker["files.trash.v1"]({ path: "b.txt" }, f.ctx);
    failing(f, (cap, op, args) => cap === "host.fs" && op === "remove" && String(args.path).includes(a.item.id));
    await expect(worker["files.trash.empty.v1"](undefined, f.ctx)).rejects.toThrow("Files could not delete 1 item from Trash. The rest of Trash was emptied.");
    expect((await worker["files.trash.list.v1"](undefined, f.ctx)).items.map((i) => i.id)).toEqual([a.item.id]);
  });
});

describe("copies, moves and duplicates without overwriting", () => {
  it("duplicates a file beside itself as “name 2”, then “name 3”", async () => {
    const f = fakeCtx({ "docs/report.txt": "v1" });
    await expect(worker["files.copy.v1"]({ path: "docs/report.txt" }, f.ctx)).resolves.toMatchObject({ path: "docs/report 2.txt", from: "docs/report.txt", files: 1, skipped: 0 });
    await expect(worker["files.copy.v1"]({ path: "docs/report.txt" }, f.ctx)).resolves.toMatchObject({ path: "docs/report 3.txt" });
    expect(f.files.get("docs/report.txt")?.content).toBe("v1");
    expect(f.files.get("docs/report 2.txt")?.content).toBe("v1");
    expect(f.files.get("docs/report 3.txt")?.content).toBe("v1");
  });

  it("copies a file into another folder, keeping both on a name clash", async () => {
    const f = fakeCtx({ "a.txt": "new", "archive/a.txt": "old", "archive/b.txt": "b" });
    await expect(worker["files.copy.v1"]({ path: "archive/b.txt", to: "" }, f.ctx)).resolves.toMatchObject({ path: "b.txt" });
    await expect(worker["files.copy.v1"]({ path: "a.txt", to: "archive" }, f.ctx)).resolves.toMatchObject({ path: "archive/a 2.txt", from: "a.txt" });
    expect(f.files.get("archive/a.txt")?.content).toBe("old");
    expect(f.files.get("archive/a 2.txt")?.content).toBe("new");
    // A copy is only ever made with "create", which never replaces a file.
    expect(f.calls.some((c) => c.capability === "host.fs" && c.op === "write")).toBe(false);
  });

  it("copies a file that is not text, byte for byte", async () => {
    const f = fakeCtx({ "photo.png": "\u0000PNGÿ bytes" });
    f.unreadable.add("photo.png");
    await worker["files.copy.v1"]({ path: "photo.png" }, f.ctx);
    expect(f.files.get("photo 2.png")?.content).toBe("\u0000PNGÿ bytes");
  });

  it("copies a folder with everything in it, leaving out what Files never opens and saying so", async () => {
    const f = fakeCtx({ "site/index.html": "<p>", "site/css/main.css": "body{}", "site/.env": "SECRET", "site/.ssh/id": "KEY" });
    await f.ctx.cap("host.fs", "mkdir", { path: `${WORKSPACE}/site/empty` });
    const out = await worker["files.copy.v1"]({ path: "site" }, f.ctx);
    expect(out).toMatchObject({ path: "site 2", from: "site", files: 2, skipped: 2 });
    expect(f.files.get("site 2/index.html")?.content).toBe("<p>");
    expect(f.files.get("site 2/css/main.css")?.content).toBe("body{}");
    expect(f.dirs.has("site 2/empty")).toBe(true);
    expect([...f.files.keys()].filter((k) => k.startsWith("site 2/") && /env|ssh/.test(k))).toEqual([]);
    expect(f.calls.some((c) => c.op === "read" && /\.env|\.ssh/.test(String(c.args.path)))).toBe(false);
  });

  it("removes a partial copy when a file cannot be copied, and leaves the original alone", async () => {
    const f = fakeCtx({ "site/a.txt": "a", "site/b.txt": "b" });
    failing(f, (cap, op, args) => cap === "host.fs" && op === "read" && String(args.path).endsWith("site/b.txt"));
    await expect(worker["files.copy.v1"]({ path: "site" }, f.ctx)).rejects.toThrow("Files could not finish copying “site”, so the partial copy was removed. Synthetic host failure");
    expect([...f.files.keys()].sort()).toEqual(["site/a.txt", "site/b.txt"]);
    expect(f.dirs.size).toBe(0);
  });

  it("never shows half a folder as its copy: one that is cut short has no name, and what is left of it goes at a later look", async () => {
    const f = fakeCtx({ "site/a.txt": "a", "site/b.txt": "b" });
    const cap = f.ctx.cap.bind(f.ctx);
    let stopped = false;
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op === "read" && String((args as { path?: string }).path).endsWith("site/b.txt")) stopped = true;
      if (stopped) throw new Error("Mini stopped");
      return cap<T>(capability, op, args);
    };
    await expect(worker["files.copy.v1"]({ path: "site" }, f.ctx)).rejects.toThrow();
    f.ctx.cap = cap as typeof f.ctx.cap;
    const names = async () => (await worker["files.list.v1"]({ path: "", includeHidden: true }, f.ctx)).entries.map((e) => e.name).sort();
    // The rest of a call that Mini cut off may still be running, so it is left alone for a while.
    expect(await names()).toEqual([expect.stringMatching(/^\.copying-/), "site"]);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 12 * 60_000);
    expect(await names()).toEqual(["site"]);
    now.mockRestore();
    expect([...f.files.keys()].sort()).toEqual(["site/a.txt", "site/b.txt"]);
    expect([...f.store.keys()].filter((key) => key.startsWith("files:half-done:"))).toEqual([]);
  });
  it("gives up a copy in time to clear up, and is given as long as that by Mini", async () => {
    const f = fakeCtx({ "site/a.txt": "a", "site/b.txt": "b" }), began = Date.now();
    let at = began;
    const now = vi.spyOn(Date, "now").mockImplementation(() => (at += 100_000));
    await expect(worker["files.copy.v1"]({ path: "site" }, f.ctx)).rejects.toThrow("Files could not finish copying “site”, so the partial copy was removed. It took longer than five minutes.");
    now.mockRestore();
    expect([...f.files.keys()].sort()).toEqual(["site/a.txt", "site/b.txt"]);
    expect(manifest.actions.find((action) => action.id === "files.copy.v1")).toMatchObject({ timeoutMs: 300_000 });
  });

  it("refuses a copy that is too large before writing anything", async () => {
    const f = fakeCtx({ "big/video.bin": "x" });
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      const reply = await base<{ entries?: { name: string; size: number }[] }>(capability, op, args);
      if (op === "list") for (const e of reply.entries ?? []) if (e.name === "video.bin") e.size = 11 * 1024 * 1024;
      return reply as T;
    };
    await expect(worker["files.copy.v1"]({ path: "big" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "“video.bin” is larger than 10.0 MB, the most Files can copy. Nothing was copied." });
    expect(f.calls.some((c) => ["create", "mkdir", "read"].includes(c.op))).toBe(false);
  });

  it("moves a file or folder into another folder, keeping both on a name clash", async () => {
    const f = fakeCtx({ "a.txt": "new", "archive/a.txt": "old", "src/lib/x.ts": "x", "archive/keep.txt": "k" });
    await expect(worker["files.move.v1"]({ path: "a.txt", to: "archive" }, f.ctx)).resolves.toMatchObject({ path: "archive/a 2.txt", from: "a.txt" });
    expect(f.files.has("a.txt")).toBe(false);
    expect(f.files.get("archive/a.txt")?.content).toBe("old");
    expect(f.files.get("archive/a 2.txt")?.content).toBe("new");
    await expect(worker["files.move.v1"]({ path: "src/lib", to: "" }, f.ctx)).resolves.toMatchObject({ path: "lib", from: "src/lib" });
    expect(f.files.get("lib/x.ts")?.content).toBe("x");
    expect(f.calls.filter((c) => c.op === "rename").every((c) => c.args.overwrite === undefined)).toBe(true);
  });

  it("picks the next name when something takes the chosen one first", async () => {
    const f = fakeCtx({ "a.txt": "new", "archive/b.txt": "b" });
    const base = f.ctx.cap.bind(f.ctx);
    let raced = false;
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op === "rename" && !raced) { raced = true; f.files.set("archive/a.txt", { content: "someone else", kind: "file", mtime: 9 }); }
      return base<T>(capability, op, args);
    };
    await expect(worker["files.move.v1"]({ path: "a.txt", to: "archive" }, f.ctx)).resolves.toMatchObject({ path: "archive/a 2.txt" });
    expect(f.files.get("archive/a.txt")?.content).toBe("someone else");
    expect(f.files.get("archive/a 2.txt")?.content).toBe("new");
  });

  it("goes on to another name when the disk calls a free-looking one taken", async () => {
    const f = fakeCtx({ "in/a.txt": "x", "b/other.txt": "y" });
    failing(f, (cap, op, args) => cap === "host.fs" && op === "rename" && String((args as { to?: string }).to).endsWith("/b/a.txt"), Object.assign(new Error("something already exists at the destination"), { code: "conflict" }));
    await expect(worker["files.move.v1"]({ path: "in/a.txt", to: "b" }, f.ctx)).resolves.toMatchObject({ path: "b/a 2.txt" });
  });

  it("carries bookmarks and Recent along with a move, and offers one undo that moves it back", async () => {
    const f = fakeCtx({ "src/lib/x.ts": "x", "src/keep.txt": "s", "archive/k.txt": "k" });
    await worker["files.bookmark.add.v1"]({ path: "src/lib" }, f.ctx);
    await worker["files.read.v1"]({ path: "src/lib/x.ts" }, f.ctx);
    const out = await worker["files.move.v1"]({ path: "src/lib", to: "archive" }, f.ctx);
    expect(f.store.get(BOOKMARK_KEY)).toEqual(["archive/lib"]);
    expect((f.store.get(RECENT_KEY) as { path: string }[])[0]?.path).toBe("archive/lib/x.ts");
    expect(out.undo).toEqual({ action: "files.move.v1", input: { path: "archive/lib", to: "src" }, title: "Move “lib” back to “src”" });
    await worker["files.move.v1"](out.undo?.input as { path: string; to: string }, f.ctx);
    expect(f.files.get("src/lib/x.ts")?.content).toBe("x");
  });

  it("gives a file only other capitals in the folder it is in, and no number", async () => {
    const f = fakeCtx({ "in/scan.pdf": "x", "in/other.pdf": "y" });
    f.flags.caseInsensitive = true;
    const out = await worker["files.move.v1"]({ path: "in/scan.pdf", to: "in", name: "Scan" }, f.ctx);
    expect(out).toMatchObject({ path: "in/Scan.pdf", from: "in/scan.pdf", text: "Renamed “scan.pdf” to “Scan.pdf”.", undo: { action: "files.rename.v1", input: { path: "in/Scan.pdf", name: "scan.pdf" } } });
    expect([...f.files.keys()].sort()).toEqual(["in/Scan.pdf", "in/other.pdf"]);
    await expect(worker["files.move.v1"]({ path: "in/Scan.pdf", to: "in", name: "other" }, f.ctx)).resolves.toMatchObject({ path: "in/other 2.pdf" });
  });

  it("lists a bookmark and a recent file once when something takes the name of one that is gone", async () => {
    const f = fakeCtx({ "old/n.md": "old", "new/n.md": "newer" });
    for (const path of ["old", "new"]) {
      await worker["files.bookmark.add.v1"]({ path }, f.ctx);
      await worker["files.read.v1"]({ path: `${path}/n.md` }, f.ctx);
    }
    f.files.delete("old/n.md"); // deleted by another program
    await worker["files.rename.v1"]({ path: "new", name: "old" }, f.ctx);
    expect((await worker["files.bookmark.list.v1"](undefined, f.ctx)).bookmarks).toEqual(["old"]);
    expect(f.store.get(RECENT_KEY)).toMatchObject([{ path: "old/n.md", size: 5 }]);
    expect((f.store.get(RECENT_KEY) as unknown[]).length).toBe(1);
  });

  it("refuses a move or copy that makes no sense, in plain words", async () => {
    const f = fakeCtx({ "a.txt": "a", "src/lib/x.ts": "x", "notes.md": "n" });
    await expect(worker["files.move.v1"]({ path: "a.txt", to: "" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "“a.txt” is already in that folder." });
    await expect(worker["files.move.v1"]({ path: "src", to: "src/lib" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "A folder cannot be moved into itself." });
    await expect(worker["files.copy.v1"]({ path: "src", to: "src/lib" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "A folder cannot be copied into itself." });
    await expect(worker["files.move.v1"]({ path: "a.txt", to: "nowhere" }, f.ctx)).rejects.toMatchObject({ code: "not_found", message: "The folder nowhere does not exist." });
    await expect(worker["files.move.v1"]({ path: "a.txt", to: "notes.md" }, f.ctx)).rejects.toMatchObject({ code: "invalid_input", message: "notes.md is not a folder." });
    await expect(worker["files.move.v1"]({ path: "", to: "src" }, f.ctx)).rejects.toThrow("The workspace folder itself cannot be moved.");
    await expect(worker["files.copy.v1"]({ path: "", to: "src" }, f.ctx)).rejects.toThrow("The workspace folder itself cannot be copied.");
    await expect(worker["files.move.v1"]({ path: "a.txt", to: "../out" }, f.ctx)).rejects.toThrow("This path leaves the active workspace and is blocked.");
    await expect(worker["files.copy.v1"]({ path: "gone.txt" }, f.ctx)).rejects.toMatchObject({ code: "not_found", message: "gone.txt no longer exists." });
    expect([...f.files.keys()].sort()).toEqual(["a.txt", "notes.md", "src/lib/x.ts"]);
  });
});

describe("what the disk refuses is said in words", () => {
  it.each([
    ["file: No space left on device (os error 28)", "There is no space left on the disk."],
    ["files.copy.v1 took longer than 300 s.", "This took too long, so it was stopped before it was done."],
    ["path: Read-only file system (os error 30)", "This disk can only be read, so Files can’t change anything on it."],
    ["the destination is on a different drive; rename needs the same one", "That is on another disk, and Files moves things on one disk only. Copy it there instead."],
    ["file: File name too long (os error 36)", "This name is too long for the disk."],
    ["folder: permission denied by the operating system", "This computer does not let Files do that here."],
    ["path: Input/output error (os error 5)", "The disk did not answer as it should. If it is an external or a network disk, check that it is connected, then try again."],
    ["folder: Stale file handle (os error 116)", "The disk did not answer as it should. If it is an external or a network disk, check that it is connected, then try again."],
    ["file is larger than 10 MB", "file is larger than 10 MB"],
  ])("%s", (said, words) => expect(explain(new Error(said))).toBe(words));
});

describe("the manifest declares the new actions honestly", () => {
  const effect = (id: string) => manifest.actions.find((a) => a.id === id)?.sideEffect;
  it("asks before the one that cannot be taken back", () => {
    expect(effect("files.trash.empty.v1")).toBe("destructive");
    for (const id of ["files.trash.v1", "files.trash.restore.v1", "files.copy.v1", "files.move.v1"]) expect(effect(id), id).toBe("local");
    expect(effect("files.trash.list.v1")).toBe("none");
  });
  it("opens Trash from the command bar without adding a button to the title bar", () => {
    expect(manifest.actions.find((a) => a.id === "files.trash.open.v1")).toMatchObject({ handler: "ui", sideEffect: "none", title: "Open Trash" });
    expect(manifest.topbar.actions).toHaveLength(3);
  });
});
