import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { WALK, isNoWorkspaceError, projectWidget, scanChanged, type FsListEntry } from "../src/widgets";
import { WORKSPACE } from "../src/paths";

// Noon on the machine's own clock: "today" is the local day.
const NOW = new Date(2027, 0, 15, 12).getTime();
const H = 3600_000;
const valid = (d: unknown) => expect(checkWidgetData(d)).toBeNull();
const rec = (d: unknown) => d as Record<string, any>;
const f = (name: string, mtime: number | null = NOW - H): FsListEntry => ({ name, kind: "file", size: 1, mtime });
const d = (name: string): FsListEntry => ({ name, kind: "dir", size: 0, mtime: NOW });

/** A fake workspace: folder path ("" = root) -> entries. */
const tree = (t: Record<string, FsListEntry[]>) => async (dir: string) => { if (!(dir in t)) throw Object.assign(new Error("folder not found"), { code: "not_found" }); return t[dir]; };

describe("scanChanged", () => {
  it("walks the folders, skips ignored and hidden ones, and keeps each file's time", async () => {
    const r = await scanChanged(tree({ "": [f("a.ts", 5), d("src"), d("node_modules"), d(".git"), d(".idea"), d("target"), f(".DS_Store", 9), f("nomtime", null)], src: [f("b.ts", 7), d("deep")], "src/deep": [f("c.md", 3)], node_modules: [f("x.js")] }));
    expect(r.files.map((x) => `${x.path}:${x.mtime}`).sort()).toEqual(["a.ts:5", "src/b.ts:7", "src/deep/c.md:3"]);
    expect(r.truncated).toBe(false);
  });
  it("bounds the number of folders, entries and depth, and says so", async () => {
    const wide: Record<string, FsListEntry[]> = { "": Array.from({ length: 200 }, (_, i) => d(`d${i}`)) };
    for (let i = 0; i < 200; i++) wide[`d${i}`] = [f("a")];
    let calls = 0;
    const r = await scanChanged(async (dir) => { calls++; return wide[dir] ?? []; });
    expect(calls).toBeLessThanOrEqual(WALK.dirs);
    expect(r.truncated).toBe(true);
    const many = await scanChanged(async () => Array.from({ length: WALK.entries + 50 }, (_, i) => f(`f${i}`)));
    expect(many.files.length).toBeLessThanOrEqual(WALK.entries);
    expect(many.truncated).toBe(true);
    const chain: Record<string, FsListEntry[]> = {};
    let p = "";
    for (let i = 0; i < 12; i++) { chain[p] = [d("x"), f("f")]; p = p ? `${p}/x` : "x"; }
    chain[p] = [f("end")];
    const deep = await scanChanged(tree(chain));
    expect(deep.truncated).toBe(true);
  });
  it("ignores an unreadable subfolder but not an unreadable root, and tolerates odd entries", async () => {
    const r = await scanChanged(tree({ "": [d("gone"), f("a", 1), null as any, { name: "", kind: "file" } as unknown, { name: 5 } as unknown] }));
    expect(r.files).toEqual([{ path: "a", mtime: 1 }]);
    await expect(scanChanged(tree({}))).rejects.toThrow(/not found/);
  });
});

describe("projectWidget", () => {
  it("says there is no workspace folder", () => {
    const w = rec(projectWidget({ files: [], noWorkspace: true, now: NOW }));
    valid(w);
    expect(w.kind).toBe("empty");
    expect(w.glance.text).toBe("No folder");
  });
  it("says the folder is empty", () => {
    const w = rec(projectWidget({ name: "proj", files: [], now: NOW }));
    valid(w);
    expect(w).toMatchObject({ kind: "empty", title: "proj" });
  });
  it("lists the newest files first with their folder, counts what changed in the last day, and opens them in the Editor", () => {
    const w = rec(projectWidget({ name: "proj", now: NOW, files: [{ path: "old.json", mtime: NOW - 3 * 24 * H }, { path: "src/a.ts", mtime: NOW - H }, { path: "README.md", mtime: NOW - 2 * H }, { path: "x/y/z.rs", mtime: NOW - 30 * H }] }));
    valid(w);
    expect(w.title).toBe("proj");
    expect([w.value, w.subtitle]).toEqual([2, "changed today"]);
    expect(w.items.map((i: any) => i.title)).toEqual(["a.ts", "README.md", "z.rs", "old.json"]);
    expect(w.items[0]).toMatchObject({ subtitle: "src", icon: "code", time: NOW - H, private: true, open: { app: "dev.mini.editor", view: "main", params: { path: "src/a.ts" } } });
    expect(w.items[1].icon).toBe("doc");
    expect(w.items[1].subtitle).toBeUndefined();
    expect(w.items[3].icon).toBe("code"); // json is code
    expect(w.glance.text).toBe("2 changed today");
    expect(w.footer.text).toBe("Open the Editor");
  });
  it("one file, nothing today, truncated, many files, hostile names", () => {
    expect(rec(projectWidget({ name: "p", now: NOW, files: [{ path: "a", mtime: NOW - H }] }))).toMatchObject({ value: 1, subtitle: "changed today" });
    const none = rec(projectWidget({ name: "p", now: NOW, files: [{ path: "a", mtime: 1 }] }));
    expect(none).toMatchObject({ value: 1, subtitle: "file", glance: { text: "No changes this week" } });
    const t = rec(projectWidget({ name: "p", now: NOW, truncated: true, files: [{ path: "a", mtime: NOW }] }));
    valid(t);
    expect(t).toMatchObject({ value: 1, subtitle: "or more today", glance: { text: "1+ changed today" } });
    expect(t.glance.text.length).toBeLessThanOrEqual(24);
    const many = rec(projectWidget({ name: "n".repeat(300) + "\n\u0000", now: NOW, files: Array.from({ length: 500 }, (_, i) => ({ path: `dir/${"l".repeat(300)}${i}.ts`, mtime: NOW - i })) }));
    valid(many);
    expect(many.items).toHaveLength(6);
    expect(many.title.length).toBeLessThanOrEqual(60);
    expect(many.items.every((i: any) => i.title.length <= 80 && i.subtitle.length <= 80 && i.id.length <= 100)).toBe(true);
    expect(JSON.stringify(many).length).toBeLessThan(50 * 1024);
    valid(projectWidget({ name: "<script>", now: NOW, files: [{ path: "a/<img onerror=x>.ts", mtime: NOW }, null as any, { path: 4 as unknown, mtime: 1 }] }));
  });
  it("counts today from midnight, and this week when nothing changed today", () => {
    const early = new Date(2026, 11, 24, 9).getTime(), evening = new Date(2026, 11, 23, 22).getTime(), monday = new Date(2026, 11, 18, 0, 5).getTime();
    const w = rec(projectWidget({ name: "p", now: early, files: [{ path: "a", mtime: evening }, { path: "b", mtime: monday }, { path: "c", mtime: monday - 24 * H }] }));
    valid(w);
    expect(w).toMatchObject({ value: 2, subtitle: "this week", glance: { text: "2 changed this week" } });
    expect(rec(projectWidget({ name: "p", now: early, files: [{ path: "a", mtime: evening }, { path: "b", mtime: early - H }] }))).toMatchObject({ value: 1, subtitle: "changed today" });
    expect(rec(projectWidget({ name: "p", now: early, truncated: true, files: [{ path: "a", mtime: evening }] })).glance.text.length).toBeLessThanOrEqual(24);
  });
  it("recognises the host's no-workspace answers", () => {
    expect(isNoWorkspaceError({ detail: { reason: "no_workspace_folder" } })).toBe(true);
    expect(isNoWorkspaceError({ code: "forbidden", message: "no folder is available for this app (x)" })).toBe(true);
    expect(isNoWorkspaceError({ code: "forbidden", message: "nope" })).toBe(false);
    expect(isNoWorkspaceError(null)).toBe(false);
  });
});

function ctxFor(t: Record<string, FsListEntry[]>, name: string | null = "proj") {
  const calls: { cap: string; op: string; path: string }[] = [];
  const ctx = {
    log: () => {},
    cap: async (cap: string, op: string, args: any) => {
      calls.push({ cap, op, path: args.path });
      if (cap !== "host.fs") throw new Error("undeclared");
      const rel = String(args.path).replace(/^\$\{workspace\}\/?/, "");
      if (op === "stat") return { exists: true, kind: "dir", name };
      if (op === "list") { if (!(rel in t)) throw Object.assign(new Error("folder not found"), { code: "not_found" }); return { entries: t[rel] }; }
      throw new Error(`op ${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}

describe("editor.widget.project.v1", () => {
  it("reads only through host.fs, never writes, and returns valid data", async () => {
    const { ctx, calls } = ctxFor({ "": [f("a.ts", NOW - 5), d("src")], src: [f("b.ts", NOW - 10)] });
    const w = rec(await worker["editor.widget.project.v1"]({}, ctx));
    valid(w);
    expect(w.title).toBe("proj");
    expect(w.items.map((i: any) => i.id)).toEqual(["a.ts", "src/b.ts"]);
    expect(calls.every((c) => (c.cap === "host.fs" && (c.op === "stat" || c.op === "list")) || (c.cap === "storage.kv" && c.op === "get"))).toBe(true);
    expect(calls[0]).toMatchObject({ op: "stat", path: WORKSPACE });
  });
  it("begins with the line edited last, and opens there; not when that file is gone", async () => {
    const files = [{ path: "src/b.ts", mtime: NOW - 10 }, ...Array.from({ length: 8 }, (_, i) => ({ path: `f${i}.ts`, mtime: NOW - 20 - i }))];
    const w = rec(projectWidget({ name: "p", now: NOW, files, last: { path: "src/b.ts", line: 17, at: NOW - 5 } }));
    valid(w);
    expect(w.items).toHaveLength(6);
    expect(w.items[0]).toMatchObject({ title: "b.ts, line 17", subtitle: "Your last edit · src", time: NOW - 5, private: true, open: { params: { path: "src/b.ts", line: 17 } } });
    expect(w.items.filter((i: any) => i.id === "src/b.ts")).toHaveLength(1);
    const stored = { files: [], edit: { path: "src/b.ts", line: 17, column: 1, at: NOW - 5 } };
    const withKv = (there: boolean) => {
      const { ctx } = ctxFor({ "": [d("src")], src: [f("b.ts", NOW - 10)] }), cap = ctx.cap.bind(ctx);
      (ctx as { cap: unknown }).cap = async (c: string, op: string, args: any) => {
        if (c === "storage.kv") return { value: stored };
        if (op === "stat" && /b\.ts$/.test(args.path)) { if (!there) throw Object.assign(new Error("gone"), { code: "not_found" }); return { exists: true, kind: "file" }; }
        return cap(c, op, args);
      };
      return ctx;
    };
    expect(rec(await worker["editor.widget.project.v1"]({}, withKv(true))).items[0].title).toBe("b.ts, line 17");
    expect(rec(await worker["editor.widget.project.v1"]({}, withKv(false))).items[0].title).toBe("b.ts");
  });
  it("answers with an empty widget when the workspace has no folder, and lets other errors through", async () => {
    const noFolder = { cap: async () => { throw Object.assign(new Error("no folder is available for this app (the workspace has no folder)"), { code: "forbidden" }); } } as unknown as WorkerCtx;
    const w = rec(await worker["editor.widget.project.v1"]({}, noFolder));
    valid(w);
    expect(w.glance.text).toBe("No folder");
    const broken = { cap: async () => { throw Object.assign(new Error("disk on fire"), { code: "internal" }); } } as unknown as WorkerCtx;
    await expect(worker["editor.widget.project.v1"]({}, broken)).rejects.toThrow(/disk on fire/);
  });
  it("is empty for an empty folder", async () => {
    const { ctx } = ctxFor({ "": [] }, null);
    const w = rec(await worker["editor.widget.project.v1"]({}, ctx));
    valid(w);
    expect(w).toMatchObject({ kind: "empty", title: "Workspace" });
  });
});

describe("the manifest's widgets", () => {
  const m = manifest as any;
  it("passes the install checks", () => expect(checkManifest(m)).toEqual([]));
  it("are none actions with a valid preview under 8 KB, needs inside the app's capabilities, private, and refresh no faster than 30 s", () => {
    expect(m.widgets.map((w: any) => w.id)).toEqual(["project", "recent", "changes"]);
    const needs: Record<string, string[]> = { project: ["host.fs"], recent: ["storage.kv"], changes: ["host.git"] };
    const caps = new Set(m.capabilities.map((c: any) => c.id));
    const views = new Set(m.views.map((v: any) => v.id));
    for (const w of m.widgets) {
      expect(m.actions.find((a: any) => a.id === w.action)).toMatchObject({ sideEffect: "none", handler: "worker" });
      expect(Object.keys(worker)).toContain(w.action);
      valid(w.preview);
      expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
      expect(w.needs).toEqual(needs[w.id]);
      expect(w.needs.every((n: string) => caps.has(n))).toBe(true);
      expect(w.privacy).toBe("private");
      expect(w.refreshSec).toBeGreaterThanOrEqual(30);
      expect(w.sizes).toContain(w.defaultSize);
      for (const i of [...w.preview.items, w.preview.footer]) expect(views.has(i.open.view)).toBe(true);
    }
  });
  it("say in the storage reason that recent files are kept for a widget", () => {
    const caps = m.capabilities as { id: string; reason: string }[];
    const reason = caps.find((c) => c.id === "storage.kv")?.reason;
    expect(reason).toMatch(/recent files/);
    expect(reason).toMatch(/widget/);
  });
});
