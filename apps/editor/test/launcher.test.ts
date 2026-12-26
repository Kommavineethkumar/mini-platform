// "Open a recent file in the Editor" in Mini's launcher: the manifest's command, and what a row can do.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { recentKey } from "../src/recent";
import worker from "../src/worker";

const screen = async (files: { path: string; openedAt: number }[]) => {
  const ctx = { context: { workspace: "local:one" }, cap: async (_c: string, _o: string, a: { key: string }) => ({ value: a.key === recentKey("local:one") ? files : null }) } as unknown as WorkerCtx;
  const s = await worker["editor.launcher.recent.v1"](undefined, ctx) as unknown as { items: LauncherItem[]; empty: { title: string } };
  expect(checkLauncherScreen(s)).toBeNull();
  for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};

describe("Editor in the launcher", () => {
  it("declares recent files", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([["recent", "screen", "editor.launcher.recent.v1"]]);
  });

  it("lists the files the person opened, each with its folder", async () => {
    const { items } = await screen([{ path: "src/app.ts", openedAt: 9 }, { path: "README.md", openedAt: 5 }]);
    expect(items.map((i) => [i.title, i.subtitle])).toEqual([["app.ts", "src"], ["README.md", "Workspace folder"]]);
    expect(items[0]?.actions).toMatchObject([{ title: "Open in Editor", params: { path: "src/app.ts" } }, { title: "Copy path", text: "src/app.ts" }, { title: "Type the path where I was" }]);
    expect((await screen([])).empty.title).toBe("No recent files");
  });

  it("stays a screen Mini can draw whole with long names in any script", async () => {
    expect((await screen(Array.from({ length: 80 }, (_, i) => ({ path: `${"漢".repeat(300)}/${"字".repeat(300)}\t${i}.ts`, openedAt: 100 - i })))).items.length).toBeGreaterThan(0);
  });
});
