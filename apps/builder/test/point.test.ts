// @vitest-environment happy-dom
// Point at your app (Labs `labsPointAt`, docs/design/builder-point.md): what a pin says, how pins grow, and how an ask
// carries them to the model and back to the chat.
import { describe, expect, it } from "vitest";
import { buildAppDoc } from "../src/core/preview";
import {
  bootPointer, MAX_PINS, pinLabel, pinNext, pointOn, pointedName, pointedPaths, readPointed, splitPointed, tweaksFor, withPointed, type Pointed,
} from "../src/core/point";

const pin = (text: string, path: string, kind = "button"): Pointed => ({ kind, text, path, html: `<button>${text}</button>` });

describe("Point at your app", () => {
  it("is off unless the Builder setting says so", () => {
    expect(pointOn(undefined)).toBe(false);
    expect(pointOn({})).toBe(false);
    expect(pointOn({ labsPointAt: true })).toBe(true);
    expect(pointOn({ labsPointAt: "yes" })).toBe(false);
  });

  it("reads only well-formed messages from the frame and clips what it keeps", () => {
    expect(readPointed({ kind: "button" })).toBeNull();
    expect(readPointed({ kind: 3, text: "a", path: "body > button", html: "" })).toBeNull();
    const got = readPointed({ kind: "button", text: "x".repeat(200), path: "body > button:nth-of-type(1)", html: "<b>".repeat(200) });
    expect(got?.text.length).toBeLessThanOrEqual(40);
    expect(got?.html.length).toBeLessThanOrEqual(160);
  });

  it("names a part in plain words, never by path", () => {
    expect(pointedName(pin("Add habit", "body > button"))).toBe("the button “Add habit”");
    expect(pinLabel(pin("Add habit", "body > button"))).toBe("Button: Add habit");
    expect(pinLabel(pin("Add habit", "body > button"))).not.toContain("body");
  });

  it("replaces a pin, adds with Shift up to three, and a second click on the same part takes it off", () => {
    const a = pin("A", "#a"), b = pin("B", "#b"), c = pin("C", "#c"), d = pin("D", "#d");
    expect(pinNext([a], b, false)).toEqual([b]);
    let pins = pinNext([], a, true);
    pins = pinNext(pins, b, true);
    pins = pinNext(pins, c, true);
    pins = pinNext(pins, d, true);
    expect(pins).toHaveLength(MAX_PINS);
    expect(pinNext(pins, b, true).map((p) => p.path)).not.toContain("#b");
  });

  it("adds what was pointed at to the ask and the chat gets the person's words back", () => {
    const ask = withPointed("make it green", [pin("Save, at once", "#save"), pin("Title", "body > h1:nth-of-type(1)", "heading")]);
    expect(ask).toContain("make it green");
    expect(ask).toContain("#save");
    expect(splitPointed(ask)).toEqual({ said: "make it green", pointed: ["the button “Save, at once”", "the heading “Title”"] });
    expect(pointedPaths(ask)).toEqual(["#save", "body > h1:nth-of-type(1)"]);
  });

  it("leaves an ask with nothing pinned as typed", () => {
    expect(withPointed("a timer", [])).toBe("a timer");
    expect(splitPointed("a timer")).toEqual({ said: "a timer", pointed: [] });
    expect(pointedPaths("a timer")).toEqual([]);
  });

  it("offers changes that fit the kind of part", () => {
    expect(tweaksFor("button").map((t) => t.label)).toContain("Stand out more");
    expect(tweaksFor("list").map((t) => t.label)).toContain("Add a search");
    expect(tweaksFor("something else").length).toBeGreaterThan(0);
  });

  it("puts the pointer in the preview only when asked, and never in the smoke run", () => {
    const html = "<!doctype html><html><body><button>Go</button></body></html>";
    expect(buildAppDoc(html, { theme: "light" }, "c1")).not.toContain("data-mini-point");
    expect(buildAppDoc(html, { theme: "light", point: true }, "c1")).toContain("data-mini-point");
    expect(buildAppDoc(html, { theme: "light", point: true, smoke: "function(){}" }, "c1")).not.toContain("data-mini-point");
  });
});

describe("the pointer inside the preview", () => {
  function boot() {
    document.body.innerHTML = '<ul><li>One</li></ul><button id="go">Go now</button>';
    const posted: Record<string, unknown>[] = [];
    const parent = { postMessage: (m: { payload: string }) => posted.push(JSON.parse(m.payload)) };
    const win = {
      document, parent, matchMedia: window.matchMedia.bind(window), setTimeout: window.setTimeout.bind(window),
      addEventListener: window.addEventListener.bind(window),
    } as unknown as Window;
    bootPointer(win, { channel: "c1" });
    const cmd = (type: string, body: object) =>
      window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type, ...body }, source: parent as unknown as Window }));
    return { posted, cmd };
  }

  it("does nothing until Point is on, then reports the part instead of pressing it", () => {
    const { posted, cmd } = boot();
    let pressed = 0;
    const go = document.getElementById("go") as HTMLButtonElement;
    go.addEventListener("click", () => pressed++);
    go.click();
    expect(pressed).toBe(1);
    expect(posted).toEqual([]);
    cmd("point", { on: true });
    go.click();
    expect(pressed).toBe(1);
    expect(posted[0]).toMatchObject({ type: "pointed", kind: "button", text: "Go now", path: "#go", add: false });
    document.querySelector("li")?.click();
    expect(posted[1]).toMatchObject({ type: "pointed", kind: "row" });
    // The words of a part with one piece of text; in a row with several, those that were pressed.
    expect(posted[0]).toMatchObject({ words: "Go now" });
    document.body.insertAdjacentHTML("beforeend", '<ul><li id="many"><b>Water  the\n plants</b> <button>Done</button></li></ul>');
    (document.querySelector("#many > b") as HTMLElement).click();
    expect(posted[2]).toMatchObject({ kind: "row", path: "#many", words: "Water the plants" });
    (document.getElementById("many") as HTMLElement).click();
    expect(posted[3]).not.toHaveProperty("words");
    expect(readPointed(posted[2] as Record<string, unknown>)?.words).toBe("Water the plants");
    for (const words of [7, "", "x".repeat(301)]) expect(readPointed({ ...(posted[2] as object), words })).not.toHaveProperty("words");
  });

  it("with the keyboard: a part that takes no focus of its own is a Tab stop while Point is on, and Enter picks it", async () => {
    const { posted, cmd } = boot();
    const li = document.querySelector("li") as HTMLElement;
    const enter = (el: HTMLElement, o: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...o });
      el.focus();
      el.dispatchEvent(e);
      return e;
    };
    expect(li.hasAttribute("tabindex")).toBe(false);
    cmd("point", { on: true });
    expect(li.tabIndex).toBe(0);
    enter(li);
    expect(document.activeElement).toBe(li);
    expect(posted).toHaveLength(1);
    // What the model is told of the part is the app's own markup.
    expect(posted[0]).toMatchObject({ type: "pointed", kind: "row", text: "One", html: "<li>One</li>", add: false });
    // On a button the key picks it once and never presses it.
    expect(enter(document.getElementById("go") as HTMLElement, { shiftKey: true }).defaultPrevented).toBe(true);
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ kind: "button", add: true });
    // A row the app draws later can be reached too.
    document.querySelector("ul")?.insertAdjacentHTML("beforeend", "<li>Two</li>");
    await new Promise((r) => setTimeout(r, 0));
    const later = document.querySelectorAll("li")[1] as HTMLElement;
    expect(later.tabIndex).toBe(0);
    enter(later);
    expect(posted[2]).toMatchObject({ kind: "row", text: "Two" });
    cmd("point", { on: false });
    expect(document.querySelector("[tabindex]")).toBeNull();
    enter(document.getElementById("go") as HTMLElement);
    expect(posted).toHaveLength(3);
  });

  it("ignores commands from anywhere but the parent on its own channel", () => {
    const { posted } = boot();
    window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type: "point", on: true } }));
    document.getElementById("go")?.click();
    expect(posted).toEqual([]);
  });

  it("says when Esc stops pointing", () => {
    const { posted, cmd } = boot();
    cmd("point", { on: true });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(posted.at(-1)).toEqual({ type: "point-off" });
  });
});
