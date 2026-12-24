// @vitest-environment happy-dom
// Things in any app (state/appThings.ts) in the launcher: one group, each row with its app's name and icon, opened in its own
// view once the app says it is still there; nothing of an app that is off, and nothing while Mini is locked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { openedList, openedOn } from "../state/openedLately";
import { paletteSession } from "../state/desktopBridge";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const FIND = "bills.launcher.upcoming.v1";
const ACTIONS = [{ id: FIND, appId: "dev.mini.bills", appName: "Bills", title: "Show the bills in the launcher", sideEffect: "none", input: { type: "object", properties: {} } }];
const rent = { id: "b1", title: "Rent of the flat", subtitle: "In 3 days", icon: "bell", actions: [{ do: "run", title: "Mark as paid", action: "bills.paid.v1" }, { do: "open", title: "Open", view: "main", params: { bill: "b1" } }] };
let items: unknown[] = [];
const invoke = vi.fn(async (_r: InvokeRequest) => ({ status: "ok", invocation: "i", output: { screen: "list", items } }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: (id: string) => icon(id) } };
});
const icon = vi.hoisted(() => vi.fn((id: string) => `icon:${id}`));
const sent = vi.hoisted(() => vi.fn());
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<object>()), dispatchPalettePayload: sent }));

const bills = (enabled = true) => ({ id: "dev.mini.bills", enabled, scope: { kind: "local" }, manifest: {
  name: "Bills", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Bills", slots: ["pane"] }],
  actions: [{ id: FIND, title: "Find", sideEffect: "none" }, { id: "bills.paid.v1", title: "Paid", sideEffect: "local" }], launcher: { search: { action: FIND } },
} }) as never;
let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const group = () => [...root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === "In your apps");
const row = () => must(group()?.querySelector<HTMLElement>('[role="option"]'), "the found bill");
async function open(query: string, standalone = false) {
  act(() => render(h(Palette, { standalone }), root));
  await flush();
  const field = must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the search field");
  field.value = query;
  await act(async () => { field.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(260);
}

beforeEach(() => {
  items = [rent]; localStorage.clear(); openedOn.value = true; openedList.value = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [bills()];
  contexts.value = { local: [{ id: "ws-a", name: "Home" }], accounts: [], active: { workspace: "ws-a" } } as never;
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSession.value = { shown: false, locked: false, seq: 0 }; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("things in any app", () => {
  it("are one group, each with its app's name and icon, and the bare search action is no row of its own", async () => {
    await open("flat");
    expect(row().textContent).toContain("Rent of the flat");
    expect(row().textContent).toContain("Bills · In 3 days");
    // The app's own picture is asked for, whatever icon the answer names; its shape stands in until the picture is there.
    expect(icon).toHaveBeenCalledWith("dev.mini.bills");
    expect(root.textContent).not.toContain("Mark as paid");
    act(() => render(null, root));
    await open("Show the bills in the launcher");
    expect(root.querySelector('[role="option"][id*="action:"]')).toBeNull();
  });

  it("open in their own view after the app is asked again, never by the row's other actions", async () => {
    await open("flat");
    await act(async () => { row().click(); }); await flush();
    expect(invoke.mock.calls.at(-1)?.[0]).toMatchObject({ action: FIND, input: { query: "Rent of the flat", id: "b1" } });
    expect(layout.value.items.map((i) => [i.appId, i.viewId, i.params])).toEqual([["dev.mini.bills", "main", { bill: "b1" }]]);
  });

  it("say so when they are gone, and open nothing", async () => {
    await open("flat");
    items = [];
    await act(async () => { row().click(); }); await flush();
    expect(layout.value.items).toEqual([]);
    expect(toasts.value.map((t) => t.text).join()).toContain("is no longer available");
  });

  it("can be picked up again, by id", async () => {
    await open("flat");
    await act(async () => { row().click(); }); await flush();
    act(() => render(null, root)); layout.value = { mode: 1, items: [] };
    await open("");
    const again = must([...root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === "Pick up again"), "the group");
    await act(async () => { must(again.querySelector<HTMLElement>('[role="option"]'), "the bill").click(); }); await flush();
    expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([["dev.mini.bills", { bill: "b1" }]]);
  });

  it("are handed to the window by the floating launcher, with the view", async () => {
    await open("flat", true);
    await act(async () => { row().click(); }); await flush();
    expect(sent).toHaveBeenCalledWith({ kind: "view", appId: "dev.mini.bills", viewId: "main", params: { bill: "b1" } });
  });

  it("are not asked for when their app is off, or while Mini is locked", async () => {
    apps.value = [bills(false)];
    await open("flat");
    act(() => render(null, root));
    apps.value = [bills()]; paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open("flat", true);
    expect(group()).toBeUndefined();
    expect(invoke.mock.calls.filter(([r]) => r.action === FIND)).toEqual([]);
  });
});
