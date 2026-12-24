// @vitest-environment happy-dom
// "Change it by pointing" (settings.html#point): the hub's Top band panel, "a band that is too busy". Pointing at the top bar's
// controls or its island now lists what shows there (Search button, Remote access button, Voice button), as Settings › Appearance › Top bar
// words them. With pointing alone each only opens Settings on its row; with Change it in place (labs.pointlive) each is an On and
// Off control that writes the same signal Settings does, with Undo in the panel and after it closes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { contexts, layout, route, toasts, topbarRelayChip, topbarSearchEntry, topbarVoiceButton } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { PARTS, type PartSetting } from "./partRegistry";
import { changePartSetting, closePart, openPart, pointPhase, pointUndo, resetPointForTests, startPointing, stopPointing, undoPointChange } from "./point";
import { controlFor } from "./pointControls";
import PointOverlay from "./PointOverlay";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), saveSettings: vi.fn() } };
});

function must<T>(x: T | null | undefined, what = "a value"): T {
  if (x == null) throw new Error(`expected ${what}`);
  return x;
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const panel = () => q<HTMLElement>('.pt-panel[role="dialog"]');
const rowEl = (id: string) => must(panel()?.querySelector<HTMLElement>(`[data-point-setting="${id}"]`), id);
const tab = (id: string, label: string) => must([...rowEl(id).querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === label), label);
const setting = (part: string, row: string): PartSetting => must(PARTS[part]?.settings.find((s) => s.row === row), `${part} ${row}`);
const kept = () => toasts.value.filter((t) => t.text.startsWith("Changed from pointing"));

const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };
let shell: HTMLElement;
let root: HTMLElement;
const regionEl = (id: string) => must(q<HTMLElement>(`[data-mini-region="${id}"]`), id);
async function openOn(id: string) {
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  act(() => { openPart(regionEl(id)); });
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  route.value = "";
  toasts.value = [];
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  topbarSearchEntry.value = false; topbarRelayChip.value = true; topbarVoiceButton.value = true;
  labPoint.value = true;
  shell = document.createElement("div");
  shell.innerHTML = `<header data-mini-region="shell.topband" data-mini-region-label="Top bar">
    <div data-mini-region="shell.topband.centre" data-mini-region-label="Island"></div>
    <div data-mini-region="shell.topband.right" data-mini-region-label="Top-bar controls"></div></header>`;
  document.body.appendChild(shell);
  box(regionEl("shell.topband"), 260, 0, 1140, 44);
  box(regionEl("shell.topband.centre"), 600, 6, 300, 32);
  box(regionEl("shell.topband.right"), 1000, 6, 380, 32);
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetLabsForTest(); render(null, root); });
  topbarSearchEntry.value = false; topbarRelayChip.value = true; topbarVoiceButton.value = true;
  toasts.value = [];
  shell.remove(); root.remove();
  vi.unstubAllGlobals();
});

describe("the parts that hold them", () => {
  it("the top bar's controls list Search button and Remote access button, and its island the Voice button", () => {
    expect(PARTS["shell.topband.right"]?.settings.map((s) => s.row).slice(0, 2)).toEqual(["topbar-search", "topbar-relay"]);
    expect(PARTS["shell.topband.centre"]?.settings.map((s) => s.row)).toContain("topbar-voice");
  });
});

describe("pointing alone only shows and opens", () => {
  it("each is a link that opens Settings on its row, and nothing changes", async () => {
    for (const r of ["topbar-search", "topbar-relay"]) expect(controlFor(setting("shell.topband.right", r)), r).toBeUndefined();
    expect(controlFor(setting("shell.topband.centre", "topbar-voice"))).toBeUndefined();
    await openOn("shell.topband.right");
    const link = rowEl("topbar-relay");
    expect(link.classList.contains("pt-link")).toBe(true);
    expect(link.querySelector('[role="tab"]')).toBeNull();
    // A change pressed for a row that is not live is refused.
    act(() => { changePartSetting(setting("shell.topband.right", "topbar-relay"), "off"); });
    expect(topbarRelayChip.value).toBe(true);
    expect(pointUndo.value).toEqual([]);
    act(() => { link.click(); });
    expect(pointPhase.value).toBe("off");
    expect(route.value).toContain("appearance");
    expect(topbarRelayChip.value).toBe(true);
  });
});

describe("with Change it in place", () => {
  beforeEach(() => { labPointLive.value = true; });

  it("each is an On and Off control showing what is set now", async () => {
    await openOn("shell.topband.right");
    expect(tab("topbar-search", "Off").getAttribute("aria-selected")).toBe("true");
    expect(tab("topbar-relay", "On").getAttribute("aria-selected")).toBe("true");
    expect(panel()?.textContent).toContain("Changes apply at once");
  });

  it("a press hides the Remote access button through Settings' own signal, and Undo shows it again", async () => {
    await openOn("shell.topband.right");
    act(() => { tab("topbar-relay", "Off").click(); });
    expect(topbarRelayChip.value).toBe(false);
    expect(pointUndo.value.map((s) => s.title)).toEqual(["Remote access button"]);
    act(() => { expect(undoPointChange()).toBe(true); });
    expect(topbarRelayChip.value).toBe(true);
    expect(pointUndo.value).toEqual([]);
  });

  it("turns the Search button on from the controls, and the Voice button off from the island", async () => {
    await openOn("shell.topband.right");
    act(() => { tab("topbar-search", "On").click(); });
    expect(topbarSearchEntry.value).toBe(true);
    act(() => { closePart(); });
    act(() => { openPart(regionEl("shell.topband.centre")); });
    await flush();
    act(() => { tab("topbar-voice", "Off").click(); });
    expect(topbarVoiceButton.value).toBe(false);
  });

  it("closed with changes, one press of the notice's Undo puts both back, and only once", async () => {
    await openOn("shell.topband.right");
    act(() => { tab("topbar-search", "On").click(); });
    act(() => { tab("topbar-relay", "Off").click(); });
    act(() => { stopPointing(); });
    const notice = must(kept().at(-1), "the notice");
    expect(notice.text).toBe("Changed from pointing: Search button and Remote access button.");
    const undo = must(notice.onAction, "Undo");
    act(() => { undo(); });
    await flush();
    expect(topbarSearchEntry.value).toBe(false);
    expect(topbarRelayChip.value).toBe(true);
    // Hidden again by hand: a second press of the same notice changes nothing.
    topbarRelayChip.value = false;
    act(() => { undo(); });
    await flush();
    expect(topbarRelayChip.value).toBe(false);
  });

  it("turning Change it in place off makes the rows links again", async () => {
    await openOn("shell.topband.right");
    expect(rowEl("topbar-search").querySelector('[role="tab"]')).not.toBeNull();
    act(() => { labPointLive.value = false; });
    await flush();
    expect(rowEl("topbar-search").classList.contains("pt-link")).toBe(true);
  });
});
