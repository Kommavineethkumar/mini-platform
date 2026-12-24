// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://localhost/?runtime=rt_aaaaaaaaaa" }
// Seen from a window of its own: a Browser tab the main window holds says so on its row, and a press brings the main window forward on
// it (state/tabWindow.ts, commands.ts); and the side that is asked (tabFromWindow.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apps, boot, contexts, focusedId, isRuntimeWindow, layout, peerWindows } from "../../state/store";
import { parked } from "../../state/frames";
import { entries, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { windowOfTab } from "../../state/tabWindow";
import { viewForgot, viewSaid } from "../../state/viewRows";
import type * as Bridge from "../bridge";
import { sidebarCommand } from "./commands";
import { pressedElsewhere } from "./tabFromWindow";

const told: string[] = [];
vi.mock("../../state/runtimeBus", async (orig) => ({ ...(await orig<object>()), runtimeBus: () => ({ focus: (id: string) => { told.push(`focus ${id}`); }, pressTab: (w: string, id: string) => { told.push(`${id} in ${w}`); } }) }));
const asked: string[] = [];
const frame = (itemId: string) => ({ itemId, appId: "dev.mini.browser", ready: true });
vi.mock("../bridge", async (orig) => ({
  ...(await orig<typeof Bridge>()),
  frameById: (id: string) => (id === "pop_win_1" ? frame(id) : undefined),
  framesOf: () => [frame("pop_win_1")],
  waitReady: async () => true,
  callFrame: async (_: unknown, name: string, args: { id: string }) => { asked.push(`${name} ${args.id}`); return { output: { ok: true } }; },
}));

const BROWSER = "dev.mini.browser";
const tab = (id: string, ownerInstance?: string): SbEntry => ({ appId: BROWSER, id, kind: "tab", title: id, ...(ownerInstance ? { ownerInstance } : {}) });
const item = (id: string) => ({ id, appId: BROWSER, viewId: "main", slot: "pane" as const });
const press = (id: string) => sidebarCommand(entries.value.find((e) => e.id === id) as SbEntry, "activate");

beforeEach(() => {
  told.length = 0; asked.length = 0;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [{ id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { id: BROWSER, name: "Browser", capabilities: [], views: [{ id: "main", title: "Browser", slots: ["pane"] }] } } as never];
  layout.value = { mode: 1, items: [item("pop_win_1")] };
  focusedId.value = "pop_win_1";
  parked.value = [{ item: item("v_kept") } as never];
  sidebarEntries.value = [tab("mine", "pop_win_1"), tab("theirs", "v_main1"), tab("hidden", "v_kept"), tab("free"), tab("other", "pop_win_2")];
  peerWindows.value = [{ windowId: "main", title: "Main", views: [], focusedAt: 0, main: true }, { windowId: "win_2", title: "Browser", views: [{ appId: BROWSER, viewId: "main" }], focusedAt: 0 }];
});
afterEach(() => { peerWindows.value = []; parked.value = []; sidebarEntries.value = []; layout.value = { mode: 1, items: [] }; contexts.value = null; vi.unstubAllGlobals(); });

it("knows which tabs the main window holds", () => {
  expect(isRuntimeWindow).toBe(true);
  expect(entries.value.map((e) => [e.id, windowOfTab(e)])).toEqual([["mine", null], ["theirs", "main"], ["hidden", null], ["free", null], ["other", "win_2"]]);
  peerWindows.value = [];
  expect(entries.value.map(windowOfTab)).toEqual([null, null, null, null, null]);
});
it("does not send away the tab this window shows, though its row still names the view it came from", () => {
  viewSaid("pop_win_1", "theirs");
  expect(windowOfTab(entries.value.find((e) => e.id === "theirs") as SbEntry)).toBeNull();
  viewForgot("pop_win_1");
});
it("a press on one brings the main window forward on that tab, and leaves this window as it is", async () => {
  expect(await press("theirs")).toEqual({ ok: true });
  expect(told).toEqual(["focus main", "theirs in main"]);
  expect(asked).toEqual([]);
});
it("a tab nobody holds opens here", async () => {
  await press("free");
  expect([told, asked]).toEqual([[], ["sidebar.activate free"]]);
});
it("the window that is asked opens the tab as a press on its own row would, and drops an id it does not list", async () => {
  expect(pressedElsewhere("mine")).toBe(true);
  await vi.waitFor(() => expect(asked).toEqual(["sidebar.activate mine"]));
  expect(pressedElsewhere("nope")).toBe(false);
});
