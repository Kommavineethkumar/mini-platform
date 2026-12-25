import { describe, expect, it } from "vitest";
import { WORKSPACE, hostFolder, insideWorkspace, isFullPath, type FolderStat } from "./workspacePath";

/** A host that answers for `root` and what is in it, and refuses the rest, as `host.fs/stat` does. */
const host = (root: string, asked: string[] = []): FolderStat => async (p) => {
  asked.push(p);
  const windows = root.includes("\\"), sep = windows ? "\\" : "/";
  const at = p === WORKSPACE ? root : p;
  const [a, b] = windows ? [at.toLowerCase(), root.toLowerCase()] : [at, root];
  if (a !== b && !a.startsWith(`${b}${sep}`)) throw Object.assign(new Error("that path is outside the folders this app may use"), { code: "forbidden" });
  return { exists: true, kind: "dir", name: at.split(sep).pop() ?? "" };
};

describe("a file named by its full path", () => {
  it("is found inside the workspace folder, whether it exists yet or not", async () => {
    expect(await insideWorkspace("/home/ada/mini/src/new.ts", host("/home/ada/mini"))).toBe("src/new.ts");
    expect(await insideWorkspace("/home/ada/mini//./src/a.ts", host("/home/ada/mini"))).toBe("src/a.ts");
    expect(await insideWorkspace("/home/ada/mini/", host("/home/ada/mini"))).toBe("");
  });
  it("takes the workspace folder, not a folder of the same name above or inside it", async () => {
    expect(await insideWorkspace("/home/mini/work/mini/apps/mini/a.ts", host("/home/mini/work/mini"))).toBe("apps/mini/a.ts");
  });
  it("is null outside the workspace folder, also in a folder that only shares its name", async () => {
    expect(await insideWorkspace("/tmp/other/a.ts", host("/home/ada/mini"))).toBeNull();
    expect(await insideWorkspace("/tmp/mini/a.ts", host("/home/ada/mini"))).toBeNull();
    expect(await insideWorkspace("/src/a.ts", host("/home/ada/mini"))).toBeNull();
  });
  it("never follows .. out of the folder, and asks nothing about it", async () => {
    const asked: string[] = [];
    expect(await insideWorkspace("/home/ada/mini/../secret/a.ts", host("/home/ada/mini", asked))).toBeNull();
    expect(asked).toEqual([]);
  });
  it("reads Windows paths in either slash and any letter case, and shares", async () => {
    expect(await insideWorkspace("c:\\users\\pat\\mini\\Src\\a.ts", host("C:\\Users\\Pat\\Mini"))).toBe("Src/a.ts");
    expect(await insideWorkspace("/C:/Users/Pat/Mini/a.ts", host("C:\\Users\\Pat\\Mini"))).toBe("a.ts");
    expect(await insideWorkspace("\\\\nas\\work\\Mini\\a.ts", host("\\\\nas\\work\\Mini"))).toBe("a.ts");
  });
  it("is null when the workspace has no folder", async () => {
    expect(await insideWorkspace("/home/ada/mini/a.ts", async () => { throw new Error("no folder is available"); })).toBeNull();
  });
  it("tells a full path from one inside the workspace", () => {
    expect(["/a", "C:\\a", "\\\\nas\\a"].map(isFullPath)).toEqual([true, true, true]);
    expect(["src/a.ts", `${WORKSPACE}/a`, "~/a"].map(isFullPath)).toEqual([false, false, false]);
  });
  it("puts a folder written from the workspace folder where the host finds it, and leaves the others as they are", () => {
    expect(["shop", "a/b"].map(hostFolder)).toEqual([`${WORKSPACE}/shop`, `${WORKSPACE}/a/b`]);
    for (const p of [WORKSPACE, `${WORKSPACE}/a`, "~", "~/a", "/a", "C:\\a", "\\\\nas\\a"]) expect(hostFolder(p)).toBe(p);
  });
});
