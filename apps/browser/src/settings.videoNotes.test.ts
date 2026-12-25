import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { toolbarItems, toolbarMenu, type ToolbarInput } from "./core/toolbar";
import { DEFAULT_SETTINGS, KV } from "./core/types";
import { readSettings } from "./state";

// Notes on a video is a Labs switch: off unless the person turns it on, and then it only adds the ways in.
describe("Labs: Notes on a video setting", () => {
  it("is off by default, in the code and in the manifest, and follows a stored choice", () => {
    expect(DEFAULT_SETTINGS.labsVideoNotes).toBe(false);
    expect((manifest as { settings: { key: string }[] }).settings.find((s) => s.key === "labsVideoNotes")).toMatchObject({ type: "boolean", default: false });
    expect(readSettings({ labsVideoNotes: true }).labsVideoNotes).toBe(true); expect(readSettings({ labsVideoNotes: "yes" }).labsVideoNotes).toBe(false);
  });
  it("adds one piece to the bar and one row to the menu while there is a video", () => {
    const input = (x: Partial<ToolbarInput>) => ({ url: "https://a.example/", web: true, zoom: 1, snoozed: [], closedCount: 0, downloadsBusy: 0, downloadsUnseen: 0, reader: "off", engineName: "", ...x }) as unknown as ToolbarInput;
    const both = (x: Partial<ToolbarInput>) => [toolbarItems(input(x)).filter((i) => i.id === "videoNotes").map((i) => [i.text, !!i.active]), toolbarMenu(input(x)).filter((m) => m.id === "menu:videoNotes").map((m) => m.label)];
    expect(both({})).toEqual([[], []]);
    expect(both({ videoNotes: { chip: "Video notes · 12", open: true } })).toEqual([[["Video notes · 12", true]], ["Notes on this video"]]);
    expect(both({ videoNotes: { chip: "Video notes", open: false, framed: true } })).toEqual([[], ["Notes on this video"]]);
  });
  it("gives no agent, widget or other app a way to the notes", async () => {
    const all = JSON.stringify({ ...(manifest as object), settings: undefined }); for (const k of [KV.videoNotes, KV.videoNotesPage]) expect(all).not.toContain(k);
    expect((manifest as { actions: { id: string; output?: { properties?: object } }[] }).actions.filter((a) => a.id.includes("video")).map((a) => [a.id, a.output?.properties])).toEqual([["browser.video.notes.v1", { ok: { type: "boolean" }, message: { type: "string", maxLength: 0 } }]]);
    const { readdirSync, readFileSync } = await import("node:fs"), { join } = await import("node:path");
    const files = readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    const users = files.filter((f) => /KV\.videoNotes|browser\.videoNotes/.test(readFileSync(join(import.meta.dirname, f), "utf8"))).map((f) => f.replaceAll("\\", "/")).sort();
    expect(users).toEqual(["core/types.ts", "videoNotes.ts"]);
  });
});
