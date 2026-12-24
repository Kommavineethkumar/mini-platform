// @vitest-environment happy-dom
// Apps that grow (labs.grow) in Library › Installed: with the lab off the Installed table is unchanged; with it on the apps show as a
// garden whose tiles each say why they are the size they are, a wilted app asks "Uninstall it?", and its press only opens the app's own
// Uninstall confirmation. Nothing is uninstalled, turned off or hidden without the person's press there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { LibraryPage } from "../library";
import { AppSettings } from "../library/AppSettings";
import { Garden, gardenOrder } from "../library/Garden";
import { api } from "../../api/client";
import { apps } from "../../state";
import { GROW_KEY, type GrowTile } from "../../state/grow";
import { __resetGrowForTests, wireGrow } from "../../state/growStore";
import { labGrow } from "../../state/labs";
import { usageInfo } from "../../state/usage";
import type { AppEntry } from "../../state/appList";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 9, 10, 0).getTime();
const installed = (id: string, name: string): InstalledApp => ({ id, source: "local", enabled: true, scope: { kind: "user" },
  version: "1.0.0", sha256: "a".repeat(64), installedAt: 1, dir: "/fixture", required: false,
  manifest: { schema: "mini.app/v1", id, version: "1.0.0", entry: { ui: "index.html" }, name, publisher: { id: "fixture", name: "Fixture" },
    views: [{ id: "main", title: name, slots: ["pane"] }], actions: [], capabilities: [] } } as unknown as InstalledApp);
const NOTES = installed("dev.test.notes", "Notes");
const PAINT = installed("dev.test.paint", "Paint");

let root: HTMLElement;
let previous: typeof apps.value;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.append(root);
  localStorage.clear();
  previous = apps.peek();
  labGrow.value = false;
  usageInfo.value = null;
  __resetGrowForTests();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  apps.value = previous; labGrow.value = false; __resetGrowForTests();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

const button = (label: string, within: ParentNode = root) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

describe("Library › Installed with Apps that grow", () => {
  const show = async (navigate = vi.fn()) => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] });
    vi.spyOn(api, "usage").mockResolvedValue({ enabled: true, proactive: true, windowDays: 7, apps: [] });
    vi.spyOn(api, "usageRecord").mockResolvedValue({ recorded: true });
    apps.value = [NOTES, PAINT] as never;
    await act(async () => render(h(LibraryPage, { params: { tab: "installed" }, navigate, openApp: vi.fn(), toast: vi.fn() }), root));
    return navigate;
  };

  it("is the usual table with the lab off", async () => {
    await show();
    expect(root.querySelector("table")).not.toBeNull();
    expect(root.querySelector(".grow-garden")).toBeNull();
    expect(button("Garden")).toBeUndefined();
    expect(localStorage.getItem(GROW_KEY)).toBeNull();
  });

  it("with the lab on, shows a garden whose tiles say why, and Uninstall… only asks through the app's Uninstall", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    labGrow.value = true;
    apps.value = [NOTES, PAINT] as never;
    wireGrow();
    // Six weeks later Paint has never been opened; Notes was opened yesterday.
    const rec = JSON.parse(localStorage.getItem(GROW_KEY) ?? "{}");
    rec.apps["dev.test.notes"] = { days: [[new Date(2026, 11, 9 + 49).setHours(0, 0, 0, 0), 5, 1200]], last: NOW + 49 * DAY, seen: NOW };
    localStorage.setItem(GROW_KEY, JSON.stringify(rec));
    vi.setSystemTime(NOW + 50 * DAY);
    __resetGrowForTests();
    wireGrow();
    const navigate = await show();
    const tiles = [...root.querySelectorAll<HTMLElement>(".grow-tile")];
    expect(tiles.map((t) => t.querySelector(".grow-name")?.textContent)).toEqual(["Notes", "Paint"]);
    expect(tiles[0]?.dataset.size).toBe("2");
    expect(tiles[0]?.textContent).toContain("Medium because you opened it 5 times and used it for about 20 minutes in the last 30 days.");
    expect(tiles[1]?.dataset.stage).toBe("wilted");
    expect(tiles[1]?.textContent).toContain("Small and wilted because Mini hasn't seen you open it in the 7 weeks since Mini started watching.");
    expect(tiles[1]?.textContent).toContain("You haven't opened this in 7 weeks. Uninstall it?");
    expect(tiles[0]?.querySelector(".grow-nudge")).toBeNull();
    // The sentence is the tile's description, so it is read with the name.
    const open = tiles[1]?.querySelector(".grow-open");
    expect(document.getElementById(open?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("wilted");
    const uninstall = vi.spyOn(api, "uninstallReviewed");
    const remove = tiles[1]?.querySelector<HTMLButtonElement>('[aria-label="Uninstall Paint…"]');
    await act(async () => remove?.click());
    expect(navigate).toHaveBeenCalledWith("library", { appId: "dev.test.paint", ask: "uninstall", at: NOW + 50 * DAY });
    expect(uninstall).not.toHaveBeenCalled();
    // List brings the usual table back, and is remembered.
    await act(async () => button("List")?.click());
    expect(root.querySelector("table")).not.toBeNull();
    expect(localStorage.getItem("mini.grow.view")).toBe("list");
  });

  it("Not now quiets the nudge without touching the app", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    labGrow.value = true;
    apps.value = [PAINT] as never;
    wireGrow();
    vi.setSystemTime(NOW + 43 * DAY);
    __resetGrowForTests();
    wireGrow();
    const enable = vi.spyOn(api, "enable");
    await show();
    expect(root.textContent).toContain("Uninstall it?");
    await act(async () => root.querySelector<HTMLButtonElement>('[aria-label="Not now for Paint"]')?.click());
    expect(root.textContent).not.toContain("Uninstall it?");
    expect(root.textContent).toContain("Paint");
    expect(enable).not.toHaveBeenCalled();
  });
});

describe("the garden", () => {
  const entry = (a: InstalledApp): AppEntry => ({ id: a.id, app: a as never, installs: [] });
  const tile = (appId: string, size: GrowTile["size"], stage: GrowTile["stage"] = "growing", nudge = false): GrowTile => ({ appId, size, stage, weeks: stage === "wilted" ? 6 : 0, sentence: `${appId} sentence`, nudge });

  it("puts the biggest first and wilted last, and draws each size", () => {
    const a = installed("a", "Alpha"); const b = installed("b", "Beta"); const c = installed("c", "Gamma");
    const tiles = new Map([["a", tile("a", 1, "wilted", true)], ["b", tile("b", 4)], ["c", tile("c", 1)]]);
    expect(gardenOrder([entry(a), entry(b), entry(c)], tiles).map((e) => e.id)).toEqual(["b", "c", "a"]);
    const calls: string[] = [];
    act(() => render(h(Garden, { list: [entry(a), entry(b), entry(c)], tiles, counting: false,
      onOpen: (id: string) => calls.push(`open ${id}`), onRemove: (id: string) => calls.push(`remove ${id}`), onNotNow: (id: string) => calls.push(`not now ${id}`), onStartOver: () => calls.push("start over") }), root));
    expect([...root.querySelectorAll<HTMLElement>(".grow-tile")].map((t) => t.dataset.size)).toEqual(["4", "1", "1"]);
    expect(root.textContent).toContain("Mini is not counting how you use it (Settings › Privacy and security › Privacy and data: Suggest widgets from how I use Mini), so tiles keep the size they had.");
    expect(root.textContent).toContain("You haven't opened this in 6 weeks. Uninstall it?");
    act(() => { root.querySelector<HTMLButtonElement>(".grow-open")?.click(); });
    act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Uninstall Alpha…"]')?.click(); });
    act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Not now for Alpha"]')?.click(); });
    act(() => { button("Start over")?.click(); });
    expect(calls).toEqual(["open b", "remove a", "not now a", "start over"]);
  });
});

describe("weeks from now", () => {
  const entry = (a: InstalledApp): AppEntry => ({ id: a.id, app: a as never, installs: [] });
  const tile = (appId: string, size: GrowTile["size"], stage: GrowTile["stage"], sentence: string, nudge = false): GrowTile =>
    ({ appId, size, stage, weeks: stage === "wilted" ? 7 : 0, sentence, nudge });
  const slider = () => root.querySelector<HTMLInputElement>('input[type="range"]');
  const slide = (to: number) => act(() => {
    const r = slider();
    if (!r) throw new Error("missing the Weeks from now slider");
    r.value = String(to);
    r.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("previews the garden ahead, says plainly that it is a preview, keeps tiles in place and offers no removal", () => {
    const a = installed("a", "Alpha"); const b = installed("b", "Beta");
    const live = new Map([["a", tile("a", 3, "growing", "Large now.")], ["b", tile("b", 1, "wilted", "Small and wilted now.", true)]]);
    const ahead = new Map([["a", tile("a", 1, "wilted", "Would be small and wilted in 3 weeks.")], ["b", tile("b", 4, "growing", "Would be very large in 3 weeks.")]]);
    const asked: number[] = [];
    const preview = (w: number) => { asked.push(w); return ahead; };
    act(() => render(h(Garden, { list: [entry(a), entry(b)], tiles: live, preview, counting: true, onOpen() {}, onRemove() {}, onNotNow() {}, onStartOver() {} }), root));
    expect(slider()?.labels?.[0]?.textContent).toBe("Weeks from now");
    expect(slider()?.max).toBe("8");
    expect(root.querySelector("output")?.textContent).toBe("Now");
    expect(root.textContent).toContain("Uninstall it?");
    expect(root.querySelector<HTMLElement>(".grow-preview-note")?.hidden).toBe(true);
    expect(asked).toEqual([]);

    slide(3);
    expect(asked.at(-1)).toBe(3);
    expect(root.querySelector("output")?.textContent).toBe("3 weeks");
    expect(slider()?.getAttribute("aria-valuetext")).toBe("3 weeks");
    const note = root.querySelector<HTMLElement>(".grow-preview-note");
    expect(note?.hidden).toBe(false);
    expect(note?.textContent).toBe("Preview: the garden in 3 weeks if you keep using your apps as you do now, worked out from what Mini has noted. Nothing is changed or removed.");
    expect(root.querySelector(".grow-garden")?.getAttribute("aria-label")).toBe("Installed apps as they would look in 3 weeks (preview)");
    const tiles = [...root.querySelectorAll<HTMLElement>(".grow-tile")];
    // The live order (Alpha first), the previewed sizes and sentences, and no nudge.
    expect(tiles.map((t) => t.querySelector(".grow-name")?.textContent)).toEqual(["Alpha", "Beta"]);
    expect(tiles.map((t) => `${t.dataset.size} ${t.dataset.stage}`)).toEqual(["1 wilted", "4 growing"]);
    expect(tiles[0]?.textContent).toContain("Would be small and wilted in 3 weeks.");
    expect(root.textContent).not.toContain("Uninstall it?");
    expect(root.querySelector('[aria-label="Uninstall Alpha…"]')).toBeNull();

    act(() => { button("Back to now")?.click(); });
    expect(root.querySelector("output")?.textContent).toBe("Now");
    expect(root.querySelector<HTMLElement>(".grow-preview-note")?.hidden).toBe(true);
    expect(root.textContent).toContain("Small and wilted now.");
    expect(root.textContent).toContain("Uninstall it?");
    expect(button("Back to now")).toBeUndefined();
  });

  it("in Library, moving the slider stores nothing and the live garden comes back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    labGrow.value = true;
    apps.value = [NOTES, PAINT] as never;
    wireGrow();
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] });
    vi.spyOn(api, "usage").mockResolvedValue({ enabled: true, proactive: true, windowDays: 7, apps: [] });
    await act(async () => render(h(LibraryPage, { params: { tab: "installed" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root));
    const before = localStorage.getItem(GROW_KEY);
    slide(8);
    const paint = [...root.querySelectorAll<HTMLElement>(".grow-tile")].find((t) => t.textContent?.includes("Paint"));
    expect(paint?.dataset.stage).toBe("wilted");
    expect(paint?.textContent).toContain("Would be small and wilted in 8 weeks if it stays unopened: unused for 8 weeks by then.");
    expect(localStorage.getItem(GROW_KEY)).toBe(before);
    slide(0);
    expect(root.querySelector<HTMLElement>('.grow-tile[data-stage="wilted"]')).toBeNull();
  });
});

describe("Uninstall… opens the usual confirmation", () => {
  const fixture = (id: string, name: string, required = false) => ({
    id, version: "1.0.0", scope: { kind: "workspace", id: "w" }, source: "local", sha256: "1", installedAt: 1, enabled: true, required, settings: {}, grants: [],
    uninstallReview: { keep: `keep-${id}`, purge: `purge-${id}` },
    manifest: { id, name, version: "1.0.0", publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [] },
  }) as unknown as Awaited<ReturnType<typeof api.app>>;
  const dialog = () => document.body.querySelector('[role="dialog"]');

  it("asks with the app's own dialog and uninstalls only on its confirm", async () => {
    const app = fixture("dev.test.paint", "Paint");
    vi.spyOn(api, "app").mockResolvedValue(app);
    const uninstall = vi.spyOn(api, "uninstallReviewed").mockResolvedValue({ removed: app.id, scope: app.scope, purged: false, stillRunning: 0 });
    const gone = vi.fn();
    await act(async () => render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone: gone, askUninstall: 1 }), root));
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("Uninstall Paint?"));
    expect(uninstall).not.toHaveBeenCalled();
    const confirm = button("Uninstall", dialog() ?? root);
    await act(async () => confirm?.click());
    expect(uninstall).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:w", "keep-dev.test.paint", false);
    await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
  });

  it("never asks for an app the organisation requires", async () => {
    const app = fixture("dev.test.paint", "Paint", true);
    vi.spyOn(api, "app").mockResolvedValue(app);
    await act(async () => render(h(AppSettings, { appId: app.id, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {}, askUninstall: 1 }), root));
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("Paint"));
    expect(dialog()).toBeNull();
  });
});
