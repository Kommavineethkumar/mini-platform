// @vitest-environment happy-dom
// "Change it by pointing" (settings.html#point): the hub's Top band panel and its pane names. Pointing at the whole top bar now lists
// what shows in it first (Search button, Remote access button, Voice button), as the hub's band panel does, not only on its inner controls. With
// pointing alone each row only opens Settings on its row; with Change it in place (labs.pointlive) each is an On and Off control with
// Undo. And a pane's parts are named by the pane, as the hub names them ("Notes pane", "Notes pane header"), with two panes of one app
// told apart by their number in reading order ("Notes pane 2").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, route, toasts, topbarRelayChip, topbarSearchEntry, topbarVoiceButton } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labPoint, labPointLive, resetLabsForTest } from "../../state/labs";
import { PARTS } from "./partRegistry";
import { closePart, openPart, partName, pointPhase, pointUndo, resetPointForTests, startPointing, stopPointing, undoPointChange } from "./point";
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
const panelName = () => { const id = panel()?.getAttribute("aria-labelledby"); return id ? document.getElementById(id)?.textContent ?? "" : ""; };
const rowEl = (id: string) => must(panel()?.querySelector<HTMLElement>(`[data-point-setting="${id}"]`), id);
const rowIds = () => [...(panel()?.querySelectorAll<HTMLElement>("[data-point-setting]") ?? [])].map((r) => r.dataset.pointSetting);
const tab = (id: string, label: string) => must([...rowEl(id).querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === label), label);
const kept = () => toasts.value.filter((t) => t.text.startsWith("Changed from pointing"));
const box = (el: Element, x: number, y: number, w: number, hh: number) => { el.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, toJSON() {} }) as DOMRect; };

const NOTES = "dev.mini.notes";
const AGENT = "dev.mini.agent";
let shell: HTMLElement;
let root: HTMLElement;
const el = (sel: string) => must(q<HTMLElement>(sel), sel);
const pane = (id: string, x: number) => `<div class="pane" data-pane="${id}">`
  + `<div class="phead" data-mini-region="shell.pane-header" data-mini-region-label="Pane header"></div>`
  + `<div class="pbody" data-mini-region="shell.pane-body" data-mini-region-label="Pane body"><div data-x="${x}"></div></div></div>`;
async function openOn(target: HTMLElement) {
  act(() => { expect(startPointing()).toBe(true); render(h(PointOverlay, {}), root); });
  act(() => { openPart(target); });
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  layout.value = emptyLayout();
  route.value = "";
  toasts.value = [];
  apps.value = [
    { id: NOTES, enabled: true, manifest: { name: "Notes", views: [] } },
    { id: AGENT, enabled: true, manifest: { name: "Agent", views: [] } },
  ] as never;
  contexts.value = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as never;
  topbarSearchEntry.value = false; topbarRelayChip.value = true; topbarVoiceButton.value = true;
  labPoint.value = true;
  shell = document.createElement("div");
  shell.className = "shell";
  shell.innerHTML = `<header data-mini-region="shell.topband" data-mini-region-label="Top bar">
    <div data-mini-region="shell.topband.right" data-mini-region-label="Top-bar controls"></div></header>${pane("a", 0)}${pane("b", 1)}${pane("c", 2)}`;
  document.body.appendChild(shell);
  box(el('[data-mini-region="shell.topband"]'), 260, 0, 1140, 44);
  box(el('[data-mini-region="shell.topband.right"]'), 1000, 6, 380, 32);
  // Three panes side by side, drawn in the DOM in another order than they read, so the number comes from where each is.
  const at: Record<string, number> = { a: 1000, b: 300, c: 650 };
  for (const [id, x] of Object.entries(at)) {
    box(el(`.pane[data-pane="${id}"]`), x, 50, 340, 700);
    box(el(`.pane[data-pane="${id}"] .phead`), x, 50, 340, 36);
    box(el(`.pane[data-pane="${id}"] .pbody`), x, 86, 340, 664);
  }
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { resetPointForTests(); resetLabsForTest(); render(null, root); });
  topbarSearchEntry.value = false; topbarRelayChip.value = true; topbarVoiceButton.value = true;
  toasts.value = [];
  apps.value = [];
  layout.value = emptyLayout();
  shell.remove(); root.remove();
  vi.unstubAllGlobals();
});

describe("the whole top bar lists what shows in it", () => {
  it("leads with Search button, Remote access button and Voice button, in the hub's order, then its look, and keeps to six", () => {
    const rows = must(PARTS["shell.topband"], "Top bar").settings.map((s) => s.row);
    expect(rows.slice(0, 3)).toEqual(["topbar-search", "topbar-relay", "topbar-voice"]);
    expect(rows).toContain("look");
    expect(rows.length).toBeLessThanOrEqual(6);
  });

  it("with pointing alone each is a link: a press opens Settings on its row for the Top bar, and nothing changes", async () => {
    await openOn(el('[data-mini-region="shell.topband"]'));
    expect(panelName()).toBe("Top bar settings");
    expect(rowIds().slice(0, 3)).toEqual(["topbar-search", "topbar-relay", "topbar-voice"]);
    for (const r of ["topbar-search", "topbar-relay", "topbar-voice"]) {
      expect(rowEl(r).classList.contains("pt-link"), r).toBe(true);
      expect(rowEl(r).querySelector('[role="tab"]'), r).toBeNull();
    }
    act(() => { rowEl("topbar-voice").click(); });
    await flush();
    expect(pointPhase.value).toBe("off");
    const page = layout.value.items.find((i) => i.viewId === "settings");
    expect(page?.params).toMatchObject({ section: "appearance", row: "topbar-voice", part: "shell.topband", partName: "Top bar" });
    expect(topbarVoiceButton.value).toBe(true);
    expect(topbarRelayChip.value).toBe(true);
    expect(topbarSearchEntry.value).toBe(false);
  });

  describe("with Change it in place", () => {
    beforeEach(() => { labPointLive.value = true; });

    it("each is an On and Off control on the whole bar, a press changes it through Settings' own signal, and Undo puts it back", async () => {
      await openOn(el('[data-mini-region="shell.topband"]'));
      expect(tab("topbar-search", "Off").getAttribute("aria-selected")).toBe("true");
      expect(tab("topbar-voice", "On").getAttribute("aria-selected")).toBe("true");
      act(() => { tab("topbar-voice", "Off").click(); });
      expect(topbarVoiceButton.value).toBe(false);
      expect(pointUndo.value.map((s) => s.title)).toEqual(["Voice button"]);
      act(() => { expect(undoPointChange()).toBe(true); });
      expect(topbarVoiceButton.value).toBe(true);
    });

    it("closed with changes, the notice's Undo puts the bar back as it was", async () => {
      await openOn(el('[data-mini-region="shell.topband"]'));
      act(() => { tab("topbar-search", "On").click(); });
      act(() => { tab("topbar-relay", "Off").click(); });
      act(() => { stopPointing(); });
      const notice = must(kept().at(-1), "the notice");
      expect(notice.text).toBe("Changed from pointing: Search button and Remote access button.");
      act(() => { must(notice.onAction, "Undo")(); });
      await flush();
      expect(topbarSearchEntry.value).toBe(false);
      expect(topbarRelayChip.value).toBe(true);
    });
  });
});

describe("a pane's parts are named by the pane", () => {
  const body = (id: string) => el(`.pane[data-pane="${id}"] .pbody`);
  const head = (id: string) => el(`.pane[data-pane="${id}"] .phead`);

  it("one pane of an app is that app's pane, and its header the pane's header", () => {
    layout.value = { mode: 2, items: [{ id: "a", appId: NOTES, viewId: "main", slot: "pane" }, { id: "b", appId: AGENT, viewId: "main", slot: "pane" }] };
    expect(partName(body("a"))).toBe("Notes pane");
    expect(partName(head("a"))).toBe("Notes pane header");
    expect(partName(body("b"))).toBe("Agent pane");
  });

  it("two panes of one app take their number in reading order, left to right", () => {
    layout.value = { mode: 3, items: [
      { id: "a", appId: NOTES, viewId: "main", slot: "pane" },
      { id: "b", appId: NOTES, viewId: "main", slot: "pane" },
      { id: "c", appId: AGENT, viewId: "main", slot: "pane" },
    ] };
    // b sits at the left, a at the right: b is the first Notes pane.
    expect(partName(body("b"))).toBe("Notes pane 1");
    expect(partName(body("a"))).toBe("Notes pane 2");
    expect(partName(head("a"))).toBe("Notes pane 2 header");
    expect(partName(body("c"))).toBe("Agent pane");
  });

  it("a pane with no app it knows keeps the region's own label", () => {
    layout.value = { mode: 1, items: [{ id: "a", appId: "dev.someone.else", viewId: "main", slot: "pane" }] };
    expect(partName(body("a"))).toBe("Pane body");
    expect(partName(head("b"))).toBe("Pane header");
  });

  it("the panel and the route name the pane, so Settings shows that pane's rows under its name", async () => {
    layout.value = { mode: 2, items: [{ id: "a", appId: NOTES, viewId: "main", slot: "pane" }, { id: "b", appId: NOTES, viewId: "main", slot: "pane" }] };
    await openOn(head("a"));
    expect(panelName()).toBe("Notes pane 2 header settings");
    expect(q(".pt-tag")?.textContent).toContain("Notes pane 2 header");
    act(() => { closePart(); });
    act(() => { openPart(body("b")); });
    await flush();
    expect(panelName()).toBe("Notes pane 1 settings");
    const open = must([...must(panel(), "panel").querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Open in Settings"), "Open in Settings");
    act(() => { open.click(); });
    await flush();
    const page = layout.value.items.find((i) => i.viewId === "settings");
    expect(page?.params).toMatchObject({ part: "shell.pane-body", partName: "Notes pane 1" });
  });
});
