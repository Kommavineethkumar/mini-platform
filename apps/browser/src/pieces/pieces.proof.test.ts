// What the proof of live pieces shows (docs/design/live-pieces.md). The search page is a stand-in built to the shape Google's home
// page had on 24 December 2026, seen in a browser: a bar of 584 x 52, and suggestions beside it that make the two 584 x 459.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebviewEvent } from "../webview";
import { isolateScript } from "../elementPop";
import { afterGoing, fitWidth, grown, pieceOf, type Box, type Piece } from "./piece";
import { PIECE_STATE, pieceScript, readPieceState } from "./pieceScript";
import { showPieceOver, type PageOps } from "./pieceOver";

const run = (s: string): unknown => new Function(`return ${s}`)();
const state = () => readPieceState(run(PIECE_STATE));
const G = globalThis as unknown as { __miniPiece?: { tick(): void; stop(): void }; __miniPopIso?: { timer: number } };
const seen = (el: Element) => getComputedStyle(el).visibility !== "hidden";
const sized = (el: Element, x: number, y: number, w: number, h: number) => { el.getBoundingClientRect = () => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y }) as DOMRect; };

const PAGE = `
  <nav id="top"><a href="https://mail.example/">Mail</a></nav>
  <form role="search" action="/search" id="f">
    <div id="wrap"><div id="bar" data-testid="bar"><textarea name="q" aria-controls="list" aria-owns="list"></textarea></div>
    <div id="panel" style="display:none"><div id="list" role="listbox"><a id="s1" href="/search?q=one">one</a></div></div></div>
    <input type="hidden" name="source" value="hp"><button id="go" name="btn" value="1">Search</button>
  </form><footer id="foot" style="visibility:visible">About</footer>`;
const FIND: Piece["find"] = { path: "#bar", mark: { tag: "div", attr: "data-testid", value: "bar" } };
const $ = (id: string) => document.getElementById(id)!;
const load = () => {
  document.body.innerHTML = PAGE;
  sized($("bar"), 428, 339, 584, 52); sized($("panel"), 0, 0, 0, 0);
};
const suggest = () => { $("panel").style.display = "block"; sized($("panel"), 428, 391, 584, 407); };

beforeEach(() => { (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL("https://search.example/"); load(); });
afterEach(() => {
  G.__miniPiece?.stop(); clearInterval(G.__miniPopIso?.timer); delete G.__miniPopIso;
  document.head.innerHTML = ""; for (const a of ["data-mini-piece", "data-mini-pop-on"]) document.documentElement.removeAttribute(a);
});

describe("today's Pop out part of page", () => {
  it("hides the suggestions of a search bar that was picked by itself", () => {
    run(isolateScript("#bar"));
    suggest();
    expect(seen($("bar"))).toBe(true);
    expect(seen($("s1"))).toBe(false);
  });
});

describe("a piece in its own page", () => {
  it("shows the part, nothing else, and what the part opens", () => {
    run(pieceScript(FIND));
    expect(state()).toEqual({ state: "shown", w: 584, h: 52 });
    expect(seen($("bar"))).toBe(true);
    for (const id of ["top", "foot", "go"]) expect(seen($(id))).toBe(false);
    suggest(); G.__miniPiece?.tick();
    expect(seen($("s1"))).toBe(true);
    expect(seen($("go"))).toBe(false);
    expect(state()).toEqual({ state: "shown", w: 584, h: 459 });
    $("panel").style.display = "none"; sized($("panel"), 0, 0, 0, 0); G.__miniPiece?.tick();
    expect(state()).toMatchObject({ h: 52 });
  });
  it("finds the part again by the site's own mark when it moved", () => {
    run(pieceScript(FIND));
    const bar = $("bar"); bar.remove(); bar.id = "x9"; document.body.appendChild(bar); G.__miniPiece?.tick();
    expect(state()).toMatchObject({ state: "shown" });
  });
  it("shows the page as it is, and says so, when the part is gone", () => {
    run(pieceScript(FIND, -1));
    $("bar").remove(); G.__miniPiece?.tick();
    expect(state()).toMatchObject({ state: "missing" });
    for (const id of ["top", "go", "foot"]) expect(seen($(id))).toBe(true);
  });

  const send = (init: { submitter?: HTMLElement } = {}) => { const e = new Event("submit", { bubbles: true, cancelable: true }); if (init.submitter) Object.defineProperty(e, "submitter", { value: init.submitter }); $("f").dispatchEvent(e); return e; };
  it("hands over the address Enter would go to, once, and stays", () => {
    run(pieceScript(FIND));
    (document.querySelector("textarea") as HTMLTextAreaElement).value = "picture in picture";
    expect(send().defaultPrevented).toBe(true);
    expect(state()?.go).toBe("https://search.example/search?q=picture+in+picture&source=hp");
    expect(state()?.go).toBeUndefined();
  });
  it("leaves a form that posts, and anything the page answers itself, alone", () => {
    run(pieceScript(FIND));
    $("f").setAttribute("method", "post");
    expect(send().defaultPrevented).toBe(false);
    $("f").removeAttribute("method");
    $("f").addEventListener("submit", (e) => e.preventDefault());
    send();
    $("s1").addEventListener("click", (e) => e.preventDefault());
    $("s1").click();
    expect(state()?.go).toBeUndefined();
  });
  it("hands over a pressed suggestion", () => {
    run(pieceScript(FIND)); suggest();
    $("s1").click();
    expect(state()?.go).toBe("https://search.example/search?q=one");
  });
  it("says sizes and an address, never what is typed", () => {
    run(pieceScript(FIND));
    (document.querySelector("textarea") as HTMLTextAreaElement).value = "secret words";
    expect(JSON.stringify(run(PIECE_STATE))).not.toContain("secret");
  });
  it("takes no answer it can't check", () => {
    expect(readPieceState({ state: "shown", w: 1e9, h: "9", go: "javascript:alert(1)" })).toEqual({ state: "shown", w: 4000, h: 0 });
    expect(readPieceState({ state: "ready" })).toBeNull();
  });
});

describe("what is kept", () => {
  it("is an address and a place, read strictly", () => {
    const p = { id: "p1", name: "Search", url: "https://search.example/", find: FIND, typed: "no" };
    expect(pieceOf(p)).toEqual({ id: "p1", name: "Search", url: "https://search.example/", find: FIND });
    for (const bad of [{ ...p, url: "file:///etc" }, { ...p, find: { path: "div" } }, { ...p, find: { path: "#a", mark: { tag: "div", attr: "onclick", value: "x" } } }]) expect(pieceOf(bad)).toBeNull();
  });
});

describe("fitting", () => {
  it("draws a wide part smaller, to a limit, then lets it scroll", () => {
    expect(fitWidth(230, 240)).toEqual({ zoom: 1, scrolls: false });
    expect(fitWidth(300, 240)).toEqual({ zoom: 0.8, scrolls: false });
    expect(fitWidth(584, 240)).toEqual({ zoom: 0.7, scrolls: true });
  });
  it("opens downward, or upward near the bottom, inside the page's area", () => {
    const area = { x: 0, y: 0, w: 1000, h: 800 };
    expect(grown({ x: 200, y: 20, w: 584, h: 52 }, { w: 584, h: 459 }, area)).toEqual({ x: 200, y: 20, w: 584, h: 459 });
    expect(grown({ x: 200, y: 720, w: 584, h: 52 }, { w: 584, h: 459 }, area)).toEqual({ x: 200, y: 313, w: 584, h: 459 });
    expect(grown({ x: 700, y: 20, w: 200, h: 52 }, { w: 584, h: 900 }, area)).toEqual({ x: 416, y: 20, w: 584, h: 780 });
  });
});

describe("a piece over another site's page", () => {
  const HOST = "host-page", piece: Piece = { id: "p1", name: "Search", url: "https://search.example/", find: FIND };
  const at: Box = { x: 200, y: 20, w: 584, h: 52 }, area: Box = { x: 0, y: 0, w: 1000, h: 800 };
  function world() {
    const calls: { op: string; id: string; a?: unknown }[] = [], hear: ((e: WebviewEvent) => void)[] = [], answers: Record<string, unknown> = {};
    let n = 0;
    const ops: PageOps = {
      create: async (a) => { const id = `piece-${++n}`; calls.push({ op: "create", id, a }); return { id }; },
      eval: async (id, s) => { calls.push({ op: "eval", id }); return s === PIECE_STATE ? answers[id] ?? null : true; },
      setBounds: async (id, a) => { calls.push({ op: "setBounds", id, a }); }, close: async (id) => { calls.push({ op: "close", id }); },
      onEvent: (fn) => { hear.push(fn); return () => { hear.splice(hear.indexOf(fn), 1); }; },
    };
    return { ops, calls, answers, say: (id: string, event: WebviewEvent["event"], url?: string) => { for (const f of [...hear]) f({ type: "webview.event", id, event, ...(url ? { url } : {}) }); } };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("is a page of its own: the page under it gets no call at all, and its address goes nowhere", async () => {
    const w = world(), open = vi.fn(), keepAsTab = vi.fn();
    const over = await showPieceOver(w.ops, { piece, at, area, open, keepAsTab });
    w.say(HOST, "loaded", "https://host.example/private?token=1"); w.say("piece-1", "loaded", piece.url);
    w.answers["piece-1"] = { state: "shown", w: 584, h: 459 }; await over.look();
    w.answers["piece-1"] = { state: "shown", w: 584, h: 52 }; await over.look();
    expect(w.calls.some((c) => c.id === HOST)).toBe(false);
    expect(JSON.stringify(w.calls)).not.toContain("host.example");
    expect(w.calls.filter((c) => c.op === "setBounds").map((c) => (c.a as Box).h)).toEqual([459, 52]);
    await over.close();
    expect(w.calls.at(-1)).toEqual({ op: "close", id: "piece-1" });
  });
  it("opens the results in a tab and stays where it is", async () => {
    const w = world(), open = vi.fn(), keepAsTab = vi.fn();
    const over = await showPieceOver(w.ops, { piece, at, area, open, keepAsTab });
    w.answers["piece-1"] = { state: "shown", w: 584, h: 52, go: "https://search.example/search?q=a" }; await over.look();
    expect(open).toHaveBeenCalledWith("https://search.example/search?q=a");
    expect(keepAsTab).not.toHaveBeenCalled();
    expect(over.pageId).toBe("piece-1");
  });
  it("turns a page that left anyway into a tab, loading and sending nothing again, and starts afresh", async () => {
    const w = world(), open = vi.fn(), keepAsTab = vi.fn();
    const over = await showPieceOver(w.ops, { piece, at, area, open, keepAsTab });
    w.say("piece-1", "navigated", "https://search.example/#menu");
    expect(keepAsTab).not.toHaveBeenCalled();
    w.say("piece-1", "navigated", "https://search.example/sent"); await settle();
    expect(keepAsTab).toHaveBeenCalledWith("piece-1", "https://search.example/sent");
    expect(over.pageId).toBe("piece-2");
    expect(w.calls.some((c) => c.op === "close")).toBe(false);
  });
  it("knows a page that only moved inside itself", () => {
    expect(afterGoing(piece, "https://search.example/#x")).toBe("stay");
    expect(afterGoing(piece, "https://search.example/search?q=a")).toBe("tab");
  });
});
