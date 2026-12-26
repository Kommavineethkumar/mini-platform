// @vitest-environment happy-dom
// BLD-05: designing a widget tile in the Widget tab — its data action and sizes — and the manifest and tile that follow.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { revive } from "../src/core/edit";
import { draftToManifest } from "../src/core/generate";
import { Store } from "../src/core/persist";
import { dataActions, designWidget, reviveWidgetDesign, setWidgetDesign, toggleSize } from "../src/core/widgetDesign";
import { App, type Host } from "../src/ui/App";

const widgetsOf = (m: Record<string, unknown>) => m.widgets as { id: string; action: string; sizes?: string[]; defaultSize?: string }[];

describe("widget design, pure", () => {
  it("offers only the actions that change nothing", () => {
    const ids = dataActions(draftToManifest(draftOf("focus"))).map((a) => a.id);
    expect(ids).toContain("focus.today.v1");
    expect(ids).toContain("focus.widget.today.v1");
    expect(ids).not.toContain("focus.session.log.v1");
  });

  it("lays the chosen action and sizes over the blueprint's widget", () => {
    let d = setWidgetDesign(draftOf("focus"), "today", { action: "focus.today.v1" });
    d = setWidgetDesign(d, "today", { sizes: ["s", "m", "l"], defaultSize: "l" });
    const w = widgetsOf(draftToManifest(d))[0];
    expect(w).toMatchObject({ id: "today", action: "focus.today.v1", sizes: ["s", "m", "l"], defaultSize: "l" });
  });

  it("ignores an action that is gone or changes something, and keeps the default size among the offered ones", () => {
    const actions = [{ id: "a.read.v1", sideEffect: "none" }];
    const base = { id: "w", action: "a.read.v1", sizes: ["s", "m"], defaultSize: "m" };
    expect(designWidget(base, { action: "a.gone.v1" }, actions).action).toBe("a.read.v1");
    expect(designWidget(base, { sizes: ["s", "l"] }, actions)).toMatchObject({ sizes: ["s", "l"], defaultSize: "s" });
    expect(designWidget(base, { defaultSize: "l" }, actions).defaultSize).toBe("m");
    const write = setWidgetDesign(draftOf("focus"), "today", { action: "focus.session.log.v1" });
    expect(widgetsOf(draftToManifest(write))[0]?.action).toBe("focus.widget.today.v1");
  });

  it("never takes away the last size, and drops a choice set that is empty", () => {
    expect(toggleSize(["s"], "s", false)).toEqual(["s"]);
    expect(toggleSize(["m", "s"], "l", true)).toEqual(["s", "m", "l"]);
    const d = setWidgetDesign(setWidgetDesign(draftOf("focus"), "today", { action: "focus.today.v1" }), "today", { action: undefined });
    expect(d.widgetDesign).toBeUndefined();
  });

  it("leaves a draft with no choices exactly as before", () => {
    expect(JSON.stringify(draftToManifest(draftOf("live")))).toBe(JSON.stringify(draftToManifest({ ...draftOf("live"), widgetDesign: undefined })));
  });

  it("survives a save and a reload, and drops what is not a choice", () => {
    const d = setWidgetDesign(draftOf("focus"), "today", { sizes: ["m", "l"], defaultSize: "l" });
    expect(revive(JSON.parse(JSON.stringify(d)), "focus").widgetDesign).toEqual({ today: { sizes: ["m", "l"], defaultSize: "l" } });
    expect(reviveWidgetDesign({ today: { sizes: ["xxl"], defaultSize: 4, action: "" }, x: 5 })).toBeUndefined();
    expect(reviveWidgetDesign([1])).toBeUndefined();
  });
});

describe("Widget tab", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); });

  async function openWidget(id: string) {
    const host: Host = { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {} };
    await act(async () => { render(h(App, { initial: draftOf(id), host }), root); });
    const b = [...root.querySelectorAll(".bd-side button")].find((x) => x.textContent?.trim().startsWith("Home widget")) as HTMLElement;
    await act(async () => { b.click(); });
    await vi.waitFor(() => expect(root.querySelector("[data-widget-sim]")).toBeTruthy());
  }
  const select = (label: string) => [...root.querySelectorAll("select")].find((s) => s.closest("div")?.querySelector("label")?.textContent === label) as HTMLSelectElement;

  it("shows the data action, the default size and the sizes it offers", async () => {
    await openWidget("focus");
    const group = root.querySelector('[aria-label="Design the widget"]');
    if (!group) throw new Error("no design row");
    expect(select("Data action").value).toBe("focus.widget.today.v1");
    expect([...select("Data action").options].map((o) => o.value)).not.toContain("focus.session.log.v1");
    const boxes = [...group.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true, false]);
  });

  it("offering Large adds it to the manifest's sizes and the default size list", async () => {
    await openWidget("focus");
    const large = [...root.querySelectorAll(".wd-sizes label")].find((l) => l.textContent?.includes("Large"))?.querySelector("input");
    await act(async () => { large?.click(); });
    expect([...select("Default size").options].map((o) => o.value)).toEqual(["s", "m", "l"]);
    await act(async () => { const s = select("Default size"); s.value = "l"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(select("Default size").value).toBe("l");
  });

  it("picking another action re-runs the tile with it", async () => {
    await openWidget("focus");
    await act(async () => { const s = select("Data action"); s.value = "focus.today.v1"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(root.querySelector("[data-widget-sim]")?.textContent).toContain("focus.today.v1"));
  });
});
