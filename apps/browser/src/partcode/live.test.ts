// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type TestTab = { id: string; url: string; private?: boolean; agent?: boolean };
const PAGE = "http://localhost:5173/";
const TABS: TestTab[] = [{ id: "t1", url: PAGE }, { id: "p1", url: PAGE, private: true }, { id: "a1", url: PAGE, agent: true }, { id: "w1", url: "https://example.com/" }];
const tabs = signal<{ tabs: TestTab[] }>({ tabs: TABS });
const settings = signal({ labsPartCode: true });
vi.mock("../state", () => ({ tabs, settings }));
type TestPage = { wvId?: string; loadStart?: number; loadCompletion?: number; loading?: boolean };
const page = { wvId: "fixture-view", loadStart: 10, loadCompletion: 1, loading: false };
const pages = signal<Record<string, TestPage>>({ t1: page });
vi.mock("../pages", () => ({ evalIn: vi.fn(), pages }));
vi.mock("../elementPop", () => ({ pickElement: vi.fn() }));
vi.mock("../mini", () => ({ mini: { ui: { openView: vi.fn() } } }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
const { openPartCode, partScript, takeScript } = await import("./live");

// biome-ignore lint/security/noGlobalEval: what the engine does with the script
const run = (script: string): unknown => globalThis.eval(script);
const evalIn = vi.fn(async (_: string, script: string) => run(script));
const open = vi.fn(), toast = vi.fn();
const deps = { evalIn, open, toast, sleep: () => new Promise<void>((r) => setTimeout(r, 1)) };
const pick = (selector: string) => vi.fn(async () => ({ state: "picked" as const, selector, url: PAGE }));
const opened = () => { const p = open.mock.calls[0]?.[0]; if (!p) throw new Error("nothing opened"); return p; };

beforeEach(() => { tabs.value = { tabs: TABS }; pages.value = { t1: page }; settings.value = { labsPartCode: true }; for (const f of [evalIn, open, toast]) f.mockClear(); document.body.innerHTML = ""; });
afterEach(() => { vi.unstubAllGlobals(); });

describe("opening the code of a part", () => {
  it("hands over the names, the words and what the part stands in, and never what was typed", async () => {
    document.body.innerHTML = `<section id="hero"><form class="ask"><input id="mail" name="mail" placeholder="you@example.com" value="me@home.example"></form></section>`;
    const input = document.querySelector("input"); if (input) input.value = "typed by me";
    expect(await openPartCode("t1", undefined, { ...deps, pick: pick("#mail") })).toBe("opened");
    expect(opened()).toMatchObject({ v: 1, url: PAGE, tag: "input", id: "mail", attrs: { name: "mail", placeholder: "you@example.com" }, up: [{ tag: "form", classes: ["ask"] }, { tag: "section", id: "hero" }] });
    expect(JSON.stringify(opened())).not.toMatch(/typed by me|me@home/);
    expect((window as unknown as Record<string, unknown>).__miniPart).toBeUndefined();
  });

  it("takes the element's own words, and leaves an area the person writes in out", async () => {
    document.body.innerHTML = `<p id="a">Pier 4, <b>the</b> green door</p><div id="b"><h2>Notes</h2><div contenteditable="true">my secret plan</div></div>`;
    await openPartCode("t1", undefined, { ...deps, pick: pick("#a") });
    expect(opened().text).toBe("Pier 4, green door");
    open.mockClear();
    await openPartCode("t1", undefined, { ...deps, pick: pick("#b") });
    expect(opened().text).toBe("Notes");
  });

  it("knows the file from Vue, from older React and from the marks tools leave", async () => {
    document.body.innerHTML = `<div id="a"></div><div id="b"></div><div id="c" data-v-inspector="src/App.vue:12:5"></div>`;
    const at = (id: string) => document.getElementById(id) as unknown as Record<string, unknown>;
    at("a").__vueParentComponent = { type: { __file: "/home/me/shop/src/Hero.vue", name: "Hero" }, parent: { type: { name: "App" } } };
    at("b").__reactFiber$x1 = { type: "div", _debugSource: { fileName: "/home/me/shop/src/Hero.jsx", lineNumber: 9, columnNumber: 7 }, return: { type: function Hero() {}, return: null } };
    const file = async (id: string) => { open.mockClear(); await openPartCode("t1", undefined, { ...deps, pick: pick(`#${id}`) }); return opened(); };
    expect(await file("a")).toMatchObject({ file: { path: "/home/me/shop/src/Hero.vue" }, parts: ["Hero", "App"] });
    expect(await file("b")).toMatchObject({ file: { path: "/home/me/shop/src/Hero.jsx", line: 9, column: 7 }, parts: ["Hero"] });
    expect(await file("c")).toMatchObject({ file: { path: "src/App.vue", line: 12, column: 5 } });
  });

  it("reads the served file's own source map for React 19, which names only the served line", async () => {
    document.body.innerHTML = `<button id="b">Go</button>`;
    // The served line 3 comes from line 9, column 7: ";;AAQM" (generated 0, source +0, line +8, column +6).
    const map = { version: 3, sources: ["Hero.jsx"], mappings: ";;AAQM" };
    const served = `a\nb\nc\n//# sourceMappingURL=data:application/json;base64,${btoa(JSON.stringify(map))}`;
    const fetched = vi.fn(async () => ({ text: async () => served }));
    vi.stubGlobal("fetch", fetched);
    const o = location.origin;
    (document.getElementById("b") as unknown as Record<string, unknown>).__reactFiber$x = { type: "button", _debugStack: { stack: `Error: react-stack-top-frame\n    at exports.jsxDEV (${o}/node_modules/.vite/deps/react.js?v=1:3:4)\n    at Hero (${o}/src/Hero.jsx?t=5:3:12)\n    at App (${o}/src/App.jsx:9:1)` }, return: null };
    await openPartCode("t1", undefined, { ...deps, pick: pick("#b") });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(opened().file).toEqual({ path: "/src/Hero.jsx", line: 9, column: 7 });
  });

  it("finds a component's outermost element, which WebKit leaves out of the stack, by the component's own text", async () => {
    document.body.innerHTML = `<div id="c"><b>x</b></div>`;
    const o = location.origin, Card = new Function(`return function Card() {\n  if (this) return j("div", { late: 1 });\n  return j("div", {\n    kids: j("b", {}) });\n}`)() as () => void;
    const served = `import { j } from "react";\nexport ${Card.toString()}\n`, inner = `${o}/src/Card.jsx?t=2`;
    vi.stubGlobal("fetch", async (u: string) => ({ text: async () => (u === inner ? served : "nothing") }));
    const seen = vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ name: `${o}/src/main.jsx` }, { name: `${o}/node_modules/x.js` }, { name: inner }, { name: "https://elsewhere.example/a.js" }] as never);
    const owner = { type: Card }, used = { type: Card, _debugStack: { stack: `App@${o}/src/App.jsx:9:1` }, return: null };
    const child = { type: "b", _debugOwner: owner, _debugStack: { stack: `Card@${inner}:5:12` }, return: null }, el = document.getElementById("c") as unknown as Record<string, unknown>;
    el.__reactFiber$x = { type: "div", _debugOwner: owner, _debugStack: { stack: "Error: react-stack-top-frame" }, child, return: used };
    await openPartCode("t1", undefined, { ...deps, pick: pick("#c") });
    expect(opened().file).toMatchObject({ path: "/src/Card.jsx", line: 4 });
    // With nothing inside: the first of them, in whichever file of the page has the component.
    open.mockClear(); el.__reactFiber$x = { type: "div", _debugOwner: owner, _debugStack: { stack: "" }, return: used };
    await openPartCode("t1", undefined, { ...deps, pick: pick("#c") });
    expect(opened().file).toMatchObject({ path: "/src/Card.jsx", line: 3 });
    seen.mockRestore();
  });

  it("still opens with the names when the map cannot be read", async () => {
    document.body.innerHTML = `<button id="b">Go now</button>`;
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    (document.getElementById("b") as unknown as Record<string, unknown>).__reactFiber$x = { type: "button", _debugStack: { stack: `Hero@${location.origin}/src/Hero.jsx:3:12` }, return: null };
    expect(await openPartCode("t1", undefined, { ...deps, pick: pick("#b") })).toBe("opened");
    expect(opened().file).toBeUndefined();
    expect(opened().text).toBe("Go now");
  });

  it("reads nothing of a private tab, an agent's, another site's, or with the switch off", async () => {
    const p = pick("#b");
    for (const id of ["p1", "a1", "w1", "gone"]) expect(await openPartCode(id, undefined, { ...deps, pick: p })).toBe("refused");
    settings.value = { labsPartCode: false };
    expect(await openPartCode("t1", undefined, { ...deps, pick: p })).toBe("refused");
    expect(p).not.toHaveBeenCalled();
    expect(evalIn).not.toHaveBeenCalled();
  });

  it("opens nothing when the person cancels, or the tab went to another page meanwhile", async () => {
    document.body.innerHTML = `<b id="b">x</b>`;
    expect(await openPartCode("t1", undefined, { ...deps, pick: vi.fn(async () => ({ state: "cancelled" as const })) })).toBe("cancelled");
    const leaves = vi.fn(async (_: string, s: string) => { tabs.value = { tabs: [{ id: "t1", url: "https://example.com/" }] }; return run(s); });
    expect(await openPartCode("t1", undefined, { ...deps, evalIn: leaves, pick: pick("#b") })).toBe("cancelled");
    expect(open).not.toHaveBeenCalled();
  });

  it("does not poll the replacement document after a same-address reload during the first read", async () => {
    let finish!: (value: unknown) => void;
    const first = new Promise<unknown>((resolve) => { finish = resolve; });
    const read = vi.fn().mockReturnValueOnce(first).mockResolvedValue({ done: true, part: { tag: "button", text: "Old part" } });
    const opening = openPartCode("t1", { x: 1, y: 2 }, { ...deps, evalIn: read });
    expect(read).toHaveBeenCalledTimes(1);
    pages.value = { t1: { ...page, loadStart: 11, loadCompletion: 2 } };
    finish(null);
    expect(await opening).toBe("cancelled");
    expect(read).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("does not open an old part after a completion-only same-address reload", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise<unknown>((resolve) => { finish = resolve; });
    const read = vi.fn().mockResolvedValueOnce(null).mockReturnValueOnce(pending)
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ done: true, part: { tag: "button", text: "Fresh part" } });
    const opening = openPartCode("t1", { x: 1, y: 2 }, { ...deps, evalIn: read });
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    pages.value = { t1: { ...page, loadCompletion: 2 } };
    finish({ done: true, part: { tag: "button", text: "Old part" } });
    expect(await opening).toBe("cancelled");
    expect(open).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(await openPartCode("t1", { x: 1, y: 2 }, { ...deps, evalIn: read })).toBe("opened");
    expect(open).toHaveBeenCalledTimes(1);
    expect(opened()).toMatchObject({ tag: "button", text: "Fresh part" });
  });

  it("says so when the page answers nothing", async () => {
    expect(await openPartCode("t1", undefined, { ...deps, pick: pick("#nothing") })).toBe("unreadable");
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("sends the point and the path as data, never as code", () => {
    expect(partScript({ selector: "\u2028\"});alert(1)//" }, 1)).not.toContain("\u2028");
    expect(run(takeScript(99))).toBeNull();
  });
});
