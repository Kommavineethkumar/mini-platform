// @vitest-environment happy-dom
// Patch cables, the person's side: ports show in a pane header only with the lab on and two panes on screen; an output is
// picked up with a press and plugged into a fitting input with another press; Escape puts it down; the drawn cable has a
// count whose list offers Undo and Unplug.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CablePorts } from "./CablePorts";
import { CableLayer } from "./CableLayer";
import { CablesNow } from "../pages/settings/LabCables";
import { AGENT_APP, NOTES_APP } from "../state/cables";
import { cablePick, cables, cableSelection, crossings, resetCablesForTest, setCableDepsForTest } from "../state/cablesStore";
import { visibleFrames } from "../state/frames";
import { labCables, resetLabsForTest } from "../state/labs";

const B = "dev.mini.browser";
let root: HTMLElement;
let calls: { item: string; name: string; args: any }[];

const rect = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;

function Desk() {
  return h("div", { class: "panes-test", style: { position: "relative" } },
    h("div", { class: "phead" }, h(CablePorts, { app: B, item: "b1", appName: "Browser" })),
    h("div", { class: "phead" }, h(CablePorts, { app: NOTES_APP, item: "n1", appName: "Notes" })),
    h("div", { class: "phead" }, h(CablePorts, { app: AGENT_APP, item: "a1", appName: "Agent" })),
    h(CableLayer, null));
}

const q = <T extends Element = HTMLButtonElement>(sel: string) => root.querySelector<T>(sel);
const press = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click(); }); };

beforeEach(async () => {
  resetLabsForTest(); resetCablesForTest();
  calls = [];
  setCableDepsForTest({ call: async (item, name, args) => { calls.push({ item, name, args }); return { output: { ok: true } }; }, nameOf: (a) => (a === B ? "Browser" : a === NOTES_APP ? "Notes" : "Agent") });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const port = this.dataset?.cablePort ?? "";
    if (port.startsWith("b1:")) return rect(100, 10, 20, 20);
    if (port.startsWith("n1:")) return rect(500, 10, 20, 20);
    if (port.startsWith("a1:")) return rect(900, 10, 20, 20);
    return rect(0, 0, 1200, 800);
  });
  root = document.createElement("div"); document.body.append(root);
  labCables.value = true;
  visibleFrames.value = new Set(["b1", "n1", "a1"]);
  await act(async () => { render(h(Desk, null), root); });
});
afterEach(async () => {
  await act(async () => { render(null, root); }); root.remove();
  resetCablesForTest(); setCableDepsForTest(null); resetLabsForTest(); visibleFrames.value = new Set();
  vi.restoreAllMocks();
});

describe("ports", () => {
  it("an app pane shows its outputs, Notes and the Agent their inputs, with words for screen readers", () => {
    expect(q('[data-cable-port="b1:selection"]')?.getAttribute("aria-label")).toMatch(/^Browser output: Selected text/);
    expect(q('[data-cable-port="n1:note-line"]')?.getAttribute("aria-label")).toMatch(/^Notes input: New line/);
    expect(q('[data-cable-port="a1:agent-draft"]')?.getAttribute("aria-label")).toMatch(/never sent/);
    expect(q('[data-cable-port="b1:note-line"]')).toBeNull();
  });
  it("are hidden with the lab off, and with fewer than two panes on screen", async () => {
    await act(async () => { visibleFrames.value = new Set(["b1"]); });
    expect(q(".cable-port")).toBeNull();
    await act(async () => { visibleFrames.value = new Set(["b1", "n1"]); labCables.value = false; });
    expect(q(".cable-port")).toBeNull();
  });
});

describe("plugging with presses", () => {
  it("press an output, then a fitting input: the cable is plugged and drawn with its count", async () => {
    await press(q('[data-cable-port="b1:selection"]'));
    expect(cablePick.value).toMatchObject({ item: "b1", port: "selection" });
    expect(q('[data-cable-port="n1:note-line"]')?.hasAttribute("data-ready")).toBe(true);
    await press(q('[data-cable-port="n1:note-line"]'));
    expect(cables.value.map((c) => [c.from.item, c.to.item])).toEqual([["b1", "n1"]]);
    expect(cablePick.value).toBeNull();
    expect(q(".cable-line")?.getAttribute("d")).toMatch(/^M /);
    expect(q(".cable-count")?.textContent).toBe("0");
  });
  it("an input pressed with nothing picked up plugs nothing", async () => {
    await press(q('[data-cable-port="n1:note-line"]'));
    expect(cables.value).toEqual([]);
  });
  it("Escape puts a picked-up cable down", async () => {
    await press(q('[data-cable-port="b1:selection"]'));
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(cablePick.value).toBeNull();
  });
});

describe("the cable's list", () => {
  it("lists what crossed with Undo, and Unplug takes the cable away", async () => {
    vi.useFakeTimers();
    try {
      await press(q('[data-cable-port="b1:selection"]'));
      await press(q('[data-cable-port="a1:agent-draft"]'));
      cableSelection({ app: B, item: "b1" }, { text: "what the page said" });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(calls.map((c) => [c.item, c.name, c.args.text])).toEqual([["a1", "cable.in", "what the page said"]]);
      expect(q(".cable-count")?.textContent).toBe("1");
      expect(q(".cable-bead")).not.toBeNull();
      await press(q(".cable-count"));
      const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
      const undo = items.find((b) => b.textContent?.includes("Undo “what the page said”"));
      expect(undo).toBeTruthy();
      await act(async () => { undo!.click(); await Promise.resolve(); await Promise.resolve(); });
      expect(calls[1]).toMatchObject({ item: "a1", name: "cable.undo" });
      expect(crossings.value[0]!.state).toBe("undone");
      // The list stays open after an Undo, now saying it was taken back.
      expect([...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent?.includes("taken back"))).toBe(true);
      const unplug = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Disconnect");
      await press(unplug!);
      expect(cables.value).toEqual([]);
      expect(q(".cable-line")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe("Settings › Advanced › Labs, Cables now", () => {
  it("lists each cable, live or parked, with Hold and Unplug, and says what is supported", async () => {
    await press(q('[data-cable-port="b1:selection"]'));
    await press(q('[data-cable-port="n1:note-line"]'));
    const box = document.createElement("div"); document.body.append(box);
    await act(async () => { render(h(CablesNow, null), box); });
    expect(box.textContent).toMatch(/Selected text → .* · New line: connected/);
    expect(box.textContent).toContain("Supported now");
    await act(async () => { visibleFrames.value = new Set(["b1", "a1"]); });
    expect(box.textContent).toContain("waiting until both panes are on screen");
    const unplug = [...box.querySelectorAll("button")].find((b) => b.textContent === "Disconnect")!;
    await act(async () => { unplug.click(); });
    expect(cables.value).toEqual([]);
    expect(box.textContent).toContain("Nothing is connected");
    await act(async () => { render(null, box); }); box.remove();
  });
});
