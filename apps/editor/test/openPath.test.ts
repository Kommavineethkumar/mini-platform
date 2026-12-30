import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { fileToOpen, openPath } from "../src/openPath";
import { relPath, WORKSPACE } from "../src/paths";
import worker from "../src/worker";

const ROOT = "/home/ada/mini";
/** A host whose workspace folder is ROOT: it answers for what is in there and refuses the rest, as host.fs does. */
function host(files: Record<string, string>) {
  const rel = (p: string): string => {
    if (p === WORKSPACE || p === ROOT) return "";
    if (p.startsWith(`${WORKSPACE}/`)) return p.slice(WORKSPACE.length + 1);
    if (p.startsWith(`${ROOT}/`)) return p.slice(ROOT.length + 1);
    throw Object.assign(new Error("that path is outside the folders this app may use"), { code: "forbidden" });
  };
  const stat = async (p: string) => {
    const r = rel(p), text = files[r];
    if (text !== undefined) return { exists: true, kind: "file", name: r.split("/").pop() ?? "", size: text.length, mtime: 1 };
    if (r === "" || Object.keys(files).some((f) => f.startsWith(`${r}/`))) return { exists: true, kind: "dir", name: r.split("/").pop() || "mini", size: 0, mtime: 1 };
    return { exists: false };
  };
  return { files, rel, stat };
}

describe("which file a path names", () => {
  const { stat } = host({ "src/a.ts": "a", "home/x/b.ts": "b" });
  it("finds a file by its full path, by the workspace folder and by a plain path", async () => {
    for (const p of [`${ROOT}/src/a.ts`, `${WORKSPACE}/src/a.ts`, "src/a.ts"]) expect(await openPath(p, stat)).toBe("src/a.ts");
  });
  it("still reads a leading slash as the workspace folder when there is such a file", async () => {
    expect(await openPath("/src/a.ts", stat)).toBe("src/a.ts");
    expect(await openPath("/home/x/b.ts", stat)).toBe("home/x/b.ts");
  });
  it("gives a file that is gone from the folder its own path, so the message names the right one", async () => {
    expect(await openPath(`${ROOT}/src/gone.ts`, stat)).toBe("src/gone.ts");
  });
  it("says in plain words that a file is somewhere else", async () => {
    await expect(openPath("/etc/hosts", stat)).rejects.toThrow("hosts is not in your workspace folder, so the Editor can't open it.");
    await expect(openPath("C:\\work\\a.ts", stat)).rejects.toThrow("a.ts is not in your workspace folder, so the Editor can't open it.");
    await expect(openPath(`${ROOT}/../other/a.ts`, stat)).rejects.toThrow("not in your workspace folder");
  });
});

it("reads the line and column of an open.file hand-off", () => {
  expect(fileToOpen({ path: "/w/a.ts", mime: "text/plain", page: { line: 3, column: 5 } })).toEqual({ path: "/w/a.ts", line: 3, column: 5 });
  expect(fileToOpen({ path: "/w/a.ts" })).toEqual({ path: "/w/a.ts" });
  expect(fileToOpen({ path: "/w/a.ts", page: 4 })).toEqual({ path: "/w/a.ts" });
});

describe("the Editor's actions take a full path inside the workspace folder", () => {
  const ctxFor = (files: Record<string, string>) => {
    const h = host(files);
    const cap = async (cap: string, op: string, args: { path: string; content?: string }) => {
      if (cap !== "host.fs") return { value: null, swapped: true };
      if (op === "stat") return h.stat(args.path);
      if (op === "read") return { content: files[h.rel(args.path)] };
      if (op === "write") { files[h.rel(args.path)] = String(args.content); return {}; }
      throw new Error(`unexpected ${op}`);
    };
    return { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" }, context: { workspace: "w" }, settings: {}, log: () => {}, cap } as unknown as WorkerCtx;
  };
  it("reads that file, and writes it instead of a copy of its folders in the workspace", async () => {
    const files: Record<string, string> = { "src/a.ts": "old" };
    const ctx = ctxFor(files);
    expect(await worker["editor.read.v1"]({ path: `${ROOT}/src/a.ts` }, ctx)).toMatchObject({ path: "src/a.ts", content: "old" });
    expect(await worker["editor.write.v1"]({ path: `${ROOT}/src/a.ts`, content: "new" }, ctx)).toMatchObject({ path: "src/a.ts" });
    expect(await worker["editor.write.v1"]({ path: `${ROOT}/src/b.ts`, content: "b" }, ctx)).toMatchObject({ path: "src/b.ts" });
    expect(files).toEqual({ "src/a.ts": "new", "src/b.ts": "b" });
  });
  it("keeps a leading slash meaning the workspace folder", async () => {
    const files: Record<string, string> = {};
    await worker["editor.write.v1"]({ path: "/src/c.ts", content: "c" }, ctxFor(files));
    expect(files).toEqual({ "src/c.ts": "c" });
  });
  it("tells a name with a space at its end from the one without, and takes any other for a slip", async () => {
    const files: Record<string, string> = { "a.txt": "plain", "a.txt ": "spaced" }, ctx = ctxFor(files);
    await worker["editor.write.v1"]({ path: "a.txt ", content: "new" }, ctx);
    await worker["editor.write.v1"]({ path: " b.txt\n", content: "b" }, ctx);
    expect(files).toEqual({ "a.txt": "plain", "a.txt ": "new", "b.txt": "b" });
  });
  it("takes a backslash for a letter of the name where the folder has such a file, and else for what Windows writes between folders", async () => {
    const files: Record<string, string> = { "src/a.ts": "folder", "src\\a.ts": "name", "src/b.ts": "b" }, ctx = ctxFor(files);
    expect(await worker["editor.read.v1"]({ path: "src\\a.ts" }, ctx)).toMatchObject({ content: "name" });
    expect(await worker["editor.read.v1"]({ path: `${ROOT}/src\\a.ts` }, ctx)).toMatchObject({ content: "name" });
    expect(await worker["editor.read.v1"]({ path: "src\\b.ts" }, ctx)).toMatchObject({ path: "src/b.ts", content: "b" });
    expect([relPath("src\\a.ts", true), relPath("src\\a.ts")]).toEqual(["src\\a.ts", "src/a.ts"]);
  });
  it("never lets a path leave the workspace folder", async () => {
    const files: Record<string, string> = { "src/a.ts": "a" };
    const ctx = ctxFor(files);
    for (const path of [`${ROOT}/../other/a.ts`, `${ROOT}/src/../../x`, "../x", `${WORKSPACE}/../x`]) await expect(worker["editor.write.v1"]({ path, content: "x" }, ctx)).rejects.toThrow('no ".."');
    await expect(worker["editor.write.v1"]({ path: ROOT, content: "x" }, ctx)).rejects.toThrow("not the workspace root");
    await expect(worker["editor.read.v1"]({ path: "C:\\Windows\\a.ts" }, ctx)).rejects.toThrow("not a drive path");
    expect(files).toEqual({ "src/a.ts": "a" });
  });
});

it("is offered for text and code, never for PDFs, pictures or sound", () => {
  expect(checkManifest(manifest)).toEqual([]);
  const def = manifest.intents.find((i) => i.intent === "open.file") as { title: string; view: string; types: string[]; extensions: string[] };
  expect(def).toMatchObject({ title: "Open in Editor", view: "main" });
  // The host refuses a manifest with more than 32 of either (crates/mini-contract validate_intents).
  expect(def.types.length).toBeLessThanOrEqual(32);
  expect(def.extensions.length).toBeLessThanOrEqual(32);
  expect(def.types).toContain("text/*");
  expect(def.types).toContain("application/json");
  for (const ext of ["ts", "tsx", "go", "vue", "lock"]) expect(def.extensions).toContain(ext);
  for (const bad of ["pdf", "png", "jpg", "svg", "mp4", "mp3", "zip"]) expect(def.extensions).not.toContain(bad);
  expect(def.types.filter((t) => /pdf|image|audio|video|octet|zip/.test(t) || t === "*/*")).toEqual([]);
});
