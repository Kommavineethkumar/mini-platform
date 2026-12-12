// @vitest-environment happy-dom
// "Change it by pointing" (settings.html#point): the count. The hub names a part's settings out of all of Mini's ("5 of 143
// settings") and says, while pointing, how much there is ("Pointing: 143 settings, 5 targets"). Round seventy-three left that count
// unbuilt. Now the total is counted from the rows Settings opens (never written down), the tag and the panel say a part's share of
// it, and the layer's top line says the total and how many parts can be picked. Only words: nothing is changed or opened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { politeText } from "../../state/announce";
import { apps, contexts, layout, route } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, resetLabsForTest } from "../../state/labs";
import { ROW_IDS } from "../../pages/settings/search";
import { openPart, pointPhase, pointTarget, resetPointForTests, startPointing, stopPointing } from "./point";
import { resetPointFrameForTests } from "./pointFrame";
import { PARTS, allPartSettings } from "./partRegistry";
import { SETTINGS_TOTAL, partOfTotal, partStyleWords, pointingWords, settingsTotal } from "./pointCount";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), settings: vi.fn(async () => ({})), saveSettings: vi.fn() } };
});

function must<T>(x: T | null | undefined, what = "a value"): T {
  if (x == null) throw new Error(`expected ${what}`);
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
const panelLine = () => { const id = panel()?.getAttribute("aria-describedby")?.split(" ")[0]; return id ? document.getElementById(id)?.textContent ?? "" : ""; };
const pointerAt = (type: string, x: number, y: number) => act(() => { must(q(".pt"), "the layer").dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true })); });
async function drawn() {
  act(() => { render(pointPhase.peek() === "off" ? null : h(PointOverlay, {}), root); });
  await flush();
}

let shell: HTMLElement;
let root: HTMLElement;
let said: string[] = [];
let unsay: () => void = () => {};
const wasSaid = (part: string) => said.some((t) => t.includes(part));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  route.value = "";
  localStorage.clear();
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  apps.value = [];
  // The top bar across, the sidebar down the left, and a pane body: three parts on the map.
  shell = document.createElement("div"); shell.className = "shell";
  shell.innerHTML = '<div data-mini-region="shell.topband"></div><div data-mini-region="shell.sidebar"></div>'
    + '<div class="pane" data-pane="p1"><div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"></div></div>';
  document.body.appendChild(shell);
  box(must(q('[data-mini-region="shell.topband"]')), 260, 0, 1140, 44);
  box(must(q('[data-mini-region="shell.sidebar"]')), 0, 0, 260, 900);
  box(must(q('[data-mini-region="shell.pane-body"]')), 300, 100, 800, 600);
  labPoint.value = true;
  said = [];
  unsay = politeText.subscribe((t) => { if (t) said.push(t); });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetPointFrameForTests(); resetLabsForTest(); render(null, root); });
  unsay();
  root.remove(); shell.remove(); localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("Mini's settings, counted", () => {
  it("counts each row Settings opens once, in the sections it shows by default", () => {
    // Two ids for "theme" count once; Labs, About, a section shown only with its own lab (Hand-off) and an unknown one do not count.
    expect(settingsTotal({
      appearance: { theme: "theme", "dark mode": "theme", accent: "accent" },
      general: { "start page": "start-page" },
      labs: { stain: "lab-stain" },
      about: { licence: "licence" },
      handoff: { cairn: "keep-stones" },
      nowhere: { x: "x" },
    })).toBe(3);
    expect(settingsTotal({})).toBe(0);
  });

  it("is the real Settings window's count, never a written-down number, and holds every row a part lists", () => {
    expect(SETTINGS_TOTAL).toBe(settingsTotal(ROW_IDS));
    expect(SETTINGS_TOTAL).toBeGreaterThan(100);
    const labs = new Set(Object.values(ROW_IDS.labs ?? {})).size;
    const all = Object.values(ROW_IDS).reduce((n, ids) => n + new Set(Object.values(ids)).size, 0);
    expect(SETTINGS_TOTAL).toBeLessThan(all - labs + 1);
    // Every row the part registry names lives in a counted section, and no part lists more than the total.
    for (const { setting } of allPartSettings()) expect(["appearance", "general", "notifications"]).toContain(setting.section);
    for (const p of Object.values(PARTS)) expect(p.settings.length).toBeLessThanOrEqual(SETTINGS_TOTAL);
  });

  it("words a part's share and the pointing line, and falls back to the old words with the lab off", () => {
    expect(partOfTotal(3)).toBe(`3 of ${SETTINGS_TOTAL} settings`);
    expect(partStyleWords(1)).toBe(`1 of Mini's ${SETTINGS_TOTAL} settings style this part`);
    expect(pointingWords(1)).toBe(`Pointing: ${SETTINGS_TOTAL} settings, 1 part`);
    expect(pointingWords(5)).toBe(`Pointing: ${SETTINGS_TOTAL} settings, 5 parts`);
    expect(pointingWords(0)).toBe("");
    labPoint.value = false;
    expect(partOfTotal(1)).toBe("1 setting");
    expect(partOfTotal(3)).toBe("3 settings");
    expect(partStyleWords(3)).toBe("3 settings style this part");
    expect(pointingWords(5)).toBe("");
  });
});

describe("the count while pointing", () => {
  it("says the total and the parts on the map, then each part's share on its tag and its panel, changing nothing", async () => {
    act(() => { expect(startPointing()).toBe(true); });
    await drawn();
    const tally = must(q<HTMLElement>(".pt-hint [data-point-tally]"), "the tally");
    expect(tally.textContent).toBe(`Pointing: ${SETTINGS_TOTAL} settings, 3 parts`);
    expect(must(q(".pt-hint")).getAttribute("aria-hidden")).toBe("true");
    expect(wasSaid(`Pointing: ${SETTINGS_TOTAL} settings, 3 parts.`)).toBe(true);
    // The sidebar names five of Mini's settings, on its tag and when it is said.
    const sidebar = must(PARTS["shell.sidebar"]).settings.length;
    pointerAt("pointermove", 100, 300);
    await flush();
    expect(pointTarget.value).toBe(q('[data-mini-region="shell.sidebar"]'));
    expect(must(q(".pt-tag .pt-n")).textContent).toBe(`${sidebar} of ${SETTINGS_TOTAL} settings`);
    expect(wasSaid(`Sidebar. ${sidebar} of ${SETTINGS_TOTAL} settings.`)).toBe(true);
    // Its panel's line, read with the panel, says the same share.
    act(() => { openPart(must(pointTarget.peek())); });
    await flush();
    expect(panelLine()).toContain(`${sidebar} of Mini's ${SETTINGS_TOTAL} settings style this part`);
    expect(wasSaid(`${sidebar} of Mini's ${SETTINGS_TOTAL} settings style this part.`)).toBe(true);
    // A panel open: the top line is gone with the hint.
    expect(q("[data-point-tally]")).toBeNull();
    // Only words: nothing saved, no page opened.
    expect(vi.mocked(api.saveSettings)).not.toHaveBeenCalled();
    expect(vi.mocked(api.saveCoreSettings)).not.toHaveBeenCalled();
    expect(route.value).toBe("");
    act(() => { stopPointing(); });
    await drawn();
    expect(q("[data-point-tally]")).toBeNull();
  });

  it("counts only the parts that can be picked: a collapsed sidebar leaves the map", async () => {
    box(must(q('[data-mini-region="shell.sidebar"]')), 0, 0, 0, 900);
    act(() => { startPointing(); });
    await drawn();
    expect(must(q("[data-point-tally]")).textContent).toBe(`Pointing: ${SETTINGS_TOTAL} settings, 2 parts`);
  });
});
