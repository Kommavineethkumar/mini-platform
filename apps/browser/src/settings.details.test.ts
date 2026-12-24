import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { toolbarItems, toolbarMenu, type ToolbarInput } from "./core/toolbar";
import { DEFAULT_SETTINGS, KV } from "./core/types";
import { readSettings } from "./state";

// Fill in your details is a Labs switch: off unless the person turns it on, and then it only adds the ways in.
describe("Labs: Fill in your details setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsDetails");
  it("is off by default, in the code and in the manifest, and follows a stored choice", () => {
    expect(DEFAULT_SETTINGS.labsDetails).toBe(false);
    expect(field).toMatchObject({ type: "boolean", default: false });
    expect(readSettings({ labsDetails: true }).labsDetails).toBe(true);
    expect(readSettings({ labsDetails: "yes" }).labsDetails).toBe(false);
  });
  const input = (x: Partial<ToolbarInput>) => ({ url: "https://a.example/", web: true, zoom: 1, snoozed: [], closedCount: 0, downloadsBusy: 0, downloadsUnseen: 0, reader: "off", engineName: "", ...x }) as unknown as ToolbarInput;
  it("adds one row to the menu and one piece to the bar, and a saved login goes first", () => {
    expect(toolbarMenu(input({})).some((m) => m.id === "menu:details")).toBe(false);
    expect(toolbarMenu(input({ detailsRow: "Fill in your details…" })).filter((m) => m.id === "menu:details")).toEqual([{ id: "menu:details", label: "Fill in your details…", icon: "user" }]);
    const piece = (x: Partial<ToolbarInput>) => toolbarItems(input(x)).filter((i) => i.id === "details" || i.id === "vaultLogin").map((i) => [i.id, i.text]);
    expect(piece({})).toEqual([]);
    expect(piece({ detailsOffer: { host: "a.example" } })).toEqual([["details", "Fill in details"]]);
    expect(piece({ detailsOffer: { host: "a.example" }, loginOffer: { host: "a.example" } })).toEqual([["vaultLogin", "Use saved login"]]);
  });
  it("adds nothing an agent, a widget or another app could read or fill the details with", () => {
    const all = JSON.stringify({ ...(manifest as object), settings: undefined });
    expect(all).not.toContain(KV.details);
    const actions = (manifest as { actions: { id: string }[] }).actions.map((a) => a.id);
    expect(actions.filter((id) => /detail|autofill|address/i.test(id))).toEqual([]);
  });
  it("keeps the details' key in one file, out of the worker and every action's code", async () => {
    const { readdirSync, readFileSync } = await import("node:fs"), { join } = await import("node:path");
    const files = readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    const users = files.filter((f) => /KV\.details\b|browser\.details\b/.test(readFileSync(join(import.meta.dirname, f), "utf8"))).map((f) => f.replaceAll("\\", "/")).sort();
    expect(users).toEqual(["core/types.ts", "details.ts"]);
    const readers = files.filter((f) => /from "\.\.?\/details"/.test(readFileSync(join(import.meta.dirname, f), "utf8"))).map((f) => f.replaceAll("\\", "/")).sort();
    expect(readers).toEqual(["core/detailsPage.ts", "ui/DetailsDialog.tsx", "ui/DetailsPanel.tsx"]);
  });
});
