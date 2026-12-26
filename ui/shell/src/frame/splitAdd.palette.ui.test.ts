// @vitest-environment happy-dom
// "Add a web page beside" and "Add a chat beside" in the command bar (frame/splitAddCommands.ts): twins of the pane menu's rows.
// Listed only while there is room for another pane and the app is there; running one closes the bar and adds the pane.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const added = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../state/splitAdd", async (orig) => {
  const real = await orig<typeof import("../state/splitAdd")>();
  return { ...real, addToSplit: (k: string) => { added.calls.push(k); return true; } };
});

import { apps, layout, paletteOpen, winW } from "../state/store";
import { BROWSER_APP_ID } from "../state/startPage";
import { SPLIT_ADD_CHAT, SPLIT_ADD_PAGE, SPLIT_ADD_PALETTE_COMMANDS } from "./splitAddCommands";
import { COMMANDS, PALETTE_COMMANDS } from "./commands";

const NOTES = "dev.mini.notes", AGENT = "dev.mini.agent";
const app = (id: string, name: string, extra: object = {}) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], ...extra } }) as never;
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" });
function entry(name: string) { const e = SPLIT_ADD_PALETTE_COMMANDS.find((c) => c.name === name); if (!e) throw new Error(name); return e; }

let savedApps: typeof apps.value, savedLayout: typeof layout.value, savedW: number;
beforeEach(() => {
  savedApps = apps.peek(); savedLayout = layout.peek(); savedW = winW.peek();
  apps.value = [app(BROWSER_APP_ID, "Browser"), app(NOTES, "Notes"), app(AGENT, "Agent", { category: "agent" })];
  winW.value = 1600;
  layout.value = { mode: 1, items: [pane("v1", BROWSER_APP_ID)] } as never;
  added.calls.length = 0; paletteOpen.value = true;
});
afterEach(() => { apps.value = savedApps; layout.value = savedLayout; winW.value = savedW; paletteOpen.value = false; });

describe("Add a web page beside, Add a chat beside", () => {
  it("are in the bar in plain words and findable by 'new tab in split'", () => {
    expect(entry(SPLIT_ADD_PAGE).title).toBe("Add a web page beside");
    expect(entry(SPLIT_ADD_CHAT).title).toBe("Add a chat beside");
    expect(entry(SPLIT_ADD_PAGE).keywords).toContain("new tab in split");
    const names = PALETTE_COMMANDS.map((c) => c.name);
    expect(names).toContain(SPLIT_ADD_PAGE);
    expect(names).toContain(SPLIT_ADD_CHAT);
    expect(typeof COMMANDS[SPLIT_ADD_PAGE]).toBe("function");
  });
  it("are listed while there is room", () => {
    expect(entry(SPLIT_ADD_PAGE).available()).toBe(true);
    expect(entry(SPLIT_ADD_CHAT).available()).toBe(true);
  });
  it("are not listed when the split is full or the window is narrow", () => {
    layout.value = { mode: 3, items: [pane("a", NOTES), pane("b", NOTES), pane("c", NOTES)] } as never;
    expect(entry(SPLIT_ADD_PAGE).available()).toBe(false);
    expect(entry(SPLIT_ADD_CHAT).available()).toBe(false);
    layout.value = { mode: 1, items: [pane("v1", BROWSER_APP_ID)] } as never;
    winW.value = 500;
    expect(entry(SPLIT_ADD_PAGE).available()).toBe(false);
  });
  it("are not listed when the app is off", () => {
    apps.value = [app(NOTES, "Notes")];
    expect(entry(SPLIT_ADD_PAGE).available()).toBe(false);
    expect(entry(SPLIT_ADD_CHAT).available()).toBe(false);
  });
  it("close the bar and add the pane", () => {
    COMMANDS[SPLIT_ADD_PAGE]?.();
    expect(paletteOpen.value).toBe(false);
    COMMANDS[SPLIT_ADD_CHAT]?.();
    expect(added.calls).toEqual(["page", "chat"]);
  });
});
