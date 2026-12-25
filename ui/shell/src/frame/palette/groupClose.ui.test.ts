// @vitest-environment happy-dom
// Closing several tabs from the launcher when the Browser refuses: what the Browser says is in the one notice about them all, with
// no notice of its own for each tab.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CrossHit } from "../../state/crossSearch";
import { launcherChanges } from "../../state/launcherUndo";
import { apps, contexts, layout, toasts } from "../../state/store";
import type * as Bridge from "../bridge";
import { sidebarCommand } from "../sidebar/commands";
import { runGroup } from "./groupRun";
import { tabRow } from "./hitRun";

const BROWSER = "dev.mini.browser";
let refuses = new Set<string>();
vi.mock("../bridge", async (orig) => ({
  ...(await orig<typeof Bridge>()),
  frameById: (id: string) => (id === "b" ? { itemId: "b", appId: BROWSER, ready: true, readyAt: 0 } : undefined),
  framesOf: () => [{ itemId: "b", appId: BROWSER, ready: true, readyAt: 0 }],
  waitReady: async () => true,
  callFrame: async (_: unknown, name: string, a: { id: string }) =>
    (refuses.has(`${name.slice(8)} ${a.id}`) ? { error: { code: "failed", message: "The page is still saving." } } : { output: { ok: true, undo: "undoClose" } }),
}));
const tab = (ref: string, title: string) => ({ kind: "tab", id: `tab:${ref}`, appId: BROWSER, title, ref }) as unknown as CrossHit;
const TABS = [tab("t1", "One"), tab("t2", "Two"), tab("t3", "Three")];
const said = () => toasts.value.map((t) => t.text);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [], local: [] } as never;
  apps.value = [{ id: BROWSER, enabled: true, scope: { kind: "local" }, manifest: { id: BROWSER, name: "Browser", capabilities: [], views: [{ id: "main", title: "Browser", slots: ["pane"] }] } }] as never;
  layout.value = { mode: 1, items: [{ id: "b", appId: BROWSER, viewId: "main", slot: "pane" }] };
  toasts.value = []; launcherChanges.value = [];
});
afterEach(() => { contexts.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; toasts.value = []; launcherChanges.value = []; vi.unstubAllGlobals(); });

it("says it once, with the Browser's own reason", async () => {
  refuses = new Set(["close t2", "close t3"]);
  await runGroup(TABS, "close", { actions: [], asked: true });
  expect(said()).toEqual(["Closed 1 tab. 2 were left out: The page is still saving."]);
});
it("says it once when Undo could not bring one back", async () => {
  refuses = new Set(["action t2"]);
  await runGroup(TABS, "close", { actions: [], asked: true });
  toasts.value = [];
  await launcherChanges.value[0]?.back?.();
  expect(said()).toEqual(["Put 2 tabs back. “Two” was left out: The page is still saving."]);
});
it("one tab closed by itself still hears the Browser's reason", async () => {
  refuses = new Set(["close t1"]);
  expect(await sidebarCommand(tabRow(TABS[0] as CrossHit), "close")).toBeNull();
  expect(said()).toEqual(["The page is still saving."]);
});
