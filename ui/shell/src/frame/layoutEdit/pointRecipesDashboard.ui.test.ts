// @vitest-environment happy-dom
// "Change it by pointing" inside Recipes and the Dashboard: Recipes names its Routines list and the Dashboard its Needs you widget, so
// the one setting each app has reaches the pointing panel. Driven through the real panel with a stand-in frame answering as each app's
// SDK would (apps/recipes/src/pointParts.ts, apps/dashboard/src/pointParts.ts), with each app's real manifest settings. With
// `labs.pointlive` off both rows only open the app's settings; with it on, When a routine finishes changes in place on a press, one
// key saved, with Undo, while Approve and deny on the dashboard stays a link, because it decides what is approved from there.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markReady, registerFrame } from "../bridge";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { api } from "../../api/client";
import { pointPhase, pointUndo, resetPointForTests, startPointing } from "./point";
import { resetPointFrameForTests, type AppSettingInfo } from "./pointFrame";
import { appControlKind, heldReason, resetPointAppControlsForTests } from "./pointAppControls";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return {
    ...m,
    api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), settings: vi.fn(), saveSettings: vi.fn() },
  };
});

const appsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../apps");
const manifestOf = (dir: string) => JSON.parse(readFileSync(resolve(appsDir, dir, "manifest.json"), "utf8")) as { id: string; name: string; settings: AppSettingInfo[] };
const RECIPES = manifestOf("recipes");
const DASHBOARD = manifestOf("dashboard");
// What each app's SDK answers for its named part (the maps in the apps' pointParts.ts).
const PARTS: Record<string, Record<string, unknown>> = {
  [RECIPES.id]: { id: "routine-list", label: "Routines", section: "settings", row: "notify", rect: { x: 0, y: 40, w: 700, h: 400 } },
  [DASHBOARD.id]: { id: "needs-you", label: "Needs you", section: "settings", row: "inlineApprovals", rect: { x: 0, y: 40, w: 400, h: 300 } },
};

type Posted = { type: string; [k: string]: unknown };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const sent = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted);
const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const pointerAt = (type: string, x: number, y: number) => act(() => { must(q<HTMLElement>(".pt")).dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const settingsMock = vi.mocked(api.settings);
const saveMock = vi.mocked(api.saveSettings);
const nameOf = (panel: HTMLElement) => document.getElementById(must(panel.getAttribute("aria-labelledby")))?.textContent;
const byKey = (m: typeof RECIPES, key: string) => must(m.settings.find((s) => s.key === key));

const regs: { unregister(): void }[] = [];
let shell: HTMLElement;
let root: HTMLElement;
let win: ReturnType<typeof fakeWin>;
let stored: Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  const quiet = console.error;
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { if (!String(a[0]).includes("Iframe page loading is disabled")) quiet(...a); });
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div><iframe data-item="p1"></iframe>';
  document.body.appendChild(shell);
  box(must(q('[data-mini-region="shell.pane-body"]')), 300, 100, 800, 600);
  box(must(q("iframe")), 300, 100, 800, 600);
  win = fakeWin();
  stored = { notify: "toast", inlineApprovals: true };
  settingsMock.mockReset().mockImplementation(async () => ({ ...stored }));
  saveMock.mockReset().mockImplementation(async (_id: string, patch: Record<string, unknown>) => { Object.assign(stored, patch); return { ...stored }; });
  labPoint.value = true;
  labPointLive.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetPointAppControlsForTests(); resetLabsForTest(); render(null, root); });
  for (const r of regs.splice(0)) r.unregister();
  root.remove(); shell.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

/** Point at the app's named part and open its panel, the stand-in frame answering `point.at` as the app's SDK would. */
async function openAppPart(m: typeof RECIPES) {
  apps.value = [{ id: m.id, enabled: true, manifest: { name: m.name, views: [], settings: m.settings } } as never];
  const r = registerFrame({ itemId: "p1", appId: m.id, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  regs.push(r);
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  await flush();
  pointerAt("pointermove", 340, 200);
  const ask = must(sent(win).filter((x) => x.type === "point.at").at(-1));
  say(win, { type: "point.part", seq: ask.seq, part: PARTS[m.id] });
  pointerAt("pointerdown", 340, 200);
  expect(pointPhase.value).toBe("open");
  await flush();
  return must(q<HTMLElement>('.pt-panel[role="dialog"]'));
}

describe("the rows Recipes and the Dashboard name", () => {
  it("change nothing in place while pointlive is off", () => {
    labPointLive.value = false;
    expect(appControlKind(RECIPES.id, byKey(RECIPES, "notify"))).toBeUndefined();
    expect(appControlKind(DASHBOARD.id, byKey(DASHBOARD, "inlineApprovals"))).toBeUndefined();
  });

  it("with pointlive on, When a routine finishes is a list, and Approve and deny on the dashboard is held as a guard", () => {
    expect(heldReason(RECIPES.id, byKey(RECIPES, "notify"))).toBeUndefined();
    expect(appControlKind(RECIPES.id, byKey(RECIPES, "notify"))).toBe("select");
    expect(heldReason(DASHBOARD.id, byKey(DASHBOARD, "inlineApprovals"))).toBe("guard");
    expect(appControlKind(DASHBOARD.id, byKey(DASHBOARD, "inlineApprovals"))).toBeUndefined();
  });
});

describe("the panel", () => {
  it("Routines in Recipes: When a routine finishes changes on a press, one key saved, and Undo puts it back", async () => {
    const panel = await openAppPart(RECIPES);
    expect(nameOf(panel)).toBe("Routines settings");
    expect(saveMock).not.toHaveBeenCalled();
    const sel = must(panel.querySelector<HTMLSelectElement>('[data-point-setting="notify"] select'));
    expect(sel.value).toBe("toast");
    expect([...sel.options].map((o) => o.value)).toEqual(["toast", "island", "when-needed", "none"]);
    sel.value = "island";
    act(() => { sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock).toHaveBeenLastCalledWith(RECIPES.id, { notify: "island" });
    expect(pointUndo.value.map((c) => [c.title, c.was])).toEqual([["When a routine finishes", "toast"]]);
    expect(route.value).not.toBe(`library/app/${RECIPES.id}`);
    act(() => { must([...panel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Undo")).click(); });
    await flush();
    expect(saveMock).toHaveBeenLastCalledWith(RECIPES.id, { notify: "toast" });
    expect(stored.notify).toBe("toast");
    expect(pointUndo.value).toEqual([]);
  });

  it("Routines in Recipes, pointlive off: the row only opens Recipes' settings on it, and nothing is read or saved", async () => {
    labPointLive.value = false;
    const panel = await openAppPart(RECIPES);
    expect(panel.querySelector("select, [role='switch']")).toBeNull();
    act(() => { must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="notify"]')).click(); });
    expect(route.value).toBe(`library/app/${RECIPES.id}`);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("Needs you on the Dashboard: Approve and deny on the dashboard only opens its settings, even with pointlive on", async () => {
    const panel = await openAppPart(DASHBOARD);
    expect(nameOf(panel)).toBe("Needs you settings");
    expect(panel.querySelector("select, [role='switch']")).toBeNull();
    expect(must(panel.querySelector('[data-point-held="guard"]')).textContent).toBe("Changes only in Dashboard settings, because it decides what is asked, sent, kept or shared.");
    act(() => { must(panel.querySelector<HTMLButtonElement>('button[data-point-setting="inlineApprovals"]')).click(); });
    expect(route.value).toBe(`library/app/${DASHBOARD.id}`);
    expect(saveMock).not.toHaveBeenCalled();
    expect(pointPhase.value).toBe("off");
  });
});
