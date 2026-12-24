import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { folderChoices, folderFilesWidget, folderShown, needsCheckpoint, recentFilesWidget } from "../src/widgets";
import { fakeCtx } from "./fake-ctx";

describe("Recent files", () => {
  it("says where each file is and how large, and how many there are", () => {
    const w = recentFilesWidget([{ path: "a/b/c/d/plan.md", size: 2048, mtime: 5 }, { path: "x.png", size: 10, mtime: 4 }], 1);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items).toEqual([{ id: "a/b/c/d/plan.md", title: "plan.md", subtitle: "…/c/d · 2.0 KB", icon: "doc", time: 5, open: { app: "dev.mini.files", view: "main", params: { path: "a/b/c/d/plan.md" } } }]);
    expect([w.value, w.subtitle, w.glance.text]).toEqual([2, "files", "2 recent files"]);
    expect([folderShown("x.png"), folderShown("src/core/x.ts")]).toEqual(["", "src/core"]);
    expect(checkWidgetData(recentFilesWidget([]))).toBeNull();
    // One file deep down must not take the whole widget away: Mini refuses a row with a longer id or second line.
    const deep = `${"a folder with a very long name indeed ".repeat(8).trim()}/${"b".repeat(250)}/plan.md`;
    for (const list of [recentFilesWidget([{ path: deep, size: 1, mtime: 1 }]), folderFilesWidget("a", [{ path: deep, size: 1, mtime: 1 }])]) {
      expect(checkWidgetData(list)).toBeNull();
      expect(list.items?.[0]?.open.params).toEqual({ path: deep });
    }
  });
});

describe("Recent files, set to one folder", () => {
  const files = { "scans/a.pdf": "1", "scans/b.pdf": "22", "scans/.hidden": "x", "scans/old/c.pdf": "3", "scans/id.key": "secret", "notes.md": "n", ".git/HEAD": "x", "music/x.mp3": "m" };
  const kv = (ctx: ReturnType<typeof fakeCtx>["ctx"], key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });
  it("shows its newest files, whoever put them there, and opens the folder", async () => {
    const f = fakeCtx(files);
    f.files.set("scans/b.pdf", { content: "22", kind: "file", mtime: 900 });
    const w = await worker["files.widget.recent.v1"]({ folder: "scans" }, f.ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle])).toEqual([["b.pdf", "2 B"], ["a.pdf", "1 B"]]);
    expect([w.chosen, w.value, w.glance.text, w.footer]).toEqual([{ text: "scans" }, 2, "2 files", { text: "Open folder", open: { app: "dev.mini.files", view: "main", params: { folder: "scans" } } }]);
    const top = await worker["files.widget.recent.v1"]({ folder: "." }, f.ctx);
    expect([top.chosen?.text, top.items?.map((i) => i.id)]).toEqual(["Workspace folder", ["notes.md"]]);
    expect(checkWidgetData(folderFilesWidget("empty", []))).toBeNull();
  });
  it("a folder that is gone, or that Files does not open, is what it shows by itself, and says so", async () => {
    const f = fakeCtx(files);
    for (const folder of ["nope", "notes.md", "../up", ".ssh", ".mini-trash"]) {
      const w = await worker["files.widget.recent.v1"]({ folder }, f.ctx);
      expect([folder, w.kind, w.chosen]).toEqual([folder, "empty", { gone: "folder" }]);
      expect(checkWidgetData(w)).toBeNull();
    }
    expect((await worker["files.widget.recent.v1"]({}, f.ctx)).chosen).toBeUndefined();
  });
  it("offers the bookmarked folders, the ones used lately and the rest at the top, each once and none that is closed", async () => {
    const f = fakeCtx(files);
    await kv(f.ctx, "files:bookmarks", ["scans/old", ".ssh"]);
    await kv(f.ctx, "files:recent", [{ path: "scans/a.pdf", size: 1, mtime: 1 }, { path: "notes.md", size: 1, mtime: 1 }]);
    expect((await worker["files.widget.folders.v1"]({ folder: "far/away" }, f.ctx)).choices).toEqual([
      { value: ".", label: "Workspace folder" }, { value: "scans/old", label: "old", hint: "in scans · Bookmarked" }, { value: "scans", label: "scans", hint: "Used lately" },
      { value: "music", label: "music" }, { value: "far/away", label: "away", hint: "in far" },
    ]);
    expect(folderChoices({ bookmarks: [], recent: [], top: [] })).toHaveLength(1);
  });
});

describe("Checkpoints", () => {
  it("offers to keep the file worked on last, once, until it changes again", async () => {
    const { ctx, files } = fakeCtx({ "docs/plan.md": "one", "pic.png": "x" });
    const ask = () => worker["files.widget.checkpoints.v1"](undefined, ctx);
    const none = await ask();
    expect([none.kind, none.actions]).toEqual(["empty", undefined]);
    await worker["files.read.v1"]({ path: "docs/plan.md" }, ctx);
    await worker["files.read.v1"]({ path: "pic.png" }, ctx);
    const first = await ask();
    expect(checkWidgetData(first)).toBeNull();
    const keep = first.actions?.[0];
    expect(keep).toMatchObject({ id: "files.checkpoint.create.v1", label: "Keep plan.md", input: { path: "docs/plan.md" }, done: "Checkpoint kept" });
    if (!keep) return;
    await worker["files.checkpoint.create.v1"](keep.input, ctx);
    const kept = await ask();
    expect(kept.actions).toBeUndefined();
    expect(kept.items?.map((i) => [i.title, i.subtitle])).toEqual([["plan.md", "Manual checkpoint · docs"]]);
    files.set("docs/plan.md", { content: "two", kind: "file", mtime: Date.now() + 1000 });
    expect((await ask()).actions).toHaveLength(1);
    // A file that is gone is not offered.
    files.delete("docs/plan.md");
    expect((await ask()).actions).toBeUndefined();
  });
  it("names only actions Files declares and shortens a long name in the button", async () => {
    const long = `${"quarterly-report-".repeat(4)}final.md`;
    const { ctx } = fakeCtx({ [long]: "x" });
    await worker["files.read.v1"]({ path: long }, ctx);
    const [a] = (await worker["files.widget.checkpoints.v1"](undefined, ctx)).actions ?? [];
    expect(a?.label).toBe("Keep quarter…final.md");
    const ids = new Set(manifest.actions.map((x) => x.id));
    expect(ids.has(a?.id ?? "")).toBe(true);
    for (const w of manifest.widgets) expect(checkWidgetData(w.preview)).toBeNull();
    expect(needsCheckpoint("a", 5, [])).toBe(true);
  });
});
