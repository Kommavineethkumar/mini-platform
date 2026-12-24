// @vitest-environment happy-dom
// Moments (state/moments.ts) on the real shell state: going back and forth between two apps brings one tip with one button; the
// button puts them side by side; nothing shows too early, twice, twice a day, or while the person is busy with something else.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "./AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap } from "../api/client";
import { applyProactiveSettings } from "../state/proactive";
import { FirstHintMount } from "./FirstHint";
import { runMoment, tipRows } from "./momentActions";
import { TipsSoFar } from "../pages/settings/TipsSoFar";
import { presenting } from "../state/audience";
import { dismissHint, resetFirstHintsForTest, setTipsOff, shownHint } from "../state/firstHints";
import { launcher, wireLauncher } from "../state/launcher";
import { SETTLE_MS, alertCame, lookNow, momentGate, momentMemory, resetMomentsForTest, wireMoments } from "../state/moments";
import { MOMENTS_KEY, QUIET_START_MS, dayOf } from "../state/momentsModel";
import { openRows, resetOpenAppsForTest, wireOpenApps } from "../state/openApps";
import { occlude } from "../state/occlusion";
import { savedLayouts } from "../state/savedLayouts";
import { tapKeyRun } from "../state/shortcuts";
import { LAST_APP } from "../state/shortcutsModel";
import { emptyLayout } from "../state/layout";
import { apps, boot, contexts, eventTaps, layout, onboarded, openCore, openView, paletteOpen, toasts, winW } from "../state/store";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const LIST = [["b.browser", "Browser"], ["b.notes", "Notes"], ["b.dash", "Dashboard"], ["b.files", "Files"], ["b.reader", "Reader"]] as const;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let root: HTMLDivElement;
const chip = () => root.querySelector<HTMLElement>(".first-hint.moment");
const button = () => { const b = chip()?.querySelector<HTMLButtonElement>("button.btn"); if (!b) throw new Error("no button"); return b; };
const go = async (id: string) => { await act(async () => { openView({ appId: id }); vi.advanceTimersByTime(1000); }); };
const swap = async (n = 5, a = "b.notes", b = "b.reader") => { for (let i = 0; i < n; i++) await go(i % 2 ? b : a); };
/** The next day, with Mini started again a while ago. */
const nextDay = () => { vi.setSystemTime(Date.now() + 86_400_000); toasts.value = []; };
const start = (up = QUIET_START_MS) => { resetMomentsForTest(); wireMoments(runMoment); vi.setSystemTime(Date.now() + up); };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 10).getTime() });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  localStorage.clear(); sessionStorage.clear();
  boot.value = { state: "ready" }; onboarded.value = true;
  contexts.value = { local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never;
  apps.value = LIST.map(([id, name]) => app(id, name));
  layout.value = emptyLayout(); savedLayouts.value = []; toasts.value = []; winW.value = 1400;
  launcher.replacePinned(null); presenting.value = false; paletteOpen.value = false; applyProactiveSettings({});
  resetFirstHintsForTest(); resetOpenAppsForTest(); wireOpenApps(); wireLauncher();
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => { render(h(FirstHintMount, {}), root); });
  start();
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  resetMomentsForTest(); resetFirstHintsForTest(); resetOpenAppsForTest(); setTipsOff(false);
  vi.useRealTimers(); vi.restoreAllMocks();
});

describe("side by side", () => {
  it("offers it once after going back and forth, takes no focus, and its button does it", async () => {
    await swap(4);
    expect(chip()).toBeNull();
    const before = document.activeElement;
    await go("b.notes");
    expect(chip()?.textContent).toContain("Notes and Reader can sit side by side.");
    expect(document.activeElement).toBe(before);
    expect(momentMemory.value).toMatchObject({ shown: ["beside"], lastDay: "2026-12-24" });
    await act(async () => { button().click(); });
    expect(chip()).toBeNull();
    expect(layout.value.mode).toBe(2);
    expect(layout.value.items.map((i) => i.appId)).toEqual(["b.notes", "b.reader"]);
    expect(momentMemory.value.done).toContain("beside");
    expect(toasts.value.at(-1)).toMatchObject({ action: "Undo" });
  });
  it("never comes again, also after Mini starts anew", async () => {
    await swap();
    act(() => dismissHint());
    nextDay(); start();
    await swap(7);
    expect(chip()?.dataset.hint).not.toBe("beside");
  });
  it("never comes for someone who already had two apps side by side", async () => {
    await act(async () => { openView({ appId: "b.notes" }); openView({ appId: "b.reader", placement: "beside" }); });
    expect(momentMemory.value.done).toContain("beside");
  });
});

describe("when nothing shows", () => {
  it("the first three minutes, unless the test key shortens them", async () => {
    start(1000);
    await swap();
    expect(chip()).toBeNull();
    expect(momentGate()).toBe("early");
    localStorage.setItem("mini.moments.testDelay", "0");
    act(() => { lookNow(); });
    expect(chip()?.dataset.hint).toBe("beside");
  });
  it("with tips off, presenting, in Do Not Disturb, or with something open over the window", async () => {
    await swap(4);
    const reasons: [string, () => void, () => void][] = [
      ["off", () => setTipsOff(true), () => setTipsOff(false)],
      ["hidden", () => { presenting.value = true; }, () => { presenting.value = false; }],
      ["dnd", () => applyProactiveSettings({ "dnd.enabled": true }), () => applyProactiveSettings({})],
      ["busy", () => { paletteOpen.value = true; }, () => { paletteOpen.value = false; }],
    ];
    for (const [why, on, off] of reasons) { act(on); expect(momentGate(), why).toBe(why); act(off); }
    const release = occlude("menu"); expect(momentGate()).toBe("busy"); release();
    expect(momentGate()).toBe("show");
  });
  it("while the person types in the shell", async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(momentGate()).toBe("typing");
    vi.setSystemTime(Date.now() + 4000);
    const field = document.createElement("input"); root.appendChild(field); field.focus();
    expect(momentGate()).toBe("typing");
    field.remove();
    expect(momentGate()).toBe("show");
  });
  it("on its own: only a press in the shell or an app coming to the front asks", async () => {
    for (let i = 0; i < 4; i++) alertCame();
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(chip()).toBeNull();
    await act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); vi.advanceTimersByTime(SETTLE_MS); });
    expect(chip()?.dataset.hint).toBe("quiet");
  });
});

it("counts only alerts that Do Not Disturb would hold back", async () => {
  const alert = (over: object) => { for (const t of eventTaps) t({ type: "island.activity", appId: "b.notes", id: "1", v: 1, op: "start", ...over } as never); };
  const press = () => act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); vi.advanceTimersByTime(SETTLE_MS); });
  const proactive = { activity: "a", trigger: "t", privacy: "public" };
  for (let i = 0; i < 6; i++) { alert({ activity: { title: "x", kind: "timer" } }); alert({ activity: { title: "x", proactive, priority: "urgent" } }); alert({ op: "update", patch: {} }); }
  await press();
  expect(chip()).toBeNull();
  for (let i = 0; i < 4; i++) alert({ activity: { title: "x", proactive, priority: "normal" } });
  await press();
  expect(chip()?.dataset.hint).toBe("quiet");
  await act(async () => { button().click(); });
  expect(api.saveCoreSettings).toHaveBeenCalledWith(expect.objectContaining({ "dnd.until": Date.now() + 3_600_000 }));
});

it("shows one a day, however many have earned their place (an update never brings several at once)", async () => {
  localStorage.setItem(MOMENTS_KEY, JSON.stringify({ shown: [], done: [], lastDay: null, opens: { "b.reader": { n: 5, s: 1 } }, sets: { "b.files+b.notes": ["2026-12-01", "2026-12-02", "2026-12-03"] } }));
  start();
  await go("b.reader");
  expect(chip()?.dataset.hint).toBe("pin");
  act(() => dismissHint());
  for (let i = 0; i < 4; i++) alertCame();
  await swap(5);
  expect(chip()).toBeNull();
  expect(momentGate()).toBe("today");
  nextDay();
  for (let i = 0; i < 4; i++) alertCame();
  await go("b.reader");
  expect(shownHint.value?.line.id).toBe("quiet");
});

describe("things the person already does", () => {
  it("retires the way back when its key is used, pins when one is made, quiet when it was on", () => {
    act(() => tapKeyRun(LAST_APP));
    act(() => { launcher.togglePin("b.reader", []); });
    act(() => applyProactiveSettings({ "dnd.enabled": true }));
    expect([...momentMemory.value.done].sort()).toEqual(["lastApp", "pin", "quiet"]);
  });
  it("counts an app opened from search once a session", async () => {
    act(() => { paletteOpen.value = true; });
    await act(async () => { openView({ appId: "b.reader" }); paletteOpen.value = false; });
    expect(momentMemory.value.opens["b.reader"]?.n).toBe(1);
    vi.setSystemTime(Date.now() + 5000);
    await go("b.notes");
    expect(momentMemory.value.opens["b.notes"]).toBeUndefined();
  });
  it("counts panes only once they have stayed together", async () => {
    await act(async () => { openView({ appId: "b.notes" }); openView({ appId: "b.reader", placement: "beside" }); vi.advanceTimersByTime(10_000); });
    expect(momentMemory.value.sets).toEqual({});
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(momentMemory.value.sets).toEqual({ "b.notes+b.reader": [dayOf(Date.now())] });
  });
});

describe("the other buttons", () => {
  it("pins the app where the sidebar shows it, says what moved, and Undo puts it back", async () => {
    runMoment({ id: "pin", apps: ["b.reader"] });
    expect(launcher.pinned.value).toEqual(["b.browser", "b.notes", "b.dash", "b.reader", "b.files"]);
    expect(toasts.value.at(-1)?.text).toBe("Reader is in the sidebar. Files moved to All apps.");
    toasts.value.at(-1)?.onAction?.();
    expect(launcher.pinned.value).toEqual(["b.browser", "b.notes", "b.dash", "b.files"]);
  });
  it("saves the panes where one press brings them back, and Undo takes the layout away", async () => {
    await act(async () => { openView({ appId: "b.notes" }); openView({ appId: "b.reader", placement: "beside" }); });
    runMoment({ id: "arrangement", apps: [] });
    expect(savedLayouts.value).toMatchObject([{ kind: "bundle", pinned: true, name: "Notes + Reader" }]);
    toasts.value.at(-1)?.onAction?.();
    expect(savedLayouts.value).toEqual([]);
  });
  it("closes the unused apps in one go, never the one on screen, and Undo brings their rows back", async () => {
    for (const [id] of LIST) await go(id);
    const ids = LIST.map(([id]) => id);
    act(() => runMoment({ id: "closeUnused", apps: ids }));
    expect(openRows.value.map((r) => r.appId)).toEqual(["b.reader"]);
    act(() => { toasts.value.at(-1)?.onAction?.(); });
    expect(openRows.value.map((r) => r.appId)).toEqual(ids);
  });
});

describe("Settings › General › Tips so far", () => {
  const open = async () => {
    act(() => { render(h("div", {}, h(FirstHintMount, {}), h(TipsSoFar, {})), root); });
    const d = root.querySelector("details"); if (!d) throw new Error("no list");
    expect(d.open).toBe(false);
    await act(async () => { d.open = true; d.dispatchEvent(new Event("toggle")); });
  };
  const row = (id: string) => root.querySelector<HTMLElement>(`[data-tip="${id}"]`);
  it("keeps a tip that went by, with its button, and stays short", async () => {
    await swap();
    act(() => dismissHint());
    await act(async () => { openCore("settings", "general"); });
    await open();
    expect(root.textContent).toContain("Seen on this device");
    expect(row("beside")?.textContent).toContain("can sit side by side.");
    expect(root.querySelectorAll(".set-tip-row").length).toBeLessThanOrEqual(6);
    await act(async () => { row("beside")?.querySelector("button")?.click(); });
    expect(layout.value.items.map((i) => i.appId).sort()).toEqual(["b.notes", "b.reader"]);
  });
  it("leaves out what the person already does, and says what a tip needs when it cannot be done now", async () => {
    localStorage.setItem(MOMENTS_KEY, JSON.stringify({ shown: ["closeUnused"], done: ["quiet"], lastDay: null, opens: {}, sets: {} }));
    start();
    const { seen, now } = tipRows();
    expect(seen.map((r) => r.id)).toEqual(["closeUnused"]);
    expect(seen[0]?.needs).toBe("Nothing to close now");
    expect(now.map((r) => r.id)).not.toContain("quiet");
  });
});
