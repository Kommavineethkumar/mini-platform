// "Search notes" in Mini's launcher: the manifest's commands, and the screen its action answers.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import worker from "../src/worker";
import { LAUNCHER_NOTES, noteItem } from "../src/launcherScreen";
import { fakeCtx } from "./fake-ctx";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const w = worker as unknown as Record<string, (input: unknown, ctx: unknown) => Promise<{ items: LauncherItem[]; empty: { title: string } }>>;
const screen = async (ctx: unknown, input?: unknown) => {
  const s = await w["notes.launcher.search.v1"](input, ctx);
  expect(checkLauncherScreen(s)).toBeNull();
  for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return s;
};

describe("Notes in the launcher", () => {
  it("declares a search, a quick note, and (labs, hidden until it is shown) a question that is only filled in", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([["search", "screen", "notes.launcher.search.v1"], ["jot", "run", "notes.create.v1"], ["ask", "open", undefined]]);
    expect(launcherCommandsOf(manifest).find((c) => c.id === "ask")).toMatchObject({ view: "main", default: false, arguments: [{ name: "ask", required: true }] });
  });

  it("lists the notes, pinned first, and finds by word", async () => {
    const { ctx } = fakeCtx();
    await w["notes.create.v1"]({ text: "Groceries\nmilk and #food" }, ctx);
    await w["notes.create.v1"]({ text: "Plan\nship it", pinned: true }, ctx);
    const all = await screen(ctx);
    expect(all.items.map((i) => [i.title, i.icon])).toEqual([["Plan", "pin"], ["Groceries", "note"]]);
    expect(all.items[1]!.tags).toEqual([{ text: "#food" }]);
    expect(all.items[1]!.detail!.markdown).toBe("Groceries\nmilk and #food");
    const found = await screen(ctx, { query: "milk" });
    expect(found.items.map((i) => i.title)).toEqual(["Groceries"]);
    expect(found.items[0]!.actions!.map((a) => a.title)).toEqual(["Open note", "Copy text", "Type it where I was", "Pin note", "Move to Trash"]);
    expect((await screen(ctx, { query: "zebra" })).empty.title).toBe("No notes match");
  });

  it("says the day a note was edited by the person's own clock", () => {
    const zone = process.env.TZ, edited = (at: string) => noteItem({ id: "n_a", text: "Plan", kind: "note", pinned: false, createdAt: 0, updatedAt: Date.parse(at) } as unknown as Parameters<typeof noteItem>[0]).detail?.facts?.[0]?.value;
    try {
      process.env.TZ = "America/New_York"; expect(edited("2026-12-24T21:00-05:00")).toBe("2026-12-24");
      process.env.TZ = "Asia/Kolkata"; expect(edited("2026-12-24T01:00+05:30")).toBe("2026-12-24");
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  it("offers a way in while there are none", async () => {
    const s = await screen(fakeCtx().ctx);
    expect(s.empty).toMatchObject({ title: "No notes yet", action: { do: "open", view: "main" } });
  });

  it("stays a screen Mini can draw whole with a full page of long notes in any script", async () => {
    const { ctx } = fakeCtx();
    for (let i = 0; i < LAUNCHER_NOTES + 3; i++) await w["notes.create.v1"]({ text: `題\t${i}\u0007 ${"漢".repeat(200)}\n${"字".repeat(1200)}` }, ctx);
    expect((await screen(ctx)).items).toHaveLength(LAUNCHER_NOTES);
    await w["notes.create.v1"]({ text: "x".repeat(50_000) }, ctx);
    expect((await screen(ctx, { query: "x".repeat(20) })).items.length).toBeLessThanOrEqual(1);
  });
});
