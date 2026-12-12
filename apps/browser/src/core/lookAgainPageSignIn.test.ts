// @vitest-environment happy-dom
// Look again (Labs): a sign-in on the page's own form. The rule (a box that held text, then the page moving on by itself or the
// box going away), and the script that asks the page, run against a real DOM: only a number comes back, never what was typed.
import { afterEach, describe, expect, it } from "vitest";
import { PASSWORD_STATE_SCRIPT, PASSWORD_WALK_DEPTH, leave, observe, passwordStateScript, readPasswordState } from "./lookAgainPageSignIn";

const ask = (script: string = PASSWORD_STATE_SCRIPT): unknown => new Function(`return ${script}`)();
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

afterEach(() => { document.body.innerHTML = ""; });

describe("asking the page about its password boxes", () => {
  it("answers none, empty or holding text, and never what is typed", () => {
    expect(ask()).toBe(0);
    document.body.innerHTML = `<form><input name="user" value="sam"><input type="password" name="pw"></form>`;
    expect(ask()).toBe(1);
    const box = must(document.querySelector<HTMLInputElement>("input[type=password]"));
    box.value = "hunter2-secret";
    const answer = ask();
    expect(answer).toBe(2);
    expect(JSON.stringify(answer)).not.toContain("hunter2");
  });

  it("passes over disabled boxes and looks inside same-origin frames", () => {
    document.body.innerHTML = `<input type="password" disabled><iframe></iframe>`;
    const off = must(document.querySelector<HTMLInputElement>("input"));
    off.value = "typed while disabled";
    expect(ask()).toBe(0);
    const frame = must(document.querySelector("iframe"));
    const d = frame.contentDocument;
    if (!d) return; // happy-dom without frame documents: the top document was checked above
    d.body.innerHTML = `<input type="password">`;
    must(d.querySelector<HTMLInputElement>("input")).value = "x";
    expect(ask()).toBe(2);
  });

  it("takes only the three numbers as an answer", () => {
    expect(readPasswordState(0)).toBe(0);
    expect(readPasswordState(2)).toBe(2);
    for (const raw of [null, undefined, "2", 3, true, { s: 2 }]) expect(readPasswordState(raw)).toBeNull();
  });
});

describe("password boxes drawn by web components (round sixty-four)", () => {
  /** A host element with an open shadow root holding `html`, put in `into`. */
  const component = (into: Element | ShadowRoot, html: string, mode: "open" | "closed" = "open"): ShadowRoot => {
    const host = document.createElement("sign-in-form");
    into.appendChild(host);
    const root = host.attachShadow({ mode });
    root.innerHTML = html;
    return root;
  };
  const box = (root: ShadowRoot): HTMLInputElement => must(root.querySelector<HTMLInputElement>("input[type=password]"));

  it("sees a box inside an open shadow root, empty and then holding text, and never says what was typed", () => {
    const root = component(document.body, `<form><input name="user"><input type="password"></form>`);
    expect(ask()).toBe(1);
    box(root).value = "correct-horse-battery";
    const answer = ask();
    expect(answer).toBe(2);
    expect(JSON.stringify(answer)).not.toContain("horse");
    // The box going away with the component (a page that signs in with a script and redraws itself) reads as none.
    document.body.innerHTML = "";
    expect(ask()).toBe(0);
  });

  it("looks into shadow roots nested in shadow roots, and passes over disabled boxes there", () => {
    const outer = component(document.body, `<div class="card"></div>`);
    const inner = component(must(outer.querySelector(".card")), `<input type="password" disabled>`);
    box(inner).value = "typed while disabled";
    expect(ask()).toBe(0);
    const deeper = component(inner, `<input type="password">`);
    expect(ask()).toBe(1);
    box(deeper).value = "x";
    expect(ask()).toBe(2);
  });

  it("a filled box in a light-DOM form still answers before any component is looked at", () => {
    component(document.body, `<input type="password">`);
    document.body.insertAdjacentHTML("afterbegin", `<input type="password" id="top">`);
    must(document.querySelector<HTMLInputElement>("#top")).value = "x";
    expect(ask()).toBe(2);
  });

  it("cannot reach a closed shadow root, as the page's own scripts outside it cannot", () => {
    const root = component(document.body, `<input type="password">`, "closed");
    box(root).value = "x";
    expect(ask()).toBe(0);
  });

  it("stops looking past its budget and answers with what it found by then", () => {
    document.body.innerHTML = `<p>one</p><p>two</p><p>three</p>`;
    const root = component(document.body, `<input type="password">`);
    box(root).value = "x";
    expect(ask(passwordStateScript(0))).toBe(0);
    expect(ask(passwordStateScript(10))).toBe(2);
  });

  it("stops at its depth, so a page cannot keep it walking", () => {
    let at: Element | ShadowRoot = document.body;
    let last: ShadowRoot | null = null;
    for (let i = 0; i < PASSWORD_WALK_DEPTH + 2; i++) { last = component(at, `<div></div>`); at = must(last.querySelector("div")); }
    const deepest = component(at, `<input type="password">`);
    box(deepest).value = "x";
    expect(last).not.toBeNull();
    expect(ask()).toBe(0);
  });

  it("looks into a same-origin frame drawn inside a component, and into a component inside that frame", () => {
    const root = component(document.body, `<div class="slot"></div>`);
    // happy-dom loads no frame pages, so the frame is given a document of its own, as a same-origin frame has.
    const d = document.implementation.createHTMLDocument("frame");
    const frame = document.createElement("iframe");
    Object.defineProperty(frame, "contentDocument", { configurable: true, get: () => d });
    must(root.querySelector(".slot")).appendChild(frame);
    expect(ask()).toBe(0);
    const host = d.createElement("sign-in-form");
    d.body.appendChild(host);
    const inner = host.attachShadow({ mode: "open" });
    inner.innerHTML = `<input type="password">`;
    expect(ask()).toBe(1);
    box(inner).value = "x";
    expect(ask()).toBe(2);
    // Another site's frame cannot be read: asking it throws, and the walk goes on without it.
    Object.defineProperty(frame, "contentDocument", { get: () => { throw new Error("cross-origin"); } });
    expect(ask()).toBe(0);
  });
});

describe("what counts as a sign-in", () => {
  it("the page moving on by itself after a box held text", () => {
    const w = observe(undefined, 1, "news.example", 2).watch;
    expect(w).toEqual({ load: 1, host: "news.example", filled: true });
    expect(leave(w, "page")).toBe("news.example");
  });

  it("never the person's own Back, Reload or address bar, nor a page left with every box empty", () => {
    const filled = observe(undefined, 1, "news.example", 2).watch;
    expect(leave(filled, "browser")).toBeNull();
    const emptied = observe(filled, 1, "news.example", 1).watch;
    expect(emptied?.filled).toBe(false);
    expect(leave(emptied, "page")).toBeNull();
    expect(leave(undefined, "page")).toBeNull();
  });

  it("a box that held text gone from the page without a load (a page that signs in with a script)", () => {
    const w = observe(undefined, 3, "app.example", 2).watch;
    expect(observe(w, 3, "app.example", 0)).toEqual({ watch: undefined, signedIn: "app.example" });
    // A page that never had a box, or had only an empty one, says nothing when it has none.
    expect(observe(undefined, 3, "app.example", 0)).toEqual({ watch: undefined, signedIn: null });
    expect(observe(observe(undefined, 3, "app.example", 1).watch, 3, "app.example", 0).signedIn).toBeNull();
  });

  it("a watch from an earlier load does not carry into the next page", () => {
    const old = observe(undefined, 1, "news.example", 2).watch;
    expect(observe(old, 2, "news.example", 0).signedIn).toBeNull();
  });
});
