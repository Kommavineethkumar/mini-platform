// "Search files" in Mini's launcher: the manifest's command, what it finds, and what a row can do.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem, type LauncherSection } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { RECENT_KEY } from "../src/core";
import { LAUNCHER_FILES } from "../src/launcherScreen";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const search = async (f: ReturnType<typeof fakeCtx>, query?: string) => {
  const s = await worker["files.launcher.search.v1"](query === undefined ? undefined : { query }, f.ctx) as unknown as { sections: LauncherSection[]; empty: { title: string } };
  expect(checkLauncherScreen(s)).toBeNull();
  const items = s.sections.flatMap((x) => x.items);
  for (const a of items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return { items, empty: s.empty.title };
};
const pathOf = (i: LauncherItem) => { const a = i.actions?.[0]; return a?.do === "open" ? a.params?.path : undefined; };

describe("Files in the launcher", () => {
  it("declares a search", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([["search", "screen", "files.launcher.search.v1"]]);
  });

  it("finds files by name, the nearest first, and never a hidden, secret, trashed or generated one", async () => {
    const f = fakeCtx({ "src/deep/plan-b.md": "x", "Plan A.md": "x", "notes.txt": "the plan", ".plan": "x", "plan.pem": "x", ".git/plan": "x", "node_modules/plan/index.js": "x", "node_modules/plan.js": "x" });
    expect((await search(f, "plan")).items.map(pathOf)).toEqual(["Plan A.md", "src/deep/plan-b.md"]);
    expect((await search(f, "deep/ b")).items.map(pathOf)).toEqual(["src/deep/plan-b.md"]);
    expect((await search(f, "zebra")).empty).toBe("No files match");
    // Names only: it runs as the person types, so no file is read.
    expect(f.calls.some((c) => c.op === "read")).toBe(false);
  });

  it("shows recent files first, and a trashed one is gone after the refresh", async () => {
    const f = fakeCtx({ "a/report.pdf": "x" });
    expect((await search(f)).empty).toBe("No recent files");
    f.store.set(RECENT_KEY, [{ path: "a/report.pdf", size: 2048, mtime: 1 }]);
    const [row] = (await search(f)).items;
    expect(row).toMatchObject({ title: "report.pdf", subtitle: "a", icon: "reader" });
    expect(row?.actions?.map((a) => a.title)).toEqual(["Open file", "Copy path", "Type the path where I was", "Rename file", "Save a checkpoint", "Move to Trash"]);
    await worker["files.trash.v1"]({ path: "a/report.pdf" }, f.ctx);
    expect((await search(f)).items).toEqual([]);
  });

  it("says why when the workspace has no folder", async () => {
    const f = fakeCtx();
    const cap = f.ctx.cap;
    f.ctx.cap = async (capability, op, args) => { if (capability === "host.fs") throw new Error("This workspace has no folder."); return cap(capability, op, args); };
    await expect(search(f, "plan")).rejects.toThrow("This workspace has no folder.");
  });

  it("stays a screen Mini can draw whole with long names in any script", async () => {
    const f = fakeCtx(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${"漢".repeat(230)}/${"字".repeat(230)}plan\t${i}.md`, "x"])));
    expect((await search(f, "plan")).items).toHaveLength(LAUNCHER_FILES);
  });
});
