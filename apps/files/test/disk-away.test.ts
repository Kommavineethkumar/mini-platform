// The disk with the workspace folder on it is not connected: its place is there, and empty. An Undo asked for then must not take
// "nothing is there" for "nothing is left to undo", and forget what it needs once the disk is back.
import { expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type F = ReturnType<typeof fakeCtx>;
const away = (f: F) => {
  const files = new Map(f.files), dirs = new Set(f.dirs);
  f.files.clear(); f.dirs.clear();
  return () => { for (const [path, file] of files) f.files.set(path, file); for (const dir of dirs) f.dirs.add(dir); };
};
const call = (f: F, undo: { action: string; input: object } | undefined) => (worker as unknown as Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>)[undo?.action ?? ""]!(undo?.input, f.ctx);
const REFUSED = { code: "not_found", message: "The workspace folder is empty right now, so nothing was undone. If it is on another disk, connect it and try again." };

it.each([
  ["a tidy", async (f: F) => (await worker["files.tidy.apply.v1"]({ path: "", by: "kind" }, f.ctx)).undo],
  ["files written at once", async (f: F) => (await worker["files.write.many.v1"]({ folder: "Backup", files: [{ name: "x.md", content: "x" }, { name: "y.md", content: "y" }] }, f.ctx)).undo],
  ["what was put back from a kept folder", async (f: F) => {
    const { kept } = await worker["files.folder.checkpoint.create.v1"]({ path: "D" }, f.ctx);
    f.files.set("D/a.md", { content: "changed since", kind: "file", mtime: 200 });
    const { items } = await worker["files.folder.checkpoint.compare.v1"]({ id: kept.id }, f.ctx);
    return (await worker["files.folder.checkpoint.restore.v1"]({ id: kept.id, items }, f.ctx)).undo;
  }],
] as const)("still undoes %s after a try while the disk was away", async (_what, act) => {
  const f = fakeCtx({ "a.png": "p", "b.md": "b", "D/a.md": "a", "D/c.md": "c" }), undo = await act(f), done = [...f.files.keys()].sort(), back = away(f);
  await expect(call(f, undo)).rejects.toMatchObject(REFUSED);
  back();
  expect([...f.files.keys()].sort()).toEqual(done);
  await expect(call(f, undo)).resolves.toMatchObject({ leftCount: 0 });
  await expect(call(f, undo)).rejects.toMatchObject({ code: "not_found" });
});

it("keeps what Trash knows when it is emptied while the disk is away, and clears it when only the Trash folder was deleted", async () => {
  const f = fakeCtx({ "a.md": "a", "b.md": "b" });
  await worker["files.trash.v1"]({ path: "a.md" }, f.ctx);
  const back = away(f), held = async () => (await worker["files.trash.list.v1"](undefined, f.ctx)).items.map((i) => i.from);
  await expect(worker["files.trash.empty.v1"](undefined, f.ctx)).rejects.toMatchObject({ code: "not_found", message: "The workspace folder is empty right now, so Trash was not emptied. If it is on another disk, connect it and try again." });
  expect(await held()).toEqual(["a.md"]);
  back();
  const [item] = (await worker["files.trash.list.v1"](undefined, f.ctx)).items;
  await worker["files.trash.restore.v1"]({ id: item?.id ?? "" }, f.ctx);
  expect(f.files.get("a.md")?.content).toBe("a");
  // Somebody deleted the Trash folder itself: what it held is gone, and the list can be cleared.
  await worker["files.trash.v1"]({ path: "a.md" }, f.ctx);
  for (const path of [...f.files.keys()]) if (path !== "b.md") f.files.delete(path);
  f.dirs.clear();
  await expect(worker["files.trash.empty.v1"](undefined, f.ctx)).resolves.toEqual({ removed: 0 });
  expect(await held()).toEqual([]);
});
