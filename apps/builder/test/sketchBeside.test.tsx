// @vitest-environment happy-dom
// The sketch beside the app (Trail, Labs; ui/SketchBeside.tsx): an app made from a sketch gets a quiet "Sketch" toggle in the
// preview's bar that opens a narrow panel beside the app, the sketch part for part against the app's parts now. A row the app has
// outlines that part in the preview while hovered or focused; a part not in the app yet has Add it, which fills the chat box the
// way the "From the sketch" note's Add them does. Escape and Close give the focus back to the toggle. No sketch, or the lab off:
// no toggle.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkScreen } from "@mini/sdk";
import { applyFrameHidden } from "@mini/kit";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { useSketchBeside, type UseSketchBeside } from "../src/ui/SketchBeside";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "button", t: "Log in" }, { k: "field", t: "Name" }, { k: "button", t: "Export" }];
const PARTS: UseSketchBeside["parts"] = [{ kind: "heading", text: "Tally" }, { kind: "button", text: "Sign in" }, { kind: "field", text: "Name" }, { kind: "heading", text: "Totals" }];

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); document.documentElement.setAttribute("data-motion", "full"); });
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.documentElement.removeAttribute("data-motion");
  applyFrameHidden(false);
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
/** Waits for the lazily loaded preview to draw its bar. */
const stageBar = async () => {
  for (let i = 0; i < 100 && !root.querySelector(".bd-stage-bar"); i++) await settle();
  return root.querySelector(".bd-stage-bar");
};
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const toggle = () => root.querySelector<HTMLButtonElement>("button.bd-sb-toggle");
const panel = () => root.querySelector<HTMLElement>("aside.bd-sb");
const rows = () => [...root.querySelectorAll<HTMLElement>(".bd-sb-row")];

function Harness(o: UseSketchBeside) {
  const sb = useSketchBeside(o);
  return h("div", null, h("div", { class: "bar" }, sb?.toggle ?? null), h("div", { class: "bd-stage-view phone" }, sb?.panel ?? null));
}
function draw(o: Partial<UseSketchBeside> = {}) {
  const p: UseSketchBeside = { on: true, sketch: SCREEN, parts: PARTS, project: PROJECT, onPoint: vi.fn(), onAdd: vi.fn(), ...o };
  act(() => { render(h(Harness, p), root); });
  return p;
}
const open = async () => { const t = toggle(); t?.focus(); await act(async () => { t?.click(); }); };

describe("The sketch beside the app", () => {
  it("is one quiet toggle that opens the panel, closed at first", async () => {
    draw();
    const t = toggle();
    expect(t?.textContent).toBe("Sketch");
    expect(t?.getAttribute("aria-expanded")).toBe("false");
    expect(panel()).toBeNull();
    await open();
    expect(t?.getAttribute("aria-expanded")).toBe("true");
    expect(t?.getAttribute("aria-controls")).toBe(panel()?.id);
    expect(document.activeElement).toBe(panel());
    expect(panel()?.querySelector("h3")?.textContent).toBe("The sketch");
  });

  it("lists the sketch part for part in page order, then what only the app has, with one plain summary", async () => {
    draw();
    await open();
    expect(panel()?.querySelector(".bd-sb-sum")?.textContent).toBe("3 of 4 sketched parts are in the app; 1 has other words.");
    expect(rows().map((r) => r.querySelector(".bd-sb-words")?.textContent)).toEqual(["Tally", "Sketch: Log in · App: Sign in", "Name", "Export", "Totals"]);
    expect(rows().map((r) => r.querySelector(".bd-sb-meta")?.textContent)).toEqual([
      "Heading · In the app", "Button · Other words in the app", "Field · In the app", "Button · Not in the app yet", "Heading · Added in the app",
    ]);
    const lists = panel()?.querySelectorAll("ol") ?? [];
    expect([...lists].map((l) => l.getAttribute("aria-label"))).toEqual(["Sketched parts", "Added in the app"]);
    // Only the part not in the app yet has an action.
    expect(rows().map((r) => Boolean(r.querySelector(".bd-sb-add")))).toEqual([false, false, false, true, false]);
  });

  it("outlines a part the app has while it is hovered or focused, by the app's own words, and clears it on leave and blur", async () => {
    const p = draw();
    await open();
    const point = p.onPoint as ReturnType<typeof vi.fn>;
    const [tally, renamed, , missing, added] = rows();
    await act(async () => { tally?.dispatchEvent(new PointerEvent("pointerenter")); });
    expect(point).toHaveBeenLastCalledWith("Tally");
    await act(async () => { tally?.dispatchEvent(new PointerEvent("pointerleave")); });
    expect(point).toHaveBeenLastCalledWith(null);
    await act(async () => { renamed?.querySelector<HTMLButtonElement>("button")?.focus(); });
    expect(point).toHaveBeenLastCalledWith("Sign in");
    await act(async () => { added?.querySelector<HTMLButtonElement>("button")?.focus(); });
    expect(point).toHaveBeenLastCalledWith("Totals");
    // A part not in the app yet outlines nothing; moving there takes the outline away.
    point.mockClear();
    await act(async () => { missing?.querySelector<HTMLButtonElement>(".bd-sb-add")?.focus(); });
    expect(point).toHaveBeenCalledWith(null);
    expect(point).not.toHaveBeenCalledWith("Export");
    await act(async () => { missing?.dispatchEvent(new PointerEvent("pointerenter")); });
    expect(point).not.toHaveBeenCalledWith("Export");
  });

  it("Add it asks for that one part where the sketch has it, the way the note's Add them does", async () => {
    const p = draw();
    await open();
    const add = button("Add it: Button “Export”");
    expect(add?.textContent).toBe("Add it");
    await act(async () => { add?.click(); });
    expect(p.onAdd).toHaveBeenCalledWith("Add the part from the sketch that isn't in the app yet, where the sketch has it: a button “Export” after the field “Name”.");
  });

  it("Escape and Close shut it and give the focus back to the toggle, taking the outline with it", async () => {
    const p = draw();
    await open();
    await act(async () => { rows()[0]?.querySelector<HTMLButtonElement>("button")?.focus(); });
    expect(p.onPoint).toHaveBeenLastCalledWith("Tally");
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(toggle());
    expect(p.onPoint).toHaveBeenLastCalledWith(null);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    await open();
    await act(async () => { button("Close the sketch")?.click(); });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(toggle());
    // The toggle also closes it.
    await open();
    await act(async () => { toggle()?.click(); });
    expect(panel()).toBeNull();
  });

  it("opens with a small slide, and simply appears with reduced motion or in a hidden frame", async () => {
    draw();
    await open();
    expect(panel()?.hasAttribute("data-still")).toBe(false);
    await act(async () => { toggle()?.click(); });
    document.documentElement.setAttribute("data-motion", "reduced");
    await open();
    expect(panel()?.hasAttribute("data-still")).toBe(true);
    await act(async () => { toggle()?.click(); });
    document.documentElement.setAttribute("data-motion", "full");
    applyFrameHidden(true);
    await open();
    expect(panel()?.hasAttribute("data-still")).toBe(true);
  });

  it("closes when another app opens", async () => {
    const p = draw();
    await open();
    draw({ ...p, project: "2c9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" });
    expect(panel()).toBeNull();
    expect(toggle()).not.toBeNull();
  });

  it("shows nothing with the lab off, no sketch, an empty or malformed sketch, or an app not built yet", () => {
    for (const o of [
      { on: false }, { sketch: null }, { sketch: undefined }, { sketch: [] }, { sketch: [{ k: "image", t: "Logo" }] as unknown as WorkScreen }, { parts: null },
    ] satisfies Partial<UseSketchBeside>[]) {
      draw(o);
      expect(toggle()).toBeNull();
      expect(panel()).toBeNull();
    }
  });
});

// ------------------------------------------------------------------ in Builder

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main>${body}</main></body></html>`;
async function appDraft(body = "<h1>Tally</h1><button>Sign in</button><label>Name <input></label><h2>Totals</h2>"): Promise<Draft> {
  const app = await commit(undefined, { html: page(body), header, ask: "Count things", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: PROJECT };
}
const model: HostModel = { complete: vi.fn(async function* () { yield { type: "done" as const }; }), catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });
function fakeHost(settings: Record<string, unknown>, kept: unknown) {
  const reads = vi.fn(async () => kept);
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => settings,
    onViewParams: () => () => {},
    handoffsSeen: { get: async () => [], set: async () => {} },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }],
    feedback: {
      source: () => ({ ask: async () => ({ canvas: null, creative: null }), answer: async () => true, rest: () => {} }),
      done: { get: async () => undefined, set: async () => {} },
      sketches: { get: reads, set: async () => {} },
    },
  };
  return { host, reads };
}
const KEPT = { v: 1, projects: [{ project: PROJECT, at: 50, title: "Tally sketch", screen: SCREEN, back: { go: "f1:2" } }] };

describe("The sketch beside the app, in Builder (Labs, Trail)", () => {
  it("puts the toggle in the preview's bar, opens the panel beside the app, and Add it fills the chat box and waits", async () => {
    const f = fakeHost({ labsTrail: true }, KEPT);
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    expect(await stageBar()).not.toBeNull();
    const t = toggle();
    expect(t?.closest(".bd-stage-bar")).not.toBeNull();
    await act(async () => { t?.click(); });
    await settle();
    expect(panel()?.parentElement?.classList.contains("bd-stage-view")).toBe(true);
    expect(panel()?.querySelector(".bd-sb-sum")?.textContent).toBe("3 of 4 sketched parts are in the app; 1 has other words.");
    await act(async () => { button("Add it: Button “Export”")?.click(); });
    await settle();
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    expect(box?.value).toBe("Add the part from the sketch that isn't in the app yet, where the sketch has it: a button “Export” after the field “Name”.");
    expect(model.complete).not.toHaveBeenCalled();
  });

  it("shows no toggle for an app made from no sketch, and with the lab off reads nothing and shows nothing", async () => {
    const none = fakeHost({ labsTrail: true }, { v: 1, projects: [] });
    await act(async () => { render(h(App, { initial: await appDraft(), host: none.host }), root); });
    expect(await stageBar()).not.toBeNull();
    expect(toggle()).toBeNull();
    act(() => { render(null, root); });
    const off = fakeHost({}, KEPT);
    await act(async () => { render(h(App, { initial: await appDraft(), host: off.host }), root); });
    expect(await stageBar()).not.toBeNull();
    expect(toggle()).toBeNull();
    expect(panel()).toBeNull();
    expect(off.reads).not.toHaveBeenCalled();
  });
});
