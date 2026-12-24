import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn(async (_: unknown) => ({ ok: true })), cap = vi.fn(async (_c: string, _op: string, _a: unknown): Promise<unknown> => { throw Object.assign(new Error("No installed app provides files.picture.keep.v1 here."), { code: "not_found" }); }), release = vi.fn(), occlude = vi.fn(() => release);
vi.mock("../mini", () => ({ mini: { intents: { send }, cap, ui: { toastError: vi.fn(), openView: vi.fn() }, kv: { get: vi.fn(), set: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
vi.mock("../pages", async () => {
  const { signal } = await import("@preact/signals");
  return { capturePageRect: vi.fn(), evalIn: vi.fn(), pageContainerRect: vi.fn(), pages: signal({}), onPageClosed: vi.fn() };
});
// There is no canvas here: what is drawn is checked by eye and in out.test.ts.
vi.mock("./draw", () => ({ flatten: () => null, pngOf: async () => null, fitted: async () => ({ picture: { mediaType: "image/png", data: "UElD" }, shrunk: false }) }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../shell", () => ({ occlude, occlusionReady: () => null }));

const S = await import("../state");
const { pages } = await import("../pages");
const L = await import("./live");
const { MarkupLayer } = await import("./MarkupLayer");

const area = { x: 0, y: 0, w: 1000, h: 600 };
const words = [{ t: "€24.90", r: { x: 100, y: 100, w: 60, h: 16 }, block: 1, gap: true }, { t: "marta@sousa.example", r: { x: 100, y: 200, w: 190, h: 16 }, block: 2, gap: true }];
let root: HTMLDivElement;
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const show = async (by: Record<string, unknown> = {}) => {
  const { findDetails } = await import("./words"), { startHistory } = await import("./model");
  await act(async () => {
    L.markups.value = { t1: { tabId: "t1", url: "https://a.example/", title: "Prices", visit: { wvId: "wv1", loadStart: undefined, loadCompletion: 1 }, scope: "view", taking: false, longer: true, history: startHistory(),
      shots: { view: { area, src: "data:image/png;base64,UElD", img: { naturalWidth: 1000 } as HTMLImageElement, words, fields: [], details: findDetails(words, []) } }, ...by } };
    render(h(MarkupLayer, {}), root);
  });
  await settle();
};
const layer = () => must(root.querySelector<HTMLElement>(".mkp"));
const svg = () => must(root.querySelector<SVGSVGElement>(".mkp-svg"));
const named = (text: string) => must([...root.querySelectorAll<HTMLElement>("button,[role=radio]")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text));
const press = async (text: string) => { await act(async () => { named(text).click(); }); await settle(); };
const key = async (k: string, init: KeyboardEventInit = {}, on: Element = document.activeElement ?? layer()) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle(); };
const drag = async (x0: number, y0: number, x1: number, y1: number, on: Element = svg()) => {
  for (const [type, x, y] of [["pointerdown", x0, y0], ["pointermove", (x0 + x1) / 2, (y0 + y1) / 2], ["pointermove", x1, y1], ["pointerup", x1, y1]] as const) await act(async () => { (type === "pointerdown" ? on : svg()).dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1 })); });
  await settle();
};
const marks = () => must(L.markupOf("t1")).history.now.marks;
const notes = () => [...root.querySelectorAll<HTMLTextAreaElement>("textarea")];
const write = async (el: HTMLTextAreaElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  S.tabs.value = { tabs: [{ id: "t1", url: "https://a.example/", title: "Prices", private: false, lastActive: 1 } as never], groups: [], activeId: "t1", rev: 0 };
  pages.value = { t1: { wvId: "wv1", loadCompletion: 1 } } as never;
  send.mockClear(); cap.mockClear(); occlude.mockClear(); release.mockClear();
});
afterEach(async () => { await act(async () => { L.markups.value = {}; render(null, root); }); root.remove(); document.querySelectorAll("[data-mini-overlays],.mini-dialog").forEach((e) => { e.remove(); }); });

describe("the mark-up editor", () => {
  it("draws a box, numbers it, says what it is at, and puts the person in its line of text", async () => {
    await show();
    expect(root.textContent).toContain("No remarks yet");
    await press("Box");
    await drag(90, 90, 180, 130);
    expect(marks()).toMatchObject([{ kind: "box", rect: { x: 90, y: 90, w: 90, h: 40 } }]);
    expect(document.activeElement).toBe(notes()[0]);
    expect(notes()[0]?.getAttribute("aria-label")).toBe("Remark 1, a box at “€24.90”");
    await write(must(notes()[0]), "Too high");
    expect(marks()).toMatchObject([{ note: "Too high" }]);
    await press("Arrow"); await drag(400, 400, 300, 300);
    expect([...root.querySelectorAll(".mkp-num")].map((e) => e.textContent)).toEqual(["1", "2"]);
    expect([...root.querySelectorAll(".mkp-badge text")].map((e) => e.textContent)).toEqual(["1", "2"]);
    await press("Remove remark 1");
    expect(marks()).toMatchObject([{ kind: "arrow" }]);
    await press("Undo");
    expect(notes().map((n) => n.value)).toEqual(["Too high", ""]);
  });

  it("covers the personal details in one press, and each can be shown again", async () => {
    await show();
    const line = root.querySelector('.sr-only[role="status"]');
    expect(line?.textContent).toBe("");
    await press("Cover personal details (1)");
    expect(line?.textContent).toBe("0 remarks, 1 place covered");
    expect(marks()).toMatchObject([{ kind: "cover", found: expect.stringContaining("email") }]);
    expect(root.querySelector(".mkp-offer")).toBeNull();
    expect(root.textContent).toContain("1 place covered. What is under a cover is never sent.");
    await act(async () => { root.querySelector<SVGGElement>('[data-mark][role="button"]')?.focus(); }); await settle();
    await press("Uncover this place");
    expect(line?.textContent).toBe("0 remarks, 0 places covered");
    expect(marks()).toEqual([]);
    expect(root.querySelector(".mkp-offer")).toBeNull(); // shown on purpose: not offered again
  });

  it("offers nothing on a page with nothing personal, and no choice of size on a page that is all in sight", async () => {
    await show({ longer: false, shots: { view: { area, src: "data:,", img: { naturalWidth: 1000 }, words: words.slice(0, 1), fields: [], details: [] } } });
    expect(root.querySelector(".mkp-offer")).toBeNull();
    expect(root.querySelector("[role=radiogroup]")).toBeNull();
  });

  it("works from the keyboard: a tool, Enter, arrows, Delete, undo", async () => {
    await show();
    expect(document.activeElement).toBe(layer());
    await key("b"); await key("Enter");
    const [first] = marks();
    expect(first).toMatchObject({ kind: "box" });
    const x = (first as { rect: { x: number; w: number } }).rect;
    await key("ArrowRight"); await key("ArrowRight"); await key("ArrowRight", { shiftKey: true });
    const now = (marks()[0] as { rect: { x: number; w: number } }).rect;
    expect(now.x).toBeGreaterThan(x.x); expect(now.w).toBeGreaterThan(x.w);
    await key("z", { ctrlKey: true }); // the run of arrows is one step
    expect(marks()).toMatchObject([{ rect: x }]);
    const said = () => root.querySelector('.sr-only[role="status"]')?.textContent;
    expect(said()).toBe("1 remark, 0 places covered");
    await key("Delete");
    expect(said()).toBe("0 remarks, 0 places covered");
    expect(marks()).toEqual([]);
    await key("z", { ctrlKey: true });
    expect(marks()).toHaveLength(1);
  });

  it("does not take letters typed in a remark for shortcuts", async () => {
    await show();
    await press("Box"); await drag(90, 90, 180, 130);
    await key("c"); await key("Delete");
    expect(marks()).toHaveLength(1);
    expect(named("Cover").getAttribute("aria-pressed")).toBe("false");
  });

  it("steps back with Escape, and asks before remarks are dropped", async () => {
    await show();
    await press("Box"); await drag(90, 90, 180, 130); await write(must(notes()[0]), "Mine");
    await key("Escape"); expect(document.activeElement).toBe(layer()); // out of the text
    await key("Escape"); expect(named("Box").getAttribute("aria-pressed")).toBe("false"); // the tool
    await key("Escape"); expect(root.querySelector(".mkp-handle")).toBeNull(); // the picked mark
    await key("Escape");
    const ask = must(document.querySelector('[role="alertdialog"]'));
    expect(ask.textContent).toContain("Leave without sending 1 remark?");
    expect(L.markupOf("t1")).toBeDefined();
    await act(async () => { [...ask.querySelectorAll("button")].find((b) => b.textContent === "Leave and drop them")?.click(); });
    expect(L.markupOf("t1")).toBeUndefined();
  });

  it("closes at once when there is nothing to lose, and lets the page back", async () => {
    await show();
    expect(occlude).toHaveBeenCalledWith("Mark up a page"); expect(release).not.toHaveBeenCalled();
    await key("Escape");
    expect(L.markupOf("t1")).toBeUndefined(); expect(release).toHaveBeenCalled();
  });

  it("keeps a part, and gives the whole picture back", async () => {
    await show();
    await press("Box"); await drag(90, 90, 180, 130);
    await press("Cut"); await drag(300, 300, 700, 500);
    expect(L.markupOf("t1")?.history.now.cut).toEqual({ x: 300, y: 300, w: 400, h: 200 });
    expect(notes()).toHaveLength(0);
    expect(root.textContent).toContain("1 more remark is outside this picture and will not be sent with it.");
    await press("Cut"); await press("Use the whole picture");
    expect(notes()).toHaveLength(1);
  });

  it("waits, with the marks kept, while another tab is in front", async () => {
    await show();
    await press("Box"); await drag(90, 90, 180, 130);
    const both = [...S.tabs.value.tabs, { id: "t2", url: "https://b.example/", title: "B", private: false, lastActive: 2 } as never];
    await act(async () => { S.tabs.value = { ...S.tabs.value, tabs: both, activeId: "t2" }; }); await settle();
    expect(root.querySelector(".mkp")).toBeNull(); expect(release).toHaveBeenCalled();
    await act(async () => { S.tabs.value = { ...S.tabs.value, activeId: "t1" }; }); await settle();
    expect(notes()).toHaveLength(1);
  });

  it("says so in the editor when Files cannot keep the picture, and offers to go on without it", async () => {
    await show();
    await press("Add a task");
    await vi.waitFor(() => expect(root.querySelector('[data-kind="problem"]')?.textContent).toContain("Couldn't keep the picture in Files. The Files app is not installed, is switched off or needs an update. Your remarks are still here."));
    expect(send).not.toHaveBeenCalled();
    await press("Add without the picture");
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ intent: "create.task", data: expect.objectContaining({ title: "Look at Prices" }) }));
  });
});

describe("the mark-up editor without a mouse", () => {
  it("has the keyboard once a tool is chosen from its button, so Enter puts a mark down", async () => {
    await show();
    named("Box").focus();
    await press("Box");
    expect(document.activeElement).toBe(layer());
    expect(root.querySelector(".mkp-hint")?.textContent).toContain("press Enter");
    await key("Enter");
    expect(marks()).toMatchObject([{ kind: "box" }]);
  });

  it("chooses the part to keep with the arrow keys", async () => {
    await show();
    named("Cut").focus();
    await press("Cut");
    await key("ArrowRight");
    expect(root.querySelector(".mkp-hint")?.textContent).toContain("Enter keeps it");
    await key("ArrowRight"); await key("ArrowDown", { shiftKey: true });
    await key("Escape"); // lets go of the box, not of the tool
    expect(named("Cut").getAttribute("aria-pressed")).toBe("true");
    await key("ArrowRight"); await key("ArrowRight"); await key("Enter");
    expect(L.markupOf("t1")?.history.now.cut).toEqual({ x: 266, y: 150, w: 500, h: 300 });
    expect(named("Cut").getAttribute("aria-pressed")).toBe("false");
    expect(document.activeElement).toBe(layer());
  });

  it("keeps the keyboard when Undo runs out of steps", async () => {
    await show();
    await key("b"); await key("Enter");
    named("Undo").focus();
    await press("Undo");
    expect(marks()).toEqual([]);
    expect(document.activeElement).toBe(layer());
  });
});
