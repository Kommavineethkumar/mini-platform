// @vitest-environment happy-dom
// Read aloud (Labs): where the words being spoken stand, and the page keeping up with them. happy-dom lays nothing out, so the
// test says where things are.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { linesInFlow, linesOnPage } from "../src/aloud/marks";
import { passagesOf, type Passage } from "../src/aloud/passages";
import { selectionSpot } from "../src/aloud/spot";
import { useKeepUp, type KeepUpProps } from "../src/aloud/useKeepUp";
import type { Block } from "../src/reading/model";
import { must } from "./labs-kit";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); act(() => { render(null, host); }); host.replaceChildren(); must(window.getSelection()).removeAllRanges(); });

const page = (...blocks: Partial<Block>[]) => ({ blocks: blocks.map((b, i) => ({ id: `b${i}`, page: 1, ordinal: i, type: "paragraph", spans: [], ...b }) as unknown as Block) });
/** Each stretch of text gets a box that says which words it holds. */
const seen: string[] = [];
const watchRanges = () => { seen.length = 0; vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) { seen.push(this.toString()); return [new DOMRect(10, 20 * seen.length, 100, 12)] as unknown as DOMRectList; }); };

describe("on a drawn page", () => {
  const draw = (strs: string[]) => {
    host.innerHTML = `<div class="page">${strs.map((s) => `<span>${s}</span>`).join("")}</div>`;
    const el = must(host.querySelector<HTMLElement>(".page"));
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 900));
    return { el: () => el, text: { items: { strs, eol: strs.map(() => true) }, divs: [...el.querySelectorAll("span")] } };
  };
  it("finds a sentence over a word cut at the line's end, and the right one of two that read the same", () => {
    const p = page({ text: "Pay now. The payment is due." }, { text: "Stop. Pay now." });
    const all = passagesOf(p), drawn = draw(["Pay now. The pay-", "ment is due.", "Stop. Pay now."]);
    const at = (i: number) => { watchRanges(); const n = linesOnPage(drawn, p, must(all[i])).length; return [n, [...seen]]; };
    expect(at(1)).toEqual([2, ["The pay", "ment is due"]]);
    expect(at(0)).toEqual([1, ["Pay now"]]);
    watchRanges();
    linesOnPage(drawn, p, must(all[3]));
    expect(seen).toEqual(["Pay now"]);
    expect(must(vi.mocked(Range.prototype.getClientRects).mock.contexts[0] as Range).startContainer).toBe(drawn.text.divs[2]?.firstChild);
  });
  it("marks the heading and not the running head that says the same, which the model leaves out", () => {
    const p = page({ text: "Fees" }, { text: "The fees are small." }), drawn = draw(["Fees", "Fees", "The fees are small."]);
    watchRanges();
    linesOnPage(drawn, p, must(passagesOf(p)[0]));
    expect(must(vi.mocked(Range.prototype.getClientRects).mock.contexts[0] as Range).startContainer).toBe(drawn.text.divs[1]?.firstChild);
  });
  it("marks nothing for a short sentence whose paragraph is not found, rather than the same letters elsewhere", () => {
    const p = page({ text: "Yes. Something the page draws in another way altogether." });
    watchRanges();
    expect(linesOnPage(draw(["The eyes of the law"]), p, must(passagesOf(p)[0]))).toEqual([]);
  });
  it("marks nothing for words that are not on it", () => {
    const p = page({ text: "Pay now." });
    expect(linesOnPage(draw(["Something else entirely"]), p, must(passagesOf(p)[0]))).toEqual([]);
    expect(linesOnPage({ ...draw(["Pay now."]), text: null }, p, must(passagesOf(p)[0]))).toEqual([]);
    expect(linesOnPage(draw(["Pay now."]), undefined, must(passagesOf(p)[0]))).toEqual([]);
  });
});

describe("in the reading view", () => {
  it("finds the words across bold ones, in their own item of a list, and the second of two in one block", () => {
    host.innerHTML = `<div class="reflow"><p data-block-id="b0">Pay now. <b>Pay</b> now.</p><ol data-block-id="b1"><li>Tea is hot</li><li>Tea is hot</li></ol></div>`;
    const p = page({ text: "Pay now. Pay now." }, { type: "list", text: "1. Tea is hot\n2. Tea is hot" }), all = passagesOf(p);
    watchRanges();
    linesInFlow(host, p, must(all[1]));
    expect(seen).toEqual(["Pay", "now"]);
    watchRanges();
    linesInFlow(host, p, must(all[3]));
    expect(must(vi.mocked(Range.prototype.getClientRects).mock.contexts[0] as Range).startContainer.parentElement).toBe(host.querySelectorAll("li")[1]);
    expect(linesInFlow(host, p, { ...must(all[0]), blockId: "gone" })).toEqual([]);
  });
});

describe("the selection reading starts from", () => {
  it("is its page, its first words and how often they come before it; none outside the pages", () => {
    host.innerHTML = `<main><div class="page" data-page="3"><span>Pay now.</span><span>Then pay now.</span></div></main><p>Elsewhere</p>`;
    const stage = must(host.querySelector<HTMLElement>("main")), sel = must(window.getSelection()), r = document.createRange();
    const pick = (el: Element, a: number, b: number) => { r.setStart(must(el.firstChild), a); r.setEnd(must(el.firstChild), b); sel.removeAllRanges(); sel.addRange(r); };
    pick(must(stage.querySelectorAll("span")[1]), 5, 12);
    expect(selectionSpot(stage)).toEqual({ page: 3, words: "pay now", before: 1 });
    pick(must(host.querySelector("p")), 0, 4);
    expect(selectionSpot(stage)).toBeNull();
    pick(must(stage.querySelectorAll("span")[0]), 3, 4);
    expect(selectionSpot(stage)).toBeNull();
    sel.removeAllRanges();
    expect(selectionSpot(stage)).toBeNull();
    expect(selectionSpot(null)).toBeNull();
  });
});

describe("keeping up", () => {
  const PANE = 600;
  let stage: HTMLElement, mark: HTMLElement, y: number, moves: unknown[], api: ReturnType<typeof useKeepUp>, props: KeepUpProps, current: number;
  const passage = (n: number, on = 1): Passage => ({ page: on, blockId: `b${n}`, start: 0, end: 5, say: "Words" });
  function Probe(p: KeepUpProps) { api = useKeepUp(p); return null; }
  const draw = (over: Partial<KeepUpProps> = {}) => act(() => { props = { ...props, ...over }; render(<Probe {...props} />, host); });
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const scroll = (to: number) => { y = to; act(() => { stage.dispatchEvent(new Event("scroll")); }); };
  const wheel = (o: WheelEventInit = {}) => act(() => { const e = new WheelEvent("wheel", { deltaY: 40, bubbles: true }); if (o.ctrlKey) Object.defineProperty(e, "ctrlKey", { value: true }); stage.dispatchEvent(e); });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    stage = document.createElement("main");
    stage.innerHTML = `<div class="page" data-page="1"><i class="aloud-line"></i></div><div class="page" data-page="2"></div>`;
    document.body.append(stage);
    mark = must(stage.querySelector<HTMLElement>("i"));
    y = 200; moves = []; current = 1;
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, PANE));
    vi.spyOn(mark, "getBoundingClientRect").mockImplementation(() => new DOMRect(20, y, 200, 14));
    props = {
      at: null, stage: { current: stage }, view: "page", layout: "", jumps: 0, page: () => current, observe: (n) => { moves.push(`page ${n}`); },
      pages: { current: { scrollToPage: () => {}, showMark: (n, kind) => { moves.push([n, kind]); y = 300; } } },
    };
    draw();
  });
  afterEach(() => { stage.remove(); });

  it("leaves the page still while the words are in sight, and brings them there when they are not", () => {
    draw({ at: passage(1) }); wait(100);
    y = 400; draw({ at: passage(2) }); wait(100);
    expect(moves).toEqual([]);
    y = 590; draw({ at: passage(3) }); wait(100);
    expect(moves).toEqual([[1, "spoken"], "page 1"]);
    // Under the toolbar counts as out of sight.
    y = 20; draw({ at: passage(4) }); wait(100);
    expect(moves).toHaveLength(4);
    wait(5000);
    expect(api.away).toBe(false);
  });

  it("does not pull back someone who has scrolled away, offers the way back, and goes on from there", () => {
    draw({ at: passage(1) }); wait(100);
    wheel(); scroll(-900); wait(300);
    expect(api.away).toBe(true);
    y = 2000; draw({ at: passage(2) }); wait(5000);
    expect(moves).toEqual([]);
    act(() => { api.back(); });
    expect(api.away).toBe(false);
    expect(moves).toEqual([[1, "spoken"], "page 1"]);
    y = 700; draw({ at: passage(3) }); wait(100);
    expect(moves).toHaveLength(4);
  });

  it("follows again by itself when they scroll back to the words", () => {
    draw({ at: passage(1) }); wait(100);
    wheel(); scroll(-900); wait(300);
    wheel(); scroll(250); wait(300);
    expect(api.away).toBe(false);
  });

  it("waits while they are scrolling or selecting, and a zoom with the wheel is not going away", () => {
    draw({ at: passage(1) }); wait(100);
    wheel(); y = 700; draw({ at: passage(2) }); wait(100);
    expect(moves).toEqual([]);
    y = 200; wait(1500);
    expect(api.away).toBe(false);
    act(() => { stage.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    y = 700; draw({ at: passage(3) }); wait(3000);
    expect(moves).toEqual([]);
    y = 200;
    act(() => { window.dispatchEvent(new Event("pointerup")); }); wait(500);
    expect(api.away).toBe(false);
    wheel({ ctrlKey: true }); y = 700; draw({ at: passage(4) }); wait(100);
    expect(moves).toEqual([[1, "spoken"], "page 1"]);
  });

  it("a jump to another page, by a press or by the agent, is going away", () => {
    draw({ at: passage(1) }); wait(100);
    current = 9; y = -5000; draw({ jumps: 1 }); wait(300);
    expect(api.away).toBe(true);
    expect(moves).toEqual([]);
  });

  it("the pages laid out anew keep the words in sight, and a pane that keeps moving is not fought", () => {
    draw({ at: passage(1) }); wait(100);
    y = 1500; draw({ layout: "zoomed" }); wait(400);
    expect(moves).toEqual([[1, "spoken"], "page 1"]);
    for (let i = 0; i < 6; i++) { wait(4000); scroll(-3000); wait(4000); }
    expect(moves.length).toBeLessThanOrEqual(8);
  });

  it("words that cannot be found on their page do not send it back to the top at every sentence", () => {
    mark.remove();
    vi.spyOn(must(stage.querySelector<HTMLElement>("[data-page='2']")), "getBoundingClientRect").mockReturnValue(new DOMRect(0, -200, 400, 900));
    vi.spyOn(must(stage.querySelector<HTMLElement>("[data-page='1']")), "getBoundingClientRect").mockReturnValue(new DOMRect(0, -1200, 400, 900));
    draw({ at: passage(1, 2) }); wait(100);
    expect(moves).toEqual([[2, "spoken"], "page 2"]);
    draw({ at: passage(2, 2) }); wait(100);
    draw({ at: passage(3, 2) }); wait(100);
    expect(moves).toHaveLength(2);
    expect(api.away).toBe(false);
  });

  it("scrolls the reading view itself, and stops listening when it goes", () => {
    stage.innerHTML = `<div class="rpage" data-page="1"><p data-block-id="b1"></p></div><i class="aloud-line"></i>`;
    vi.spyOn(must(stage.querySelector("i")), "getBoundingClientRect").mockImplementation(() => new DOMRect(20, y, 200, 14));
    stage.scrollTop = 1000;
    y = 900; draw({ view: "reflow", at: passage(1) }); wait(100);
    expect(stage.scrollTop).toBe(1000 + 900 - 110);
    expect(moves).toEqual([]);
    act(() => { render(null, host); });
    stage.scrollTop = 0;
    scroll(5000); wait(10_000);
    expect(stage.scrollTop).toBe(0);
  });
});
