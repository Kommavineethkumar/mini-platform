// "Continue reading a PDF" in Mini's launcher: the manifest's command, what a row can do, and who may see it.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import { createTestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { MAX_RECENT } from "../src/core";
import worker from "../src/worker";

const screen = async (ctx: WorkerCtx) => {
  const s = await worker["reader.launcher.continue.v1"](undefined, ctx) as unknown as { items: LauncherItem[]; empty: { title: string } };
  expect(checkLauncherScreen(s)).toBeNull();
  for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};
const person = (): WorkerCtx => ({ ...createTestHost({ manifest }).ctx, actor: { kind: "user" } });

describe("Reader in the launcher", () => {
  it("declares Continue reading and Find words in your PDFs", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([["continue", "screen", "reader.launcher.continue.v1"], ["find", "screen", "reader.launcher.find.v1"]]);
  });

  it("lists the last read first, opens at its page, and drops one that was removed", async () => {
    const ctx = person();
    expect((await screen(ctx)).empty.title).toBe("Nothing to continue");
    await worker["reader.progress.save.v1"]({ path: "papers/vents.pdf", title: "Deep-sea vents", page: 1, pages: 9 }, ctx);
    await worker["reader.progress.save.v1"]({ path: "book.pdf", page: 5, pages: 9 }, ctx);
    const { items } = await screen(ctx);
    expect(items.map((i) => [i.title, i.subtitle, i.tags?.[0]?.text])).toEqual([["book.pdf", "Page 5 of 9", "50%"], ["Deep-sea vents", "Page 1 of 9", "0%"]]);
    expect(items[0]?.actions?.map((a) => a.title)).toEqual(["Continue reading", "Start from page 1", "Copy path", "Remove from recent PDFs"]);
    expect(items[0]?.actions?.[0]).toMatchObject({ params: { path: "book.pdf", page: 5 } });
    await worker["reader.forget.v1"]({ path: "book.pdf" }, ctx);
    expect((await screen(ctx)).items.map((i) => i.title)).toEqual(["Deep-sea vents"]);
    // What the person reads is for the person: an agent and an agent's run hear an empty list.
    expect((await screen({ ...ctx, actor: { kind: "agent" } as WorkerCtx["actor"] })).items).toEqual([]);
    expect((await screen({ ...ctx, task: "run_1" })).items).toEqual([]);
  });

  it("stays a screen Mini can draw whole with long names in any script", async () => {
    const ctx = person();
    for (let i = 0; i < MAX_RECENT + 2; i++) await worker["reader.progress.save.v1"]({ path: `${"漢".repeat(300)}/${"字".repeat(200)}${i}.pdf`, title: `題\t${"名".repeat(200)}`, page: 9, pages: 9 }, ctx);
    const { items } = await screen(ctx);
    expect(items).toHaveLength(MAX_RECENT);
    expect(items[0]?.tags).toEqual([{ text: "Finished", tone: "ok" }]);
  });
});
