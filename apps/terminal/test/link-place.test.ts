import { describe, expect, it } from "vitest";
import { type FolderStat, WORKSPACE } from "@mini/kit/src/workspacePath";
import { placeElsewhere } from "../src/linkPlace";

const TOP = "/home/pat/shop", FILES = new Set([`${TOP}/web/src/cart.ts`]);
const stat: FolderStat = async (p) => {
  const full = p.replace(WORKSPACE, TOP);
  if (full !== TOP && !full.startsWith(`${TOP}/`)) throw new Error("outside");
  return full === TOP ? { exists: true, kind: "dir", name: "shop" } : { exists: FILES.has(full), kind: "file" };
};
const ask = (path: string, line: number | undefined, cwd: string) => placeElsewhere({ path, line, col: 3 }, `${cwd}/${path}`, cwd, stat);

describe("a printed file and line that is not in the command's folder", () => {
  it("is the file itself when it is there", async () => { expect(await ask("src/cart.ts", 4, `${TOP}/web`)).toBeNull(); });
  it("is looked for in the packages when it is not, by what was printed", async () => {
    expect(await ask("src/cart.ts", 4, TOP)).toEqual({ intent: "open.places", data: { text: "src/cart.ts:4:3", cwd: TOP } });
  });
  it("stays as it was for a full path, a path with no line, one that says its folder, and outside the workspace folder", async () => {
    for (const [path, line, cwd] of [["/x/src/cart.ts", 4, TOP], ["src/cart.ts", undefined, TOP], ["../src/cart.ts", 4, TOP], ["src/cart.ts", 4, "/etc"]] as const) expect(await ask(path, line, cwd)).toBeNull();
  });
});
