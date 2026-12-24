import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { folderShown, needsCheckpoint, recentFilesWidget } from "../src/widgets";
import { fakeCtx } from "./fake-ctx";

describe("Recent files", () => {
  it("says where each file is and how large, and how many there are", () => {
    const w = recentFilesWidget([{ path: "a/b/c/d/plan.md", size: 2048, mtime: 5 }, { path: "x.png", size: 10, mtime: 4 }], 1);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items).toEqual([{ id: "a/b/c/d/plan.md", title: "plan.md", subtitle: "…/c/d · 2.0 KB", icon: "doc", time: 5, open: { app: "dev.mini.files", view: "main", params: { path: "a/b/c/d/plan.md" } } }]);
    expect([w.value, w.subtitle, w.glance.text]).toEqual([2, "files", "2 recent files"]);
    expect([folderShown("x.png"), folderShown("src/core/x.ts")]).toEqual(["", "src/core"]);
    expect(checkWidgetData(recentFilesWidget([]))).toBeNull();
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
