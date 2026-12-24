import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { toolbarItems, toolbarMenu, type ToolbarInput } from "./core/toolbar";
import { KEEP_MS } from "./core/typed";
import { DEFAULT_SETTINGS, KV } from "./core/types";
import { readSettings } from "./state";

// Keep what you type is a Labs switch: off unless the person turns it on, and then it only adds the ways to the words.
describe("Labs: Keep what you type setting", () => {
  const m = manifest as unknown as { settings: { key: string; type?: string; default?: unknown; description?: string }[]; actions: { id: string }[]; retention: { prefix: string; days: number }[] };
  const field = m.settings.find((s) => s.key === "labsTyped");
  it("is off by default, in the code and in the manifest, and follows a stored choice", () => {
    expect(DEFAULT_SETTINGS.labsTyped).toBe(false); expect(field).toMatchObject({ type: "boolean", default: false });
    expect(readSettings({ labsTyped: true }).labsTyped).toBe(true); expect(readSettings({ labsTyped: "yes" }).labsTyped).toBe(false);
    for (const w of ["Passwords, card and ID numbers", "private tabs", "the Agent's tabs", "14 days", "when you turn this off"]) expect(field?.description).toContain(w);
  });
  it("the host deletes after the same 14 days, also when no Browser is open", () => { expect(m.retention.find((r) => r.prefix === KV.typedPrefix)?.days).toBe(KEEP_MS / 86_400_000); expect(KV.typedSites.startsWith(KV.typedPrefix)).toBe(false); });
  const input = (x: Partial<ToolbarInput>) => ({ url: "https://a.example/", web: true, zoom: 1, snoozed: [], closedCount: 0, downloadsBusy: 0, downloadsUnseen: 0, reader: "off", engineName: "", ...x }) as unknown as ToolbarInput;
  it("adds one row to the menu and one piece to the bar, after the offers about the field in hand", () => {
    expect(toolbarMenu(input({})).some((r) => r.id === "menu:typed")).toBe(false);
    expect(toolbarMenu(input({ typedRow: "Things you typed…" })).filter((r) => r.id === "menu:typed")).toEqual([{ id: "menu:typed", label: "Things you typed…", icon: "edit" }]);
    const piece = (x: Partial<ToolbarInput>) => toolbarItems(input(x)).filter((i) => /typed|details|vaultLogin/.test(i.id)).map((i) => i.id), host = { host: "a.example" };
    expect(piece({})).toEqual([]); expect(piece({ typedOffer: host })).toEqual(["typed"]); expect(piece({ typedOffer: host, detailsOffer: host })).toEqual(["details"]); expect(piece({ typedOffer: host, loginOffer: host })).toEqual(["vaultLogin"]);
    expect(toolbarItems(input({ typedOffer: host })).find((i) => i.id === "typed")?.text?.length).toBeLessThanOrEqual(16);
  });
  it("adds nothing an agent, a widget or another app could read the words with", () => {
    expect(JSON.stringify({ ...m, settings: undefined, retention: undefined })).not.toContain("browser.typed");
    expect(m.actions.map((a) => a.id).filter((id) => /typed|draft/i.test(id))).toEqual([]);
    const files = readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => f.replaceAll("\\", "/")), text = (f: string) => readFileSync(join(import.meta.dirname, f), "utf8");
    expect(files.filter((f) => /KV\.typedPrefix|browser\.typed\b/.test(text(f))).sort()).toEqual(["core/types.ts", "typed.ts", "typedGate.ts"]);
    expect(files.filter((f) => /["']\.\.?\/typed["']/.test(text(f))).sort()).toEqual(["core/typedPage.ts", "typedGate.ts", "ui/TypedDialog.tsx", "ui/TypedPanel.tsx", "ui/TypedSection.tsx"]);
  });
});
