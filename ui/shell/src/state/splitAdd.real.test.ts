// @vitest-environment happy-dom
// "Add to the split" through the real layout code (openView is not replaced here): the new pane is added on the right, the
// panes that were open stay open, and a full split changes nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});
vi.mock("./announce", () => ({ announce: () => {} }));
vi.mock("./stageMode", () => ({ openOnStage: (f: () => void) => f() }));

import { apps, layout, toast, winW } from "./store";
import * as store from "./store";
import { BROWSER_APP_ID } from "./startPage";
import { addToSplit } from "./splitAdd";

const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";
const app = (id: string, name: string, extra: object = {}) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], ...extra } });
const pane = (id: string, appId: string) => ({ id, appId, viewId: "main", slot: "pane" });
const paneApps = () => layout.peek().items.filter((i) => i.slot === "pane").map((i) => i.appId);

let savedApps: typeof apps.value, savedLayout: typeof layout.value, savedW: number;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  savedApps = apps.peek(); savedLayout = layout.peek(); savedW = winW.peek();
  apps.value = [app(BROWSER_APP_ID, "Browser"), app(NOTES, "Notes"), app(AGENT, "Agent", { category: "agent" })] as never;
  winW.value = 1800;
  layout.value = { mode: 1, items: [pane("v1", BROWSER_APP_ID)] } as never;
  vi.spyOn(store, "toast").mockImplementation((() => 1) as never);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); apps.value = savedApps; layout.value = savedLayout; winW.value = savedW; });

describe("addToSplit with the real layout", () => {
  it("adds a second Browser pane and keeps the first", () => {
    expect(addToSplit("page")).toBe(true);
    expect(paneApps()).toEqual([BROWSER_APP_ID, BROWSER_APP_ID]);
    expect(layout.peek().items.some((i) => i.id === "v1")).toBe(true);
  });
  it("adds a note beside, then a chat, up to three panes, never replacing one", () => {
    addToSplit("note"); addToSplit("chat");
    expect(paneApps().sort()).toEqual([AGENT, BROWSER_APP_ID, NOTES].sort());
    expect(layout.peek().items.some((i) => i.id === "v1")).toBe(true);
  });
  it("with three panes open adds nothing and says why", () => {
    addToSplit("page"); addToSplit("note");
    const before = JSON.stringify(layout.peek());
    expect(addToSplit("page")).toBe(false);
    expect(JSON.stringify(layout.peek())).toBe(before);
    expect(toast).toHaveBeenLastCalledWith("The split is full. Close a pane to add another.", { icon: "warn" });
  });
});
