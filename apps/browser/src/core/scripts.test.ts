import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearFindScript, clickScript, findCountScript, mediaScript, pageColorScript, readScript, searchScript, typeScript } from "./scripts";

const run = <T = any>(script: string): T => (0, eval)(script) as T;

beforeEach(() => {
  // happy-dom has no layout: give every element a size so "visible" checks pass.
  (Element.prototype as any).getBoundingClientRect = () => ({ left: 0, top: 0, width: 80, height: 20, right: 80, bottom: 20 });
  (Element.prototype as any).scrollIntoView = () => {};
  document.title = "Fixture";
  document.body.innerHTML = `
    <a id="more" href="https://example.com/more">Read more</a>
    <a href="javascript:void(0)">Skip me</a>
    <button id="ok">Save changes</button>
    <button id="cancel">Cancel</button>
    <form id="f"><input id="q" name="q"><textarea id="t"></textarea><input id="pw" type="password" name="pw"><input id="cc" name="card_number"><input id="cc2" autocomplete="cc-number"><div id="ce" contenteditable="true"></div><span id="nope">x</span></form>
    <p>Hello <b>world</b> and world again</p>`;
  document.getElementById("ok")!.addEventListener("click", () => document.body.setAttribute("data-clicked", "ok"));
});

const byId = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id}`);
  return el;
};

describe("clickScript", () => {
  it("clicks by selector", () => {
    const r = run(clickScript({ selector: "#ok" }));
    expect(r).toMatchObject({ ok: true, tag: "button", text: "Save changes" });
    expect(document.body.getAttribute("data-clicked")).toBe("ok");
  });
  it("clicks by visible text, exact first then closest partial", () => {
    expect(run(clickScript({ text: "cancel" }))).toMatchObject({ ok: true, text: "Cancel" });
    expect(run(clickScript({ text: "save" }))).toMatchObject({ ok: true, tag: "button" });
  });
  it("reports not_found for unknown selector, bad selector and unknown text", () => {
    expect(run(clickScript({ selector: "#missing" }))).toEqual({ ok: false, reason: "not_found" });
    expect(run(clickScript({ selector: "###" }))).toEqual({ ok: false, reason: "not_found" });
    expect(run(clickScript({ text: "no such control" }))).toEqual({ ok: false, reason: "not_found" });
  });
  it("refuses password fields", () => {
    expect(run(clickScript({ selector: "#pw" }))).toMatchObject({ ok: false, reason: "guard" });
  });
  it("embeds user input safely (quotes, backticks, script tags, line separators)", () => {
    const nasty = `"); document.body.setAttribute('pwned','1'); ("\`</script> `;
    expect(run(clickScript({ text: nasty }))).toEqual({ ok: false, reason: "not_found" });
    expect(document.body.getAttribute("pwned")).toBeNull();
  });
});

describe("typeScript", () => {
  it("types into an input and fires input/change", () => {
    const seen: string[] = [];
    const q = document.getElementById("q") as HTMLInputElement;
    q.addEventListener("input", () => seen.push(`input:${q.value}`));
    q.addEventListener("change", () => seen.push("change"));
    expect(run(typeScript({ selector: "#q", text: "tauri v2" }))).toEqual({ ok: true, submitted: false });
    expect(q.value).toBe("tauri v2");
    expect(seen).toEqual(["input:tauri v2", "change"]);
  });
  it("types into textareas and contenteditable", () => {
    run(typeScript({ selector: "#t", text: "line one\nline two" }));
    expect((document.getElementById("t") as HTMLTextAreaElement).value).toBe("line one\nline two");
    run(typeScript({ selector: "#ce", text: "rich" }));
    expect(document.getElementById("ce")!.textContent).toBe("rich");
  });
  it("submits with Enter and the form", () => {
    let submitted = false, enter = false;
    const f = document.getElementById("f") as HTMLFormElement;
    (f as any).requestSubmit = () => { submitted = true; };
    document.getElementById("q")!.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") enter = true; });
    expect(run(typeScript({ selector: "#q", text: "x", submit: true }))).toEqual({ ok: true, submitted: true });
    expect(submitted && enter).toBe(true);
  });
  it("Guard: refuses password and payment fields", () => {
    for (const sel of ["#pw", "#cc", "#cc2"]) {
      expect(run(typeScript({ selector: sel, text: "secret" })), sel).toMatchObject({ ok: false, reason: "guard" });
    }
    expect((document.getElementById("pw") as HTMLInputElement).value).toBe("");
  });
  it("rejects non-editable and missing elements", () => {
    expect(run(typeScript({ selector: "#nope", text: "x" }))).toMatchObject({ ok: false, reason: "not_editable" });
    expect(run(typeScript({ selector: "#zzz", text: "x" }))).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("readScript / findCountScript", () => {
  it("returns title, text and web links only", () => {
    const r = run(readScript());
    expect(r.title).toBe("Fixture");
    expect(r.links).toEqual([{ text: "Read more", href: "https://example.com/more" }]);
  });
  it("bounds links to 100 and text to the cap", () => {
    document.body.innerHTML = Array.from({ length: 150 }, (_, i) => `<a href="https://x.dev/${i}">link ${i}</a>`).join("") + "x".repeat(500);
    const r = run(readScript(100));
    expect(r.links).toHaveLength(100);
    expect(r.text.length).toBeLessThanOrEqual(100);
  });
  it("reads the text inside open shadow roots after the page text, without repeating slotted text", () => {
    document.body.innerHTML = `<p>Outside words</p><x-card id="card"><span>slotted words</span></x-card><x-closed id="closed"></x-closed>`;
    const sr = byId("card").attachShadow({ mode: "open" });
    sr.innerHTML = `<style>.a{color:red}</style><script>var x=1;</script><h2>Inside heading</h2><div style="display:none">Hidden words</div><slot></slot><a href="https://example.com/inner">Inner link</a>`;
    byId("closed").attachShadow({ mode: "closed" }).innerHTML = "<p>Closed words</p>";
    const r = run(readScript());
    expect(r.text).toContain("Outside words");
    expect(r.text).toContain("Inside heading");
    expect(r.text.indexOf("Inside heading")).toBeGreaterThan(r.text.indexOf("Outside words"));
    expect(r.text.match(/slotted words/g)).toHaveLength(1);
    for (const left of ["color:red", "var x=1", "Hidden words", "Closed words"]) expect(r.text).not.toContain(left);
    expect(r.links).toEqual([{ text: "Inner link", href: "https://example.com/inner" }]);
  });
  it("reads shadow roots nested in shadow roots, and skips a component that is not shown", () => {
    document.body.innerHTML = `<x-a id="a"></x-a><x-b id="b" style="display:none"></x-b>`;
    const a = byId("a").attachShadow({ mode: "open" });
    a.innerHTML = `<p>Level one</p><x-c id="c"></x-c>`;
    (a.getElementById("c") as Element).attachShadow({ mode: "open" }).innerHTML = "<p>Level two</p>";
    byId("b").attachShadow({ mode: "open" }).innerHTML = "<p>Never shown</p>";
    const r = run(readScript());
    expect(r.text).toContain("Level one");
    expect(r.text).toContain("Level two");
    expect(r.text).not.toContain("Never shown");
  });
  it("reads a same-origin frame under a Frame heading, and leaves out a frame it may not read or one that is not shown", () => {
    document.body.innerHTML = `<p>Top words</p><iframe id="same" srcdoc=""></iframe><iframe id="other" srcdoc=""></iframe><iframe id="gone" srcdoc="" style="display:none"></iframe><iframe id="veiled" srcdoc="" style="visibility:hidden"></iframe>`;
    const frameDoc = (html: string, href: string) => {
      const d = document.implementation.createHTMLDocument("frame");
      d.body.innerHTML = html;
      Object.defineProperty(d, "location", { value: { href } });
      return d;
    };
    const give = (id: string, doc: Document | null) => Object.defineProperty(byId(id), "contentDocument", { value: doc });
    give("same", frameDoc(`<p>Frame words</p><a href="https://app.example/doc">Frame link</a>`, "https://app.example/embed"));
    give("other", null); // another origin: the engine hands back nothing
    give("gone", frameDoc("<p>Hidden frame words</p>", "https://app.example/x"));
    give("veiled", frameDoc("<p>Invisible frame words</p>", "https://app.example/y"));
    const r = run(readScript());
    expect(r.text).toContain("Top words");
    expect(r.text).toContain("Frame: app.example\nFrame words");
    expect(r.text).not.toContain("Hidden frame words");
    expect(r.text).not.toContain("Invisible frame words");
    expect(r.links).toEqual(expect.arrayContaining([{ text: "Frame link", href: "https://app.example/doc" }]));
  });
  it("reads a frame inside a shadow root, and a real srcdoc frame", () => {
    document.body.innerHTML = `<x-f id="f"></x-f><iframe srcdoc="<p>Inline frame words</p>"></iframe>`;
    byId("f").attachShadow({ mode: "open" }).innerHTML = "<p>Component words</p>";
    const r = run(readScript());
    expect(r.text).toContain("Component words");
    expect(r.text).toContain("Frame: this page\nInline frame words");
  });
  it("shares one cap between the page, its shadow roots and its frames", () => {
    document.body.innerHTML = `<x-big id="big"></x-big><p>${"p".repeat(60)}</p>`;
    byId("big").attachShadow({ mode: "open" }).innerHTML = `<p>${"s".repeat(500)}</p>`;
    const r = run(readScript(100));
    expect(r.text).toHaveLength(100);
    expect(r.text.startsWith("p".repeat(60))).toBe(true);
    expect(run(readScript(40)).text).toBe("p".repeat(40));
  });
  it("gives a page with no shadow roots or frames exactly its body text", () => {
    document.body.innerHTML = "<p>Plain page</p>";
    expect(run(readScript()).text).toContain("Plain page");
  });
  it("counts case-insensitive matches", () => {
    // biome-ignore lint/performance/useDomNodeTextContent: jsdom has no layout, so this stands in for the reading of rendered text the script under test does
    (document.body as any).innerText = document.body.textContent;
    expect(run(findCountScript("WORLD"))).toEqual({ count: 2 });
    expect(run(findCountScript(""))).toEqual({ count: 0 });
  });
});

describe("pageColorScript", () => {
  const origin = location.origin;
  const read = () => run<string | null>(pageColorScript(origin));
  const meta = (content: string, media?: string) => { const m = document.createElement("meta"); m.setAttribute("name", "theme-color"); m.setAttribute("content", content); if (media) m.setAttribute("media", media); document.head.appendChild(m); };
  beforeEach(() => { document.head.innerHTML = ""; document.documentElement.removeAttribute("style"); document.body.removeAttribute("style"); });

  it("prefers a theme-color meta", () => {
    document.body.style.backgroundColor = "rgb(1, 2, 3)";
    meta("rgb(10, 20, 30)");
    expect(read()).toBe("rgb(10, 20, 30)");
  });
  it("skips a meta whose media does not match and takes the next", () => {
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: (q: string) => ({ matches: q === "(prefers-color-scheme: light)" }) });
    meta("rgb(0, 0, 0)", "(prefers-color-scheme: dark)");
    meta("rgb(250, 250, 250)", "(prefers-color-scheme: light)");
    expect(read()).toBe("rgb(250, 250, 250)");
  });
  it("falls back to the body, then the html element, background", () => {
    document.body.style.backgroundColor = "rgb(12, 34, 56)";
    expect(read()).toBe("rgb(12, 34, 56)");
    document.body.removeAttribute("style");
    document.documentElement.style.backgroundColor = "rgb(65, 43, 21)";
    expect(read()).toBe("rgb(65, 43, 21)");
  });
  it("gives nothing for a transparent background, an image, or a colour that does not parse", () => {
    expect(read()).toBeNull();
    document.body.style.backgroundColor = "rgba(0, 0, 0, 0)";
    expect(read()).toBeNull();
    document.body.style.backgroundColor = "rgb(1, 2, 3)";
    document.body.style.backgroundImage = "url(https://example.com/x.png)";
    expect(read()).toBeNull();
    document.body.removeAttribute("style");
    meta("url(https://example.com/x.png); x");
    meta("var(--x)");
    expect(read()).toBeNull();
  });
  it("gives a see-through colour as it looks painted, never as its solid hue", () => {
    // 5% black over a white html element is near white, not black.
    document.documentElement.style.backgroundColor = "rgb(255, 255, 255)";
    document.body.style.backgroundColor = "rgba(0, 0, 0, 0.05)";
    expect(read()).toBe("rgb(242, 242, 242)");
    // Over a coloured html element it mixes with that colour.
    document.documentElement.style.backgroundColor = "rgb(0, 0, 200)";
    document.body.style.backgroundColor = "rgba(200, 0, 0, 0.5)";
    expect(read()).toBe("rgb(100, 0, 100)");
    // With nothing opaque under it, it is painted over the page's canvas colour (white where the engine names none).
    document.documentElement.removeAttribute("style");
    const painted = read();
    expect(painted).toMatch(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
    document.body.removeAttribute("style");
    meta("rgba(10, 20, 30, 0.5)");
    expect(read()).toMatch(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
    expect(read()).not.toBe("rgb(10, 20, 30)");
  });
  describe("a sticky or fixed header", () => {
    const header = (style: string, inner = "") => {
      document.body.innerHTML = `<header id="hd" style="${style}">${inner}</header><main id="main">Page</main>`;
      return byId("hd");
    };
    // happy-dom has no layout: say what is drawn at the top centre of the view.
    const original = document.elementFromPoint;
    const setPoint = (value: typeof document.elementFromPoint) => Object.defineProperty(document, "elementFromPoint", { value, configurable: true, writable: true });
    const at = (el: Element | null) => setPoint(() => el);
    afterEach(() => setPoint(original));
    it("gives the header's colour over the page's own", () => {
      document.body.style.backgroundColor = "rgb(1, 2, 3)";
      at(header("position:sticky;top:0;background-color:rgb(250, 240, 230)"));
      expect(read()).toBe("rgb(250, 240, 230)");
      at(header("position:fixed;top:0;background-color:rgb(9, 8, 7)", `<nav id="nav"><a id="lnk">x</a></nav>`).querySelector("#lnk"));
      expect(read()).toBe("rgb(9, 8, 7)");
    });
    it("gives the header's colour when the body carries an image", () => {
      document.body.style.backgroundImage = "url(https://example.com/x.png)";
      at(header("position:sticky;background-color:rgb(20, 22, 24)"));
      expect(read()).toBe("rgb(20, 22, 24)");
    });
    it("keeps a theme-color meta ahead of the header", () => {
      meta("rgb(10, 20, 30)");
      at(header("position:sticky;background-color:rgb(250, 240, 230)"));
      expect(read()).toBe("rgb(10, 20, 30)");
    });
    it("takes the colour of an opaque bar inside a see-through fixed header", () => {
      at(header("position:fixed", `<div id="bar" style="background-color:rgb(40, 50, 60)"><span id="s">Logo</span></div>`).querySelector("#s"));
      expect(read()).toBe("rgb(40, 50, 60)");
    });
    it("ignores a header that is not sticky or fixed, and a see-through one over the page", () => {
      document.body.style.backgroundColor = "rgb(1, 2, 3)";
      at(header("background-color:rgb(250, 240, 230)"));
      expect(read()).toBe("rgb(1, 2, 3)");
      at(header("position:sticky"));
      expect(read()).toBe("rgb(1, 2, 3)");
      at(header("position:sticky;background-color:rgba(250, 240, 230, 0.5)"));
      expect(read()).toBe("rgb(1, 2, 3)");
    });
    it("gives up on a header drawn with an image rather than guess", () => {
      document.body.style.backgroundColor = "rgb(1, 2, 3)";
      at(header("position:sticky;background-color:rgb(250, 240, 230);background-image:url(https://example.com/x.png)"));
      expect(read()).toBe("rgb(1, 2, 3)");
    });
    it("copes with nothing at the point", () => {
      document.body.style.backgroundColor = "rgb(1, 2, 3)";
      at(null);
      expect(read()).toBe("rgb(1, 2, 3)");
    });
  });
  it("gives nothing when the page is no longer on the origin asked for", () => {
    meta("rgb(10, 20, 30)");
    expect(run<string | null>(pageColorScript("https://other.example"))).toBeNull();
  });
});

describe("mediaScript", () => {
  interface State { paused: boolean; ended: boolean; muted: boolean; volume: number; readyState: number; currentTime: number }
  const make = (tag: string, o: Partial<State> = {}, rect = { left: 0, top: 0, right: 80, bottom: 20 }) => {
    const el = document.createElement(tag);
    const state: State = { paused: false, ended: false, muted: false, volume: 1, readyState: 4, currentTime: 0, ...o };
    for (const key of Object.keys(state) as (keyof State)[]) {
      Object.defineProperty(el, key, { get: () => state[key], set: (v) => { Object.assign(state, { [key]: v }); }, configurable: true });
    }
    Object.assign(el, {
      pause: () => { state.paused = true; },
      play: () => { state.paused = false; return Promise.reject(new Error("refused")); },
      getBoundingClientRect: () => rect,
    });
    document.body.appendChild(el);
    return { el, state };
  };

  it("reports the state without changing anything", () => {
    make("video"); make("audio", { paused: true });
    expect(run(mediaScript("state"))).toEqual({ found: 2, changed: 0, playing: true });
    expect(run(mediaScript("state"))).toEqual({ found: 2, changed: 0, playing: true });
  });

  it("pauses exactly what audibleScript counts", () => {
    const loud = make("video"), quiet = make("audio", { muted: true }), zero = make("audio", { volume: 0 }), idle = make("video", { paused: true }), early = make("video", { readyState: 2 });
    expect(run(mediaScript("pause"))).toEqual({ found: 1, changed: 1, playing: false });
    expect(loud.state.paused).toBe(true);
    expect([quiet, zero, early].every((m) => !m.state.paused)).toBe(true);
    expect(idle.state.paused).toBe(true);
  });

  it("answers found 0 when nothing plays sound or the page has no media", () => {
    expect(run(mediaScript("pause"))).toEqual({ found: 0, changed: 0, playing: false });
    make("video", { paused: true });
    expect(run(mediaScript("pause"))).toEqual({ found: 0, changed: 0, playing: false });
  });

  it("starts one element: the one with a position first, then the largest, and survives a refused play", async () => {
    const small = make("video", { paused: true }, { left: 0, top: 0, right: 10, bottom: 10 });
    const big = make("video", { paused: true }, { left: 0, top: 0, right: 100, bottom: 100 });
    expect(run(mediaScript("play"))).toEqual({ found: 2, changed: 1, playing: false });
    expect(big.state.paused).toBe(false);
    expect(small.state.paused).toBe(true);
    big.state.paused = true; big.state.currentTime = 0; small.state.currentTime = 12;
    run(mediaScript("play"));
    expect(small.state.paused).toBe(false);
    await Promise.resolve(); // the refusal was caught: no unhandled rejection
  });

  it("does not start a finished, muted or silent element", () => {
    make("video", { paused: true, ended: true }); make("video", { paused: true, muted: true }); make("audio", { paused: true, volume: 0 });
    expect(run(mediaScript("play"))).toEqual({ found: 0, changed: 0, playing: false });
  });

  it("looks at the first 50 elements only", () => {
    for (let i = 0; i < 60; i++) make("audio", { paused: true });
    expect(run(mediaScript("state")).found).toBe(50);
  });
});

describe("searchScript", () => {
  const found = () => run<{ host: string; candidates: { title: string; href: string; snippet: string }[]; text: string }>(searchScript(8));

  it("finds heading links on a duckduckgo-style page and a bing-style page", () => {
    document.body.innerHTML = `
      <nav><a href="http://localhost:3000/settings"><h3>Settings</h3></a></nav>
      <article data-testid="result"><div><h2><a href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fa.example%2F"><span>Alpha</span></a></h2></div>
        <div data-result="snippet">Alpha is   the first
        thing.</div></article>
      <ol><li class="b_algo"><h2><a href="https://b.example/page">Beta</a></h2><div class="b_caption"><p>Beta is second.</p></div></li></ol>
      <div><div><a href="https://c.example/"><h3>Gamma</h3></a><div>Gamma snippet text here.</div></div></div>
      <p>Not a result <a href="https://d.example/">plain link</a></p>`;
    const r = found();
    expect(r.host).toBe("localhost");
    expect(r.candidates).toEqual([
      { title: "Alpha", href: "https://duckduckgo.com/l/?uddg=https%3A%2F%2Fa.example%2F", snippet: "Alpha is the first thing." },
      { title: "Beta", href: "https://b.example/page", snippet: "Beta is second." },
      { title: "Gamma", href: "https://c.example/", snippet: "Gamma snippet text here." },
    ]);
    expect(r.text).toContain("Alpha");
  });

  it("skips hidden nodes and links back to the page's own site", () => {
    document.body.innerHTML = `
      <div style="display:none"><h2><a href="https://hidden.example/">Hidden</a></h2></div>
      <h2><a href="http://localhost:3000/own">Own page</a></h2>
      <h2><a href="javascript:void(0)">Script</a></h2>
      <h2><a href="https://shown.example/">Shown</a></h2>`;
    expect(found().candidates.map((c) => c.title)).toEqual(["Shown"]);
  });

  it("caps the candidates and returns an empty list for a page without results", () => {
    document.body.innerHTML = Array.from({ length: 60 }, (_, i) => `<h2><a href="https://r${i}.example/">R${i}</a></h2>`).join("");
    expect(run<{ candidates: unknown[] }>(searchScript(2)).candidates).toHaveLength(6);
    expect(found().candidates).toHaveLength(24);
    document.body.innerHTML = "<p>No results found.</p>";
    expect(found()).toMatchObject({ candidates: [], text: "No results found." });
  });

  it("cuts the page text it keeps for classifying a failure", () => {
    document.body.innerHTML = `<p>${"word ".repeat(400)}</p>`;
    expect(found().text.length).toBe(600);
  });
});

describe("clearFindScript", () => {
  // A page's own selection is stubbed: the test DOM keeps no caret of a box in it, as WebKit does.
  const run = (sel: Record<string, unknown>, active: unknown) => new Function("window", "document", `return ${clearFindScript}`)({ getSelection: () => sel }, { activeElement: active });
  const box = () => { const calls: string[] = []; return { calls, el: { tagName: "INPUT", selectionStart: 2, selectionEnd: 2, setSelectionRange: (a: number, b: number) => calls.push(`caret ${a} ${b}`) }, sel: { isCollapsed: false, removeAllRanges: () => calls.push("clear"), collapseToEnd: () => calls.push("collapse"), anchorNode: null as unknown } }; };

  it("takes the match off and puts the caret back in the box being typed in", () => {
    const b = box();
    expect(run(b.sel, b.el)).toBe(true);
    expect(b.calls).toEqual(["clear", "caret 2 2"]);
  });

  it("leaves a caret alone when nothing was found, and keeps it in rich text", () => {
    const b = box();
    run({ ...b.sel, isCollapsed: true }, b.el);
    expect(b.calls).toEqual([]);
    run(b.sel, { isContentEditable: true, contains: () => true, tagName: "DIV" });
    expect(b.calls).toEqual(["collapse"]);
    run(b.sel, { tagName: "BODY" });
    expect(b.calls).toEqual(["collapse", "clear"]);
  });
});
