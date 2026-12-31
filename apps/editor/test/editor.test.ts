import { SERVERS } from "../src/code/servers";
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { rankFiles, fuzzy } from "../src/fuzzy";
import { basename, dirname, extname, join, langOf, looksBinary, relPath, toHostPath, WORKSPACE } from "../src/paths";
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
    expect(["a.rs", "b.tsx", "c.json", "d.md", "e.css", "f.html", "g.mjs", "h.txt"].map((n) => langOf(n))).toEqual(["rust", "tsx", "json", "markdown", "css", "html", "javascript", null]);
  });
  it("detects binary content", () => { expect(looksBinary("abc\0def")).toBe(true); expect(looksBinary("plain text é")).toBe(false); });
});

describe("fuzzy quick open", () => {
  const files = ["crates/mini-host/manifest.rs", "apps/counter/manifest.json", "crates/mini-sdk/manifest.schema.json", "src/main.rs", "crates/mini-host/src/lib.rs", "README.md", "docs/manifesto.md", "ui/shell/src/App.tsx"];
  it("ranks basename matches first", () => {
    const top = rankFiles(files, "manif", 4).map((m) => m.path);
    expect(top).toEqual(expect.arrayContaining(["crates/mini-host/manifest.rs", "apps/counter/manifest.json", "crates/mini-sdk/manifest.schema.json"]));
    expect(rankFiles(files, "lib")[0].path).toBe("crates/mini-host/src/lib.rs");
    expect(rankFiles(files, "readme")[0].path).toBe("README.md");
    expect(rankFiles(files, "app")[0].path).toBe("ui/shell/src/App.tsx");
  });
  it("matches subsequences and path fragments, rejects non-matches", () => {
    expect(rankFiles(files, "mhl").map((m) => m.path)).toContain("crates/mini-host/src/lib.rs");
    expect(rankFiles(files, "zzz")).toEqual([]);
    expect(fuzzy("", "a")?.score).toBe(0);
  });
  it("an exact file name beats partial ones, and positions point at the matched letters", () => {
    expect(rankFiles(["a/main.rs", "a/domain.rs", "b/main.rs.bak"], "main.rs")[0].path).toBe("a/main.rs");
    const m = fuzzy("lib", "src/lib.rs")!;
    expect(m.positions.map((i) => "src/lib.rs"[i]).join("")).toBe("lib");
  });
  it("positions stay on the matched letters after a letter whose lowercase is longer (İ)", () => {
    const path = "docs/İstanbul notes.md";
    const m = fuzzy("notes", path);
    expect(m?.positions.map((i) => path[i]).join("")).toBe("notes");
    expect(fuzzy("md", "İ.md")?.positions).toEqual([2, 3]);
  });
  it("words with a space between them are each looked for, in any order; a name that holds the space still comes first", () => {
    const list = ["test/search.test.ts", "lib/search.ts", "src/search.ts", "docs/test search.md"];
    expect(rankFiles(list, "test search").map((m) => m.path)).toEqual(["docs/test search.md", "test/search.test.ts"]);
    expect(rankFiles(list, "search src")[0]?.path).toBe("src/search.ts");
    expect(rankFiles(list, "search src")[0]?.positions.map((i) => "src/search.ts"[i]).join("")).toBe("srcsearch");
    expect(rankFiles(list, "search zzz")).toEqual([]);
  });
  it("is case-insensitive and honours the limit", () => {
    expect(rankFiles(files, "APP", 1)).toHaveLength(1);
    expect(rankFiles(files, "READ")[0].path).toBe("README.md");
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
      const rel = String(args.path).replace(`${WORKSPACE}/`, "");
      if (op === "stat") { if (rel in files) return { kind: "file", size: files[rel].length }; if (rel === "dir") return { kind: "dir", size: 0 }; throw Object.assign(new Error("not found"), { code: "not_found" }); }
      if (op === "read") return { content: files[rel] };
      if (op === "write") { files[rel] = args.content; return {}; }
      throw new Error(`op ${op}`);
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
    expect(manifest.capabilities).toEqual([{ id: "host.fs", roots: ["${workspace}"], mode: "rw", reason: expect.any(String) }, { id: "host.git", roots: ["${workspace}"], mode: "rw", reason: expect.any(String) }, { id: "model", reason: expect.stringMatching(/nothing in your file changes until you press Keep/) }, { id: "actions.invoke", reason: expect.any(String) }, { id: "storage.kv", reason: expect.any(String) }, { id: "shell.views", reason: expect.any(String) }, { id: "host.service", commands: SERVERS.flatMap((x) => x.commands.map((c) => c.command)), reason: expect.any(String) }, { id: "shell.sidebar", reason: expect.any(String), privacy: "private" }]);
  });
  it("reads relative paths through host.fs with the workspace placeholder", async () => {
    const { ctx, calls } = ctxWith({ "src/a.ts": "export {}" });
    expect(await worker["editor.read.v1"]({ path: "src/a.ts" }, ctx)).toEqual({ path: "src/a.ts", content: "export {}", size: 9, sha256: "f4c5cf9bb78e85f15dc27180260637cf24b2a24bc39e0788783a3accc4dde614" });
    expect(calls.map((c) => [c.op, c.args.path])).toEqual([["stat", `${WORKSPACE}/src/a.ts`], ["read", `${WORKSPACE}/src/a.ts`]]);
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
    expect(calls[0].args).toEqual({ path: `${WORKSPACE}/notes/é.md`, content: "héllo", createDirs: true });
    await expect(worker["editor.write.v1"]({ path: "a", content: 5 as never }, ctx)).rejects.toThrow(/content/);
  });
});

describe("editor.files.recent.v1 (workspace search)", () => {
  /** Each workspace has its own kv, scoped by the calling workspace the way the host scopes storage.kv. */
  function recentCtx(workspace: string, kv: Record<string, Record<string, unknown>>, files: Record<string, string> = {}, fsErr?: string) {
    const keys: string[] = [];
    const ctx = {
      context: { workspace },
      log: () => {},
      cap: async (cap: string, op: string, args: any) => {
        if (cap === "storage.kv" && op === "get") { keys.push(args.key); return { value: kv[workspace]?.[args.key] ?? null }; }
        if (cap === "host.fs" && op === "stat") {
          if (fsErr) throw Object.assign(new Error("denied"), { code: fsErr });
          const rel = String(args.path).replace(`${WORKSPACE}/`, "");
          if (rel in files) return { kind: "file", size: 1 };
          throw Object.assign(new Error("not found"), { code: "not_found" });
        }
        throw new Error(`unexpected ${cap}.${op}`);
      },
    } as unknown as WorkerCtx;
    return { ctx, keys };
  }
  const kv = {
    "ws-a": { "mini.editor.open.v1:ws-a": { paths: ["src/a.ts", "README.md", "draft:1"], active: "README.md", line: 7, column: 2 } },
    "ws-b": { "mini.editor.open.v1:ws-b": { paths: ["README.md"], active: null } },
  };

  it("is a read-only worker action", () => {
    expect(manifest.actions.find((a) => a.id === "editor.files.recent.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
  it("lists only the calling workspace's remembered files, the one in front first, never drafts", async () => {
    const a = recentCtx("ws-a", kv);
    expect(await worker["editor.files.recent.v1"](undefined, a.ctx)).toEqual({ workspace: "ws-a", files: [{ path: "README.md", active: true, line: 7 }, { path: "src/a.ts" }] });
    expect(a.keys).toEqual(["mini.editor.open.v1:ws-a"]);
    expect(await worker["editor.files.recent.v1"]({}, recentCtx("ws-b", kv).ctx)).toEqual({ workspace: "ws-b", files: [{ path: "README.md" }] });
    expect(await worker["editor.files.recent.v1"]({}, recentCtx("ws-c", kv).ctx)).toEqual({ workspace: "ws-c", files: [] });
  });
  it("with a path, says whether that file still exists (a moved file is false; other errors are not an answer)", async () => {
    const { ctx } = recentCtx("ws-a", kv, { "src/a.ts": "x" });
    expect(await worker["editor.files.recent.v1"]({ path: "src/a.ts" }, ctx)).toEqual({ workspace: "ws-a", files: [{ path: "src/a.ts", exists: true }] });
    expect(await worker["editor.files.recent.v1"]({ path: "src/moved.ts" }, ctx)).toEqual({ workspace: "ws-a", files: [{ path: "src/moved.ts", exists: false }] });
    await expect(worker["editor.files.recent.v1"]({ path: "../x" }, ctx)).rejects.toThrow(/inside the workspace/);
    await expect(worker["editor.files.recent.v1"]({ path: "a" }, recentCtx("ws-a", kv, {}, "forbidden").ctx)).rejects.toThrow(/denied/);
  });
});
