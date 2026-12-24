import { beforeEach, expect, it, vi } from "vitest";

const fs = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs, cap: vi.fn() } }));
import { indexFiles } from "../src/files";

const dir = (name: string) => ({ name, kind: "dir", size: 0, mtime: 0 }), file = (name: string) => ({ name, kind: "file", size: 1, mtime: 0 });
const mods = Array.from({ length: 20 }, (_, i) => `mod${String(i).padStart(2, "0")}`);
let busy = 0, most = 0, broken = "";
beforeEach(() => {
  busy = most = 0; broken = "";
  fs.list.mockReset().mockImplementation(async (path: string) => {
    busy++; most = Math.max(most, busy);
    // The later folders answer first.
    await new Promise((done) => setTimeout(done, 20 - (Number(/mod(\d+)/.exec(path)?.[1]) || 0)));
    busy--;
    if (broken && path.includes(broken)) throw Object.assign(new Error("no"), { code: "forbidden" });
    return path.includes("mod") ? [file("a.ts"), file("b.ts")] : [...mods.map(dir), dir("node_modules"), file("top.ts")];
  });
});

it("reads several folders at once, and finds the same files as one by one", async () => {
  const all = await indexFiles(() => true);
  expect(all.files).toEqual([...mods.flatMap((m) => [`${m}/a.ts`, `${m}/b.ts`]), "top.ts"]);
  expect(all.truncated).toBe(false);
  expect(most).toBeGreaterThan(4);
  expect(most).toBeLessThanOrEqual(8);
});

it("stops at the limit with the folders that come first, however they answer", async () => {
  expect(await indexFiles(() => true, 4)).toEqual({ files: ["top.ts", "mod00/a.ts", "mod00/b.ts", "mod01/a.ts"], truncated: true });
});

it("leaves out a folder it can't read, and says when the workspace itself can't be", async () => {
  broken = "mod03";
  expect((await indexFiles(() => true)).files).toHaveLength(39);
  fs.list.mockRejectedValue(new Error("gone"));
  await expect(indexFiles(() => true)).rejects.toThrow("gone");
});
