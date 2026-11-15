import { describe, expect, it } from "vitest";
import { checkGit, listFiles, workspaceOver } from "../src/workspace";

describe("git is read only", () => {
  it("allows history commands and their usual flags", () => {
    for (const a of [["log", "--pretty=format:%H", "-n", "5"], ["diff", "-p", "HEAD~1"], ["status", "--short"], ["ls-files"], ["show", "HEAD:README.md"]]) expect(() => checkGit(a)).not.toThrow();
  });
  it("refuses commands that run programs or write files", () => {
    for (const a of [["-c", "alias.x=!sh -c id", "x"], ["config", "alias.x", "!id"], ["log", "--output=/tmp/x"], ["diff", "--ext-diff"], ["checkout", "main"], ["log", "-c", "x"], []]) {
      expect(() => checkGit(a), a.join(" ")).toThrow();
    }
  });
  it("is enforced by the workspace adapter before any process starts", async () => {
    const ws = workspaceOver(async () => { throw new Error("must not be called"); });
    await expect(ws.git(["-c", "alias.x=!id", "x"])).rejects.toThrow(/only reads history/);
  });
});

describe("workspace paths", () => {
  it("refuses .. and lists files without build folders", async () => {
    const calls: unknown[] = [];
    const ws = workspaceOver(async (_c, _o, a) => { calls.push(a); return { entries: [{ name: "src", kind: "dir" }, { name: "node_modules", kind: "dir" }, { name: "a.ts", kind: "file", size: 3 }] } as never; });
    await expect(ws.read("../etc/passwd")).rejects.toThrow(/inside the workspace/);
    expect((await listFiles(ws, 10, 1)).files.map((f) => f.path)).toEqual(["a.ts", "src/a.ts"]);
    expect(calls).toContainEqual({ path: "${workspace}/src" });
    expect(calls).not.toContainEqual({ path: "${workspace}/node_modules" });
  });
});
