// Live pieces (docs/design/live-pieces.md): the page script, what is kept and running one. The search page is a stand-in built to the shape Google's home
// page had on 24 December 2026, seen in a browser: a bar of 584 x 52, and suggestions beside it that make the two 584 x 459.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebviewEvent } from "../webview";
import { isolateScript } from "../elementPop";
import { fitWidth, grown, mayBePiece, mayGoOnPage, pieceOf, piecesInSide, piecesOf, piecesOn, type Box, type KeptPiece, type Piece } from "./piece";
import { PIECE_STATE, pieceScript, readPieceState } from "./pieceScript";
import { SLEEP_AFTER_MS, runPiece, type PageOps, type PieceNow } from "./runPiece";

const run = (s: string): unknown => new Function(`return ${s}`)();
const state = () => readPieceState(run(PIECE_STATE));
const G = globalThis as unknown as { __miniPiece?: { tick(): void; stop(): void }; __miniPopIso?: { timer: number } };
const seen = (el: Element) => getComputedStyle(el).visibility !== "hidden";
const sized = (el: Element, x: number, y: number, w: number, h: number) => { el.getBoundingClientRect = () => {
  // Where the page has it, moved as the script moved the page.
  const m = /translate\((-?\d+)px,\s*(-?\d+)px\)/.exec(document.documentElement.style.transform), l = x + Number(m?.[1] ?? 0), t = y + Number(m?.[2] ?? 0);
  return { left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t } as DOMRect;
}; };

const PAGE = `
  <nav id="top"><a href="https://mail.example/">Mail</a></nav>
  <form role="search" action="/search" id="f">
    <div id="wrap"><div id="bar" data-testid="bar"><textarea name="q" aria-controls="list" aria-owns="list"></textarea></div>
    <div id="panel" style="display:none"><div id="list" role="listbox"><a id="s1" href="/search?q=one">one</a></div></div></div>
    <input type="hidden" name="source" value="hp"><button id="go" name="btn" value="1">Search</button>
  </form><footer id="foot" style="visibility:visible">About</footer>`;
const FIND: Piece["find"] = { path: "#bar", mark: { tag: "div", attr: "data-testid", value: "bar" } };
const P: Pick<Piece, "find" | "size"> = { find: FIND, size: { w: 584, h: 52 } };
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
    run(pieceScript(P));
    expect(state()).toMatchObject({ state: "shown", h: 52, near: false, busy: false });
    // In the corner of its own view.
    expect($("bar").getBoundingClientRect()).toMatchObject({ left: 0, top: 0 });
    expect(seen($("bar"))).toBe(true);
    for (const id of ["top", "foot", "go"]) expect(seen($(id))).toBe(false);
    suggest(); G.__miniPiece?.tick();
    expect(seen($("s1"))).toBe(true);
    expect(seen($("go"))).toBe(false);
    expect(state()).toMatchObject({ state: "shown", h: 459 });
    $("panel").style.display = "none"; sized($("panel"), 0, 0, 0, 0); G.__miniPiece?.tick();
    expect(state()).toMatchObject({ h: 52 });
  });
  it("finds the part again by the site's own mark when it moved", () => {
    run(pieceScript(P));
    const bar = $("bar"); bar.remove(); bar.id = "x9"; document.body.appendChild(bar); G.__miniPiece?.tick();
    expect(state()).toMatchObject({ state: "shown" });
  });
  it("shows the page as it is, and says so, when the part is gone", () => {
    run(pieceScript(P, -1));
    $("bar").remove(); G.__miniPiece?.tick();
    expect(state()).toMatchObject({ state: "missing" });
    for (const id of ["top", "go", "foot"]) expect(seen($(id))).toBe(true);
  });

  const send = (init: { submitter?: HTMLElement } = {}) => { const e = new Event("submit", { bubbles: true, cancelable: true }); if (init.submitter) Object.defineProperty(e, "submitter", { value: init.submitter }); $("f").dispatchEvent(e); return e; };
  it("hands over the address Enter would go to, once, and stays", () => {
    run(pieceScript(P));
    (document.querySelector("textarea") as HTMLTextAreaElement).value = "picture in picture";
    expect(send().defaultPrevented).toBe(true);
    expect(state()?.go).toBe("https://search.example/search?q=picture+in+picture&source=hp");
    expect(state()?.go).toBeUndefined();
  });
  it("leaves a form that posts, and anything the page answers itself, alone", () => {
    run(pieceScript(P));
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
    run(pieceScript(P)); suggest();
    $("s1").click();
    expect(state()?.go).toBe("https://search.example/search?q=one");
  });
  it("opens nothing while the part asks for a password or a card", () => {
    $("bar").insertAdjacentHTML("beforeend", '<input type="password">');
    run(pieceScript(P));
    expect(state()).toMatchObject({ state: "secret" });
    expect($("bar").hasAttribute("data-mini-piece-main")).toBe(false);
  });
  it("says a site that searches without loading a page has gone to the results", () => {
    run(pieceScript(P));
    const box = document.querySelector("textarea")!;
    history.pushState(null, "", "/by-itself"); G.__miniPiece?.tick();
    expect(state()?.go).toBeUndefined();
    $("f").addEventListener("submit", (e) => { e.preventDefault(); history.pushState(null, "", "/results?q=a"); });
    send(); G.__miniPiece?.tick();
    expect(box.isConnected).toBe(true);
    expect(state()).toMatchObject({ go: "https://search.example/results?q=a", left: true });
  });
  it("is busy while something typed isn't sent", () => {
    run(pieceScript(P));
    (document.querySelector("textarea") as HTMLTextAreaElement).value = "half a tho";
    expect(state()?.busy).toBe(true);
  });
  it("says sizes and an address, never what is typed", () => {
    run(pieceScript(P));
    (document.querySelector("textarea") as HTMLTextAreaElement).value = "secret words";
    expect(JSON.stringify(run(PIECE_STATE))).not.toContain("secret");
  });
  it("takes no answer it can't check", () => {
    expect(readPieceState({ state: "shown", w: 1e9, h: "9", go: "javascript:alert(1)" })).toEqual({ state: "shown", w: 4000, h: 0, room: 0, near: false, busy: false, still: 0, touched: Number.POSITIVE_INFINITY });
    expect(readPieceState({ state: "ready" })).toBeNull();
  });
});

const BAR: Piece = { id: "p1", name: "Search", url: "https://search.example/", find: FIND, size: { w: 584, h: 52 } };
const kept = (id: string, place: KeptPiece["place"], url = BAR.url): KeptPiece => ({ ...BAR, id, url, place });

describe("what is kept", () => {
  it("is an address and a place, read strictly", () => {
    const p = { ...BAR, typed: "no" };
    expect(pieceOf(p)).toEqual(BAR);
    expect(pieceOf({ ...p, profile: "project-a1", engine: "system" })).toMatchObject({ profile: "project-a1", engine: "system" });
    for (const bad of [{ ...p, url: "file:///etc" }, { ...p, find: { path: "div" } }, { ...p, profile: "a b" }, { ...p, find: { path: "#a", mark: { tag: "div", attr: "onclick", value: "x" } } }]) expect(pieceOf(bad)).toBeNull();
  });
  it("keeps whole rows only, one for each id", () => {
    const a = kept("a", { in: "side" }), b = kept("b", { in: "page", site: "host.example", edge: "bottom" });
    expect(piecesOf([a, { ...a, name: "again" }, b, { ...a, id: "c", place: { in: "moon" } }, null, "x"])).toEqual([a, b]);
    expect(piecesOf({})).toEqual([]);
    expect(piecesInSide([a, b])).toEqual([a]);
  });
  it("shows on its site, or on one page of it, and never on a bank's page", () => {
    const all = kept("a", { in: "page", site: "host.example", edge: "top" }), one = kept("b", { in: "page", site: "host.example", edge: "top", url: "https://host.example/a" });
    const ids = (u: string) => piecesOn([all, one, kept("c", { in: "page", site: "paypal.com", edge: "top" })], u).map((p) => p.id);
    expect(ids("https://www.host.example/a#x")).toEqual(["a"]);
    expect(ids("https://host.example/a#x")).toEqual(["a", "b"]);
    expect(ids("https://host.example/b")).toEqual(["a"]);
    expect(ids("https://other.example/")).toEqual([]);
    expect(ids("https://paypal.com/")).toEqual([]);
  });
  it("leaves out banks, payments and sign-ins everywhere, and mail and health on other pages", () => {
    for (const u of ["https://paypal.com/x", "https://accounts.google.com/", "https://my.mybank.com/", "https://1password.com/"]) expect([u, mayBePiece(u)]).toEqual([u, false]);
    for (const u of ["https://mail.google.com/mail/u/0/", "https://www.zocdoc.com/"]) { expect(mayBePiece(u)).toBe(true); expect(mayGoOnPage(u)).toBe(false); }
    expect(mayBePiece("https://www.google.com/") && mayGoOnPage("https://www.google.com/")).toBe(true);
    // Even one that was kept by hand.
    expect(piecesOn([kept("m", { in: "page", site: "host.example", edge: "top" }, "https://mail.google.com/")], "https://host.example/")).toEqual([]);
  });
});

describe("fitting", () => {
  it("draws a wide part smaller, to a limit", () => {
    expect(fitWidth(230, 240)).toBe(1);
    expect(fitWidth(300, 240)).toBe(0.8);
    expect(fitWidth(584, 240)).toBe(0.7);
  });
  it("opens downward, and moves up only as far as it must", () => {
    const area = { x: 0, y: 0, w: 1000, h: 800 };
    expect(grown({ x: 200, y: 20, w: 584, h: 52 }, 459, area)).toEqual({ x: 200, y: 20, w: 584, h: 459 });
    expect(grown({ x: 200, y: 720, w: 584, h: 52 }, 459, area)).toEqual({ x: 200, y: 341, w: 584, h: 459 });
    expect(grown({ x: 0, y: 20, w: 584, h: 52 }, 900, area)).toEqual({ x: 0, y: 0, w: 584, h: 800 });
  });
});

describe("running a piece", () => {
  const HOST = "host-page", area: Box = { x: 0, y: 0, w: 1000, h: 800 };
  let running: { close(): void } | null = null;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { running?.close(); running = null; vi.useRealTimers(); });
  const S = (o: object = {}) => ({ state: "shown", w: 584, h: 52, go: null, touched: -1, still: 0, near: false, busy: false, ...o });
  function world(piece: Piece = BAR, most = 240, { noPicture, ...more }: { project?: string; store?: string; noPicture?: boolean } = {}) {
    const calls: { op: string; id: string; a?: unknown }[] = [], hear: ((e: WebviewEvent) => void)[] = [], answers: Record<string, unknown> = {}, told: PieceNow[] = [], opened: string[] = [], refused: string[] = [];
    let n = 0;
    const log = (op: string) => async (id: string, a?: unknown) => { calls.push({ op, id, a }); };
    const ops: PageOps = {
      create: async (a) => { const id = `piece-${++n}`; calls.push({ op: "create", id, a }); answers[id] ??= null; return { id }; },
      eval: async (id, s) => { if (s === PIECE_STATE) return answers[id] ?? null; calls.push({ op: s.includes("s.cap(") ? "cap" : "script", id }); return true; },
      navigate: log("navigate"), setBounds: log("setBounds"), show: log("show"), hide: log("hide"), zoom: log("zoom"), close: log("close"),
      capture: async (id) => { calls.push({ op: "capture", id }); if (noPicture) throw new Error("no picture in this engine"); return { data: "AAAA", mime: "image/jpeg" }; },
      syncCookies: async (from, to, store) => { calls.push({ op: "cookies", id: "", a: [from, to, store] }); },
      answerPermission: async (id, _r, a) => { calls.push({ op: "permission", id, a }); }, answerAuth: log("auth"), answerDialog: async (id, _r, a) => { calls.push({ op: "dialog", id, a }); },
      answerFileChooser: log("file"), answerDownload: async (id, _d, a) => { calls.push({ op: "download", id, a }); },
      onEvent: (fn) => { hear.push(fn); return () => { hear.splice(hear.indexOf(fn), 1); }; },
    };
    const at = { x: 200, y: 20, w: 584 };
    const r = runPiece(ops, { piece, ...more, place: () => ({ at, most, area }), open: (u) => { opened.push(u); }, tell: (x) => { told.push(x); }, refused: (w) => { refused.push(w); } });
    running = r;
    const of = (op: string) => calls.filter((c) => c.op === op);
    return { r, at, calls, of, answers, told, opened, refused, say: async (id: string, event: WebviewEvent["event"], more: Partial<WebviewEvent> = {}) => { for (const f of [...hear]) f({ type: "webview.event", id, event, ...more }); await vi.advanceTimersByTimeAsync(0); } };
  }
  const wait = (ms = 600) => vi.advanceTimersByTimeAsync(ms);

  it("opens the page out of sight and shows it once only the part is left", async () => {
    const w = world();
    await wait();
    expect(w.of("create")[0]?.a).toMatchObject({ url: BAR.url, visible: false, engine: "system", bounds: { x: 200, y: 20, w: 584, h: 52 } });
    expect(w.of("script").length).toBeGreaterThan(0);
    expect(w.of("show")).toEqual([]);
    w.answers["piece-1"] = S(); await wait();
    expect(w.of("show")).toEqual([{ op: "show", id: "piece-1", a: { front: true } }]);
    expect(w.told.at(-1)).toEqual({ is: "shown", height: 52, rest: 52 });
  });
  it("grows over the page while suggestions are open, on top again, and nothing around it moves", async () => {
    const w = world(); w.answers["piece-1"] = S(); await wait();
    w.answers["piece-1"] = S({ h: 459, near: true, touched: 5 }); await wait();
    expect(w.of("setBounds").at(-1)?.a).toEqual({ x: 200, y: 20, w: 584, h: 459 });
    expect(w.of("show")).toHaveLength(2);
    expect(w.told.at(-1)).toEqual({ is: "shown", height: 459, rest: 52 });
    w.answers["piece-1"] = S(); await wait();
    expect(w.of("setBounds").at(-1)?.a).toMatchObject({ h: 52 });
  });
  it("scrolls a part taller than its place, and doesn't grow for a pointer resting on it", async () => {
    const w = world(); w.answers["piece-1"] = S({ h: 900 }); await wait();
    expect(w.told.at(-1)).toEqual({ is: "shown", height: 240, rest: 240 });
    expect(w.of("cap")).toHaveLength(1);
    w.answers["piece-1"] = S({ h: 900, near: true }); await wait();
    expect(w.of("setBounds").at(-1)?.a).toMatchObject({ h: 240 });
  });
  it("draws a part too wide for its place smaller", async () => {
    const early = world(); early.answers["piece-1"] = S({ w: 1003, room: 1003 }); await wait();
    expect(early.of("zoom")).toEqual([]); early.r.close();
    const w = world(); w.answers["piece-1"] = S({ w: 730 }); await wait();
    expect(w.of("zoom")[0]).toEqual({ op: "zoom", id: "piece-1", a: 0.8 });
  });
  it("tells the page it lies on nothing", async () => {
    const w = world(); w.answers["piece-1"] = S(); await wait();
    await w.say(HOST, "loaded", { url: "https://host.example/private?token=1" }); await wait();
    expect(w.calls.some((c) => c.id === HOST)).toBe(false);
    expect(JSON.stringify(w.calls)).not.toContain("host.example");
  });
  it("opens results in a tab and stays", async () => {
    const w = world(); w.answers["piece-1"] = S({ go: "https://search.example/search?q=a" }); await wait(500); w.answers["piece-1"] = S(); await wait();
    expect(w.opened).toEqual(["https://search.example/search?q=a"]);
    expect(w.of("navigate")).toEqual([]);
    await w.say("piece-1", "newWindow", { url: "https://search.example/b" });
    expect(w.opened).toHaveLength(2);
  });
  it("opens where a press led in a tab and goes back to its own page", async () => {
    const w = world(); w.answers["piece-1"] = S({ touched: 40, near: true }); await wait();
    w.answers["piece-1"] = null; await w.say("piece-1", "navigated", { url: "https://search.example/sent" });
    expect(w.opened).toEqual(["https://search.example/sent"]);
    expect(w.of("navigate")).toEqual([{ op: "navigate", id: "piece-1", a: BAR.url }]);
    expect(w.told.at(-1)).toEqual({ is: "opening" });
  });
  it("opens nothing for a page that moves by itself, like a sign-in that ran out", async () => {
    const w = world(); await w.say("piece-1", "navigated", { url: "https://accounts.example/login" }); await wait();
    w.answers["piece-1"] = S(); await wait();
    w.answers["piece-1"] = null; await w.say("piece-1", "navigated", { url: "https://accounts.example/login" });
    w.answers["piece-1"] = S({ state: "missing" }); await wait();
    expect(w.opened).toEqual([]);
    expect(w.told.at(-1)).toEqual({ is: "missing" });
  });
  it("answers no to what it has no room to ask, and says so", async () => {
    const w = world(); w.answers["piece-1"] = S(); await wait();
    await w.say("piece-1", "permission", { requestId: "r1" }); await w.say("piece-1", "dialog", { requestId: "r2", kind: "confirm" });
    await w.say("piece-1", "download", { state: "started", awaitsAnswer: true, downloadId: "d1" });
    expect(w.calls.filter((c) => ["permission", "dialog", "download"].includes(c.op)).map((c) => c.a)).toEqual([false, false, false]);
    expect(w.refused).toEqual(["permission", "download"]);
  });
  it("lets its page go when unused, shows a picture, and opens again on a press", async () => {
    const w = world(); w.answers["piece-1"] = S({ still: SLEEP_AFTER_MS + 1 }); await wait();
    expect(w.told.at(-1)).toEqual({ is: "asleep", picture: "data:image/jpeg;base64,AAAA", rest: 52 });
    expect(w.of("close")).toHaveLength(1);
    w.r.wake(); await wait();
    expect(w.of("create")).toHaveLength(2);
  });
  it("goes on answering presses when no picture of it could be taken to sleep behind", async () => {
    const w = world(BAR, 240, { noPicture: true }); w.answers["piece-1"] = S({ still: SLEEP_AFTER_MS + 1 }); await wait();
    expect(w.of("capture")).toHaveLength(1);
    // Somebody comes back and presses a result in it.
    w.answers["piece-1"] = S({ go: "https://search.example/search?q=a", touched: 5, near: true }); await wait(500); w.answers["piece-1"] = S(); await wait();
    expect(w.opened).toEqual(["https://search.example/search?q=a"]);
    // Unused, it is asked for a picture again now and then, not at every look.
    w.answers["piece-1"] = S({ still: SLEEP_AFTER_MS + 1 }); await wait(5000);
    expect(w.of("capture")).toHaveLength(1);
    await wait(SLEEP_AFTER_MS);
    expect(w.of("capture").length).toBeGreaterThan(1);
    expect(w.of("close")).toEqual([]);
  });
  it("stays awake with unsent words or a page that keeps changing", async () => {
    const w = world(); w.answers["piece-1"] = S({ still: SLEEP_AFTER_MS + 1, busy: true }); await wait(2000);
    w.answers["piece-1"] = S({ still: 900 }); await wait(2000);
    expect(w.of("close")).toEqual([]);
  });
  it("goes out of sight under a menu and comes back on top", async () => {
    const w = world(); w.answers["piece-1"] = S(); await wait();
    w.r.seen(false); expect(w.of("hide")).toHaveLength(1);
    await wait(40_000); expect(w.of("show")).toHaveLength(1);
    w.r.seen(true); await wait(); expect(w.of("show")).toHaveLength(2);
  });
  it("brings the sign-in of a tab in another engine along, in its own profile", async () => {
    const w = world({ ...BAR, engine: "cef", profile: "project-a1" }, 240, { project: "a1", store: "project-a1" }); await wait();
    expect(w.calls[0]).toEqual({ op: "cookies", id: "", a: ["cef", "system", "project-a1"] });
    expect(w.of("create")[0]?.a).toMatchObject({ project: "a1" });
  });
  it("closes its page when it is taken away, also one still being made", async () => {
    const w = world(); w.r.close(); await wait();
    expect(w.of("create")).toHaveLength(1); expect(w.of("close")).toHaveLength(1);
  });
});
