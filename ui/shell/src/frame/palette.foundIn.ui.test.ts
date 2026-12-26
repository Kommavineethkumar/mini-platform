// @vitest-environment happy-dom
// The command bar's "Show only" strip, and searches a person keeps to run again.
import { act } from "preact/test-utils";
import { h, render } from "preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apps, layout, toasts } from "../state/store";
import { keptSearches, KEPT_KEY } from "../state/keptSearches";
import { Palette } from "./Palette";
import { flush, mockApp, must, usePaletteRecallEnv } from "./paletteRecall.fixture";

const mock = vi.hoisted(() => ({ invoke: async (_r: { action: string; input?: unknown }): Promise<unknown> => ({}) , actions: [] as unknown[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => mock.actions, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "", invoke: (r: { action: string }) => mock.invoke(r), usage: async () => ({ enabled: false, proactive: false, apps: [], recent: [] }), usageRecord: async () => ({ recorded: true }) } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const env = usePaletteRecallEnv();
const A = (id: string, appId: string) => ({ id, appId, appName: appId, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
let notes: { id: string; title: string }[] = [], trips: { id: string; title: string }[] = [];
const invoke = vi.fn(async (r: { action: string; input?: unknown }) => ({ status: "ok", invocation: "i", output:
  r.action === "notes.search.v1" ? { notes: notes.map((n) => ({ ...n, text: "budget", snippet: "budget" })) }
  : r.action === "teamboard.tasks.list.v1" ? { tasks: [{ id: "T-1", title: "Budget review", column: "Doing" }] }
  : r.action === "trips.launcher.search.v1" ? { screen: "list", search: "app", items: trips.map((t) => ({ ...t, actions: [{ do: "open", title: "Open", view: "main" }] })) }
  : {} }));

const strip = () => env.root.querySelector<HTMLElement>('section[aria-label="Show only"]');
const chips = () => [...(strip()?.querySelectorAll(".pal-found-chip") ?? [])].map((c) => `${c.textContent}${c.getAttribute("aria-pressed") === "true" ? "*" : ""}`);
const chip = (name: string) => must([...must(strip()).querySelectorAll<HTMLButtonElement>(".pal-found-chip")].find((c) => c.textContent?.startsWith(name)));
const groups = () => [...env.root.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"));
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { env.field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(300); };
const type = async (text: string) => { const el = env.field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(300); };
const open = async () => { act(() => render(h(Palette, {}), env.root)); await flush(); };
const reopen = async () => { act(() => render(null, env.root)); await open(); await flush(400); };

beforeEach(() => {
  notes = [{ id: "n1", title: "Budget 2027" }]; trips = [{ id: "t1", title: "Budget trip to Lisbon" }];
  mock.actions = [A("notes.search.v1", "dev.mini.notes"), A("teamboard.tasks.list.v1", "dev.mini.teamboard"), A("trips.launcher.search.v1", "dev.mini.trips")];
  mock.invoke = invoke; invoke.mockClear(); keptSearches.value = []; layout.value = { mode: 1, items: [] };
  const trip = mockApp("dev.mini.trips", "Trips") as unknown as { firstParty: boolean; manifest: Record<string, unknown> };
  trip.firstParty = true; trip.manifest.id = "dev.mini.trips"; trip.manifest.actions = [{ id: "trips.launcher.search.v1", sideEffect: "none" }]; trip.manifest.launcher = { search: { action: "trips.launcher.search.v1" } };
  apps.value = [mockApp("dev.mini.notes", "Notes"), mockApp("dev.mini.teamboard", "Board"), trip as never];
});

describe("Show only", () => {
  it("says where it was found, shows one place on a press and everything again", async () => {
    await open();
    expect(strip()).toBeNull();
    await type("budget");
    expect(chips()).toEqual(["Notes1", "Tasks1", "Trips1"]);
    act(() => chip("Notes").click()); await flush(300);
    expect(chips()).toEqual(["Notes1*", "Tasks1", "Trips1"]);
    expect(groups()).toEqual(["Notes"]);
    expect(env.root.querySelector(".pal-place")).toBeNull(); // The strip says it.
    expect(invoke.mock.lastCall?.[0]).toMatchObject({ action: "notes.search.v1", input: { limit: 20 } });
    act(() => chip("Notes").click()); await flush(300);
    expect(groups()).toEqual(expect.arrayContaining(["Notes", "Board tasks"]));
    expect(env.field().value).toBe("budget");
  });
  it("looks in one app's own things, asking that app alone", async () => {
    await open(); await type("budget"); invoke.mockClear();
    act(() => chip("Trips").click()); await flush(300);
    expect(groups()).toEqual(["Trips"]);
    expect(new Set(invoke.mock.calls.map((c) => c[0].action))).toEqual(new Set(["trips.launcher.search.v1"]));
    trips = [];
    await type("budgets");
    expect(env.root.textContent).toContain("Nothing in Trips matches “budgets”.");
  });
  it("goes through the places with Alt and the arrows, and Escape shows everything", async () => {
    await open(); await type("budget");
    await key("ArrowDown", { altKey: true });
    expect(chips()[0]).toBe("Notes1*");
    await key("ArrowUp", { altKey: true });
    await key("ArrowUp", { altKey: true });
    expect(chips()[2]).toBe("Trips1*");
    await key("Escape");
    expect(chips()).toEqual(["Notes1", "Tasks1", "Trips1"]);
  });
  it("is not there while everything is in one place", async () => {
    trips = []; mock.actions = mock.actions.slice(0, 1);
    await open(); await type("budget");
    expect(strip()).toBeNull();
  });
});

describe("Your searches", () => {
  const save = () => key("s", { ctrlKey: true, metaKey: /Mac/.test(navigator.platform) });
  it("keeps a search in its place, says what is new in it, and runs it again", async () => {
    await open(); await type("budget");
    act(() => chip("Notes").click()); await flush(300);
    await save();
    expect(toasts.value.at(-1)?.text).toBe("Kept “budget”, only in Notes. It is under “Your searches” when nothing is typed.");
    expect(strip()?.querySelector(".pal-found-keep")?.textContent).toBe("Kept");
    await reopen(); // The first answer is what the next is held against.
    expect(env.option("budget")?.textContent).toContain("Only in Notes");
    notes = [...notes, { id: "n2", title: "Budget for the venue" }];
    await reopen();
    expect(groups()).toContain("Your searches");
    expect(env.option("budget")?.textContent).toContain("1 new · Only in Notes");
    act(() => { must(env.option("budget")).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); await flush();
    const beside = must(env.root.querySelector(".pal-detail"));
    expect(beside.textContent).toContain("2 found, 1 new since you last looked.");
    expect(beside.querySelector(".pal-kept-row")?.textContent).toContain("Budget for the venue");
    act(() => must(env.option("budget")).click()); await flush(300);
    expect(env.field().value).toBe("budget");
    expect(groups()).toEqual(["Notes"]);
    expect(env.option("Budget for the venue")?.textContent).toContain("New note");
    expect(env.option("Budget 2027")?.textContent).not.toContain("New note");
    await reopen();
    expect(env.option("budget")?.textContent).not.toContain("new");
  });
  it("goes by another name from its Actions menu, and comes back to the list", async () => {
    await open(); await type("budget"); await save(); await type("");
    act(() => { must(env.option("budget")).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    await key("k", { ctrlKey: true, metaKey: /Mac/.test(navigator.platform) });
    const rename = [...env.root.querySelectorAll<HTMLElement>('[role="option"], [role="menuitem"]')].find((x) => x.textContent?.includes("Rename…"));
    act(() => must(rename).click()); await flush(50);
    const name = must(env.root.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
    act(() => { name.value = "Money"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush(50);
    expect(keptSearches.value[0].name).toBe("Money");
    expect(env.root.querySelector('input[aria-label="Name"]')).toBeNull();
    expect(env.option("Money")?.textContent).toContain("“budget” · Everywhere");
  });
  it("stops keeping it on the same key, with a way back", async () => {
    await open(); await type("budget"); await save();
    expect(keptSearches.value).toHaveLength(1);
    await save();
    expect(keptSearches.value).toHaveLength(0);
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush();
    expect(keptSearches.value).toHaveLength(1);
    expect(localStorage.getItem(KEPT_KEY)).not.toContain("Budget 2027");
  });
});
