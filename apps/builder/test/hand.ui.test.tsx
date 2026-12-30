// @vitest-environment happy-dom
// Click to edit, the panel on the stage (ui/HandPanel.tsx): a picked part opens it, a change shows at once, one Undo takes one back,
// and Done keeps all of them as one version.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { pageOf } from "../src/core/hand";
import type { Pointed } from "../src/core/point";
import type { AppDraft, Draft } from "../src/core/types";
import { placePanel } from "../src/ui/HandPanel";
import { AppStage } from "../src/ui/PreviewPane";

const PAGE = pageOf("<!doctype html><html><head><title>Habits</title><style>:root { --accent: #6d5efc; }</style></head><body><h1>Habits</h1><button id=\"add\" type=\"button\">Add</button></body></html>");

describe("the panel beside a picked part", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

  const app: AppDraft = { html: PAGE, header: { name: "Habits" } as AppDraft["header"], turns: [{ id: "a", at: 1, ask: "habits", sha: "s1", status: "done", fixes: 0, added: [] }], head: 0, snapshots: { s1: PAGE } };
  const draft: Draft = { ...draftOf("focus"), app };
  const onKeep = vi.fn(async () => true), onAsk = vi.fn(), onList = vi.fn(), onPointed = vi.fn();
  const show = (busy = false, pins: readonly Pointed[] = []) => act(() => {
    render(h(AppStage, {
      draft, theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: vi.fn(),
      point: { on: true, onToggle: vi.fn(), pins, onPointed }, look: { onKeep: vi.fn(), busy: false }, hand: { onKeep, onAsk, onList, busy, held: { current: null } },
    } as never), root);
  });
  const frame = () => root.querySelector('iframe[title="Your app"]') as HTMLIFrameElement;
  const says = async (part: Record<string, unknown>) => {
    const channel = /"channel":"([0-9-]+)"/.exec(frame().getAttribute("srcdoc") ?? "")?.[1];
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: frame().contentWindow, origin: "null", data: { miniPreview: 1, channel, payload: JSON.stringify({ type: "pointed", kind: part.kind, text: part.name, path: part.path, html: "<h1>", part }) } } as MessageEventInit));
    });
  };
  const H1 = PAGE.indexOf("<h1");
  const heading = { kind: "heading", name: "Habits", path: "body > h1", at: { src: H1, rel: "" }, count: 1, texts: [{ src: H1, n: 0, text: "Habits" }], now: { color: "rgb(0, 0, 0)", background: "transparent", size: 24, weight: 600 }, up: "", box: { x: 0, y: 0, w: 200, h: 30 }, palette: [] };
  const panel = () => root.querySelector<HTMLElement>(".bd-hand");
  const button = (name: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name) as HTMLButtonElement;
  const press = (name: string) => act(async () => { button(name).click(); });

  it("changes words and look, undoes one, and keeps the rest as one version", async () => {
    show();
    await says(heading);
    expect(panel()?.getAttribute("aria-label")).toBe("Change the heading “Habits”");
    expect(onPointed).not.toHaveBeenCalled();
    const box = panel()?.querySelector(".bd-hand-words input") as HTMLInputElement;
    await act(async () => { box.value = "Good habits"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Look");
    await press("Bold");
    await press("Hide it");
    expect(panel()?.textContent).toContain("It is faint here");
    await press("Undo");
    expect(panel()?.textContent).not.toContain("It is faint here");
    await press("Done");
    expect(panel()).toBeNull();
    expect(onKeep).toHaveBeenCalledTimes(1);
    const [from, html, ask, say] = onKeep.mock.calls[0] as unknown as string[];
    expect(from).toBe(PAGE);
    expect(html).toContain(">Good habits</h1>");
    expect(html).toContain("font-weight: 700");
    expect(html).not.toContain("display: none !important");
    expect(ask).toBe("Change the heading “Habits” by hand");
    expect(say).toContain("words and weight");
  });

  const say = async (words: string, key: KeyboardEventInit | null = null) => {
    const box = panel()?.querySelector(".bd-hand-askbox input") as HTMLInputElement;
    await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
    if (key) await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...key })); });
  };
  const does = () => panel()?.querySelector(".bd-hand-does")?.textContent;

  it("does a plain ask at once, without the model, and says so before Enter", async () => {
    onKeep.mockClear(); onAsk.mockClear();
    show();
    await says(heading);
    await say("make it blue and bold");
    expect(does()).toBe("Enter makes the text blue and bold, right away.");
    await say("make it blue and bold", {});
    expect(does()).toBe("Done. Undo takes it back.");
    await say("change it to “Good habits”", {});
    expect(panel()?.querySelector<HTMLInputElement>(".bd-hand-words input")?.value).toBe("Good habits");
    await press("Done");
    expect(onAsk).not.toHaveBeenCalled();
    const [, html] = onKeep.mock.calls[0] as unknown as string[];
    expect(html).toContain(">Good habits</h1>");
    expect(html).toMatch(/font-weight: 700/);
    expect(html).toMatch(/color: #2f6fdb/); // style-ok: the blue that is asked for by name
  });

  it("asks the model for anything else, or for a plain ask when the person wants that", async () => {
    onAsk.mockClear();
    show();
    await says(heading);
    await say("make it count the days", {});
    expect(onAsk.mock.calls[0]).toEqual(["make it count the days", expect.objectContaining({ path: "body > h1", kind: "heading" })]);
    expect(panel()).toBeNull();
    await says(heading);
    await say("make it blue");
    await press("Ask Builder's AI instead");
    expect(onAsk.mock.calls[1]?.[0]).toBe("make it blue");
  });

  it("puts a part in the list with Shift+Enter, and by Enter once there is a list; its words come back with it", async () => {
    onAsk.mockClear(); onList.mockClear();
    show();
    await says(heading);
    await say("make it count the days", { shiftKey: true });
    expect(onList.mock.calls[0]).toEqual(["make it count the days", expect.objectContaining({ path: "body > h1" })]);
    expect(panel()).toBeNull();
    const about = onList.mock.calls[0]?.[1] as Pointed;
    show(false, [{ ...about, said: "make it count the days" }]);
    await says({ ...heading, kind: "button", name: "Add", path: "#add", at: { src: PAGE.indexOf("<button"), rel: "" }, texts: [{ src: PAGE.indexOf("<button"), n: 0, text: "Add" }] });
    await say("add two at a time");
    expect(does()).toContain("Enter adds this to your list.");
    expect(does()).toContain("sends all 2 changes");
    await say("add two at a time", {});
    expect(onList.mock.calls[1]?.[1]).toMatchObject({ path: "#add" });
    await says(heading);
    expect(panel()?.querySelector<HTMLInputElement>(".bd-hand-askbox input")?.value).toBe("make it count the days");
    await say("make it count the weeks", { ctrlKey: true });
    expect(onAsk.mock.calls[0]?.[0]).toBe("make it count the weeks");
  });

  it("does nothing by itself while a change is running", async () => {
    onAsk.mockClear();
    show(true);
    await says(heading);
    await say("make it blue", {});
    expect(onAsk.mock.calls[0]?.[0]).toBe("make it blue");
  });

  it("arranges parts, undoes one at a time, and keeps them with the other changes as one version", async () => {
    onKeep.mockClear();
    show();
    await says(heading);
    expect(button("Move up").disabled).toBe(true);
    const load = () => act(async () => { frame().dispatchEvent(new Event("load")); });
    const box = panel()?.querySelector(".bd-hand-words input") as HTMLInputElement;
    await act(async () => { box.value = "Good habits"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Make a copy");
    await load();
    const two = PAGE.replace("<h1>Habits</h1>", "<h1>Good habits</h1><h1>Good habits</h1>"), copy = two.lastIndexOf("<h1");
    await says({ ...heading, path: "body > h1:nth-of-type(2)", at: { src: copy, rel: "" }, texts: [{ src: copy, n: 0, text: "Good habits" }], prev: H1 });
    expect(button("Move up").disabled).toBe(false);
    await press("Remove");
    await load();
    // The part that comes after it is in hand next.
    const next = two.replace("<h1>Good habits</h1>", "").indexOf("<button");
    await says({ ...heading, kind: "button", name: "Add", path: "#add", at: { src: next, rel: "" }, texts: [{ src: next, n: 0, text: "Add" }] });
    await press("Undo");
    await load();
    await says({ ...heading, path: "body > h1:nth-of-type(2)", at: { src: copy, rel: "" }, texts: [{ src: copy, n: 0, text: "Good habits" }], prev: H1 });
    await press("Done");
    expect(onKeep).toHaveBeenCalledTimes(1);
    const [from, html, ask, say] = onKeep.mock.calls[0] as unknown as string[];
    expect(from).toBe(PAGE);
    expect(html).toBe(two);
    expect(ask).toBe("Arrange parts by hand");
    expect(say).toContain("Made a copy of the heading");
    expect(say).toContain("words");
  });

  it("a message that is not a part is never taken for one, and a part in the middle of a change waits", async () => {
    show(true);
    await says({ ...heading, at: { src: H1, rel: "} body { display:none" } });
    expect(panel()).toBeNull();
    await says(heading);
    expect(panel()?.querySelector(".bd-hand-body")?.hasAttribute("inert")).toBe(true);
    expect(panel()?.textContent).toContain("A change is running");
  });

  it("is whole inside the stage the first time it opens, before it has its place", async () => {
    // As a browser has it: without a width of its own yet, the panel is only as wide as what is in it.
    const wide = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return Number.parseInt(this.style.width, 10) || 262; });
    const stage = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 700, 600));
    try {
      show();
      await says({ ...heading, box: { x: 20, y: 20, w: 660, h: 30 } });
      const at = panel()?.style;
      expect(Number.parseInt(at?.left ?? "", 10) + Number.parseInt(at?.width ?? "", 10)).toBeLessThanOrEqual(700 - 8);
    } finally { wide.mockRestore(); stage.mockRestore(); }
  });

  it("stands beside the part, and always inside the stage", () => {
    const view = { w: 1000, h: 700 }, size = { w: 316, h: 400 };
    expect(placePanel(view, { x: 40, y: 60, w: 200, h: 40 }, size)).toEqual({ left: 254, top: 52 });
    expect(placePanel(view, { x: 800, y: 600, w: 150, h: 40 }, size)).toEqual({ left: 470, top: 292 });
    const over = placePanel(view, { x: 0, y: 0, w: 1000, h: 700 }, size);
    expect(over.left + size.w).toBeLessThanOrEqual(1000);
    expect(over.top + size.h).toBeLessThanOrEqual(700);
  });
});
