import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { rankFiles, fuzzy } from "../src/fuzzy";
import { basename, dirname, extname, join, langOf, looksBinary, relPath, toHostPath } from "../src/paths";
import { isNoWorkspace } from "../src/files";
import worker from "../src/worker";

describe("paths", () => {
  it("normalises workspace-relative paths", () => {
    expect(relPath("src/lib.rs")).toBe("src/lib.rs");
    expect(relPath("./src//lib.rs")).toBe("src/lib.rs");
    expect(relPath("${workspace}/src/lib.rs")).toBe("src/lib.rs");
    expect(relPath("/src/lib.rs")).toBe("src/lib.rs");
    expect(relPath("src\\lib.rs")).toBe("src/lib.rs");
    expect(relPath("")).toBe("");
    expect(relPath("${workspace}")).toBe("");
  });
  it("refuses escapes", () => {
    for (const bad of ["../x", "a/../../x", "${workspace}/../x", "C:\\Windows", "a\0b"]) expect(() => relPath(bad), bad).toThrow();
    expect(() => relPath(5)).toThrow(/string/);
  });
  it("host paths and helpers", () => {
    expect(toHostPath("a/b.ts")).toBe("${workspace}/a/b.ts");
    expect(toHostPath("")).toBe("${workspace}");
    expect(join("", "a")).toBe("a"); expect(join("a", "b")).toBe("a/b");
    expect(dirname("a/b/c.ts")).toBe("a/b"); expect(dirname("c.ts")).toBe("");
    expect(basename("a/b/c.ts")).toBe("c.ts");
    expect(extname("Makefile")).toBe(""); expect(extname(".gitignore")).toBe(""); expect(extname("a.TS")).toBe("ts");
  });
  it("picks languages by extension", () => {
    expect(["a.rs", "b.tsx", "c.json", "d.md", "e.css", "f.html", "g.mjs", "h.txt"].map(langOf)).toEqual(["rust", "tsx", "json", "markdown", "css", "html", "javascript", null]);
  });
  it("detects binary content", () => { expect(looksBinary("abc\0def")).toBe(true); expect(looksBinary("plain text é")).toBe(false); });
});

describe("fuzzy quick open", () => {
  const files = ["crates/mini-host/manifest.rs", "apps/counter/manifest.json", "crates/mini-sdk/manifest.schema.json", "src/main.rs", "crates/mini-host/src/lib.rs", "README.md", "docs/manifesto.md", "ui/shell/src/App.tsx"];
  it("ranks basename matches first", () => {
    const top = rankFiles(files, "manif", 4).map((m) => m.path);
    expect(top).toEqual(expect.arrayContaining(["crates/mini-host/manifest.rs", "apps/counter/manifest.json", "crates/mini-sdk/manifest.schema.json"]));
    expect(rankFiles(files, "lib")[0]!.path).toBe("crates/mini-host/src/lib.rs");
    expect(rankFiles(files, "readme")[0]!.path).toBe("README.md");
    expect(rankFiles(files, "app")[0]!.path).toBe("ui/shell/src/App.tsx");
  });
  it("matches subsequences and path fragments, rejects non-matches", () => {
    expect(rankFiles(files, "mhl").map((m) => m.path)).toContain("crates/mini-host/src/lib.rs");
    expect(rankFiles(files, "zzz")).toEqual([]);
    expect(fuzzy("", "a")?.score).toBe(0);
  });
  it("an exact file name beats partial ones, and positions point at the matched letters", () => {
    expect(rankFiles(["a/main.rs", "a/domain.rs", "b/main.rs.bak"], "main.rs")[0]!.path).toBe("a/main.rs");
    const m = fuzzy("lib", "src/lib.rs")!;
    expect(m.positions.map((i) => "src/lib.rs"[i]).join("")).toBe("lib");
  });
  it("is case-insensitive and honours the limit", () => {
    expect(rankFiles(files, "APP", 1)).toHaveLength(1);
    expect(rankFiles(files, "READ")[0]!.path).toBe("README.md");
  });
});

describe("no-workspace detection", () => {
  it("recognises the host's way of saying there is no folder", () => {
    expect(isNoWorkspace({ code: "invalid_input", message: "no workspace folder", detail: undefined })).toBe(true);
    expect(isNoWorkspace({ code: "not_found", message: "The workspace has no folder" })).toBe(true);
    expect(isNoWorkspace({ code: "internal", message: "x", detail: { reason: "no_workspace_folder" } })).toBe(true);
    expect(isNoWorkspace({ code: "forbidden", message: "nope" })).toBe(false);
    expect(isNoWorkspace({ code: "forbidden", message: "no folder is available for this app (the workspace has no folder, or the granted folders do not exist)" })).toBe(true);
  });
});

function ctxWith(files: Record<string, string>) {
  const calls: { op: string; args: any }[] = [];
  const ctx = {
    log: () => {},
    cap: async (cap: string, op: string, args: any) => {
      calls.push({ op, args });
      if (cap !== "host.fs") throw new Error("undeclared");
      const rel = String(args.path).replace("${workspace}/", "");
      if (op === "stat") { if (rel in files) return { kind: "file", size: files[rel]!.length }; if (rel === "dir") return { kind: "dir", size: 0 }; throw Object.assign(new Error("not found"), { code: "not_found" }); }
      if (op === "read") return { content: files[rel] };
      if (op === "write") { files[rel] = args.content; return {}; }
      throw new Error("op " + op);
    },
  } as unknown as WorkerCtx;
  return { ctx, calls, files };
}

describe("editor worker", () => {
  it("matches the manifest", () => {
    expect(Object.keys(worker).sort()).toEqual(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort());
    expect(manifest.actions.find((a) => a.id === "editor.write.v1")!.sideEffect).toBe("local");
    expect(manifest.actions.find((a) => a.id === "editor.read.v1")!.sideEffect).toBe("none");
    expect(manifest.actions.find((a) => a.id === "editor.open.v1")!.handler).toBe("ui");
    expect(manifest.capabilities).toEqual([{ id: "host.fs", roots: ["${workspace}"], mode: "rw", reason: expect.any(String) }, { id: "actions.invoke", reason: expect.any(String) }, { id: "storage.kv", reason: expect.any(String) }]);
  });
  it("reads relative paths through host.fs with the workspace placeholder", async () => {
    const { ctx, calls } = ctxWith({ "src/a.ts": "export {}" });
    expect(await worker["editor.read.v1"]({ path: "src/a.ts" }, ctx)).toEqual({ path: "src/a.ts", content: "export {}", size: 9 });
    expect(calls.map((c) => [c.op, c.args.path])).toEqual([["stat", "${workspace}/src/a.ts"], ["read", "${workspace}/src/a.ts"]]);
  });
  it("refuses folders, oversized files, escapes and the root", async () => {
    const { ctx } = ctxWith({ "big.txt": "x".repeat(50) });
    await expect(worker["editor.read.v1"]({ path: "dir" }, ctx)).rejects.toThrow(/folder/);
    await expect(worker["editor.read.v1"]({ path: "big.txt", maxBytes: 10 }, ctx)).rejects.toThrow(/limit is 10/);
    await expect(worker["editor.read.v1"]({ path: "../etc/passwd" }, ctx)).rejects.toThrow(/inside the workspace/);
    await expect(worker["editor.read.v1"]({ path: "" }, ctx)).rejects.toThrow(/file/);
    await expect(worker["editor.write.v1"]({ path: "../x", content: "" }, ctx)).rejects.toThrow(/inside the workspace/);
  });
  it("writes files and reports bytes (UTF-8)", async () => {
    const { ctx, files, calls } = ctxWith({});
    expect(await worker["editor.write.v1"]({ path: "notes/é.md", content: "héllo", createDirs: true }, ctx)).toEqual({ path: "notes/é.md", bytes: 6 });
    expect(files["notes/é.md"]).toBe("héllo");
    expect(calls[0]!.args).toEqual({ path: "${workspace}/notes/é.md", content: "héllo", createDirs: true });
    await expect(worker["editor.write.v1"]({ path: "a", content: 5 as any }, ctx)).rejects.toThrow(/content/);
  });
});
