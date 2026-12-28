// @vitest-environment happy-dom
// Point at your app (Labs `labsPointAt`, docs/design/builder-point.md): what a pin says, how pins grow, and how an ask
// carries them to the model and back to the chat.
import { describe, expect, it } from "vitest";
import { buildAppDoc } from "../src/core/preview";
import {
  bootPointer, foldPointed, listFull, MAX_NOTED, MAX_PINS, notePin, onOneLine, pinLabel, pinNext, pinOfComment, pointOn, pointedName, pointedPaths, readLocated, readPointed, relocate, splitPointed, tweaksFor, withPointed, type Pointed,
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

describe("several parts, each with words of its own", () => {
  const save = pin("Save", "#save"), title = pin("Habits", "h1", "heading");

  it("puts a part in the list with its words, changes them, adds a second wish and stops when the list is full", () => {
    let list = notePin(notePin([], save, "make it  green"), title, "Say Good habits");
    expect(list.map((p) => p.said)).toEqual(["make it green", "Say Good habits"]);
    list = notePin(list, save, "make it blue");
    expect(list.map((p) => p.said)).toEqual(["make it blue", "Say Good habits"]);
    list = notePin(list, save, "Bigger", true);
    expect(list[0]?.said).toBe("make it blue\nBigger");
    expect(notePin(list, save, "Bigger", true)[0]?.said).toBe("make it blue\nBigger");
    let full: Pointed[] = [];
    for (let i = 0; i < MAX_NOTED + 2; i++) full = notePin(full, pin(`B${i}`, `#b${i}`), "x");
    expect(full).toHaveLength(MAX_NOTED);
    expect(listFull(full)).toBe(true);
    expect(notePin(full, pin("B0", "#b0"), "y")[0]?.said).toBe("y");
  });

  it("keeps the list whatever is pointed at next, and a press on a part in it takes nothing off", () => {
    const list = notePin([], save, "make it green");
    expect(pinNext(list, title, false).map((p) => p.path)).toEqual(["#save", "h1"]);
    expect(pinNext(pinNext(list, title, false), pin("Go", "#go"), false).map((p) => p.path)).toEqual(["#save", "#go"]);
    expect(pinNext(list, save, false)).toEqual(list);
  });

  it("says each change on a line of its own that names its part, and one part alone as it was typed", () => {
    const one = notePin([], save, "make it green");
    expect(splitPointed(withPointed("", one))).toEqual({ said: "make it green", pointed: ["the button “Save”"] });
    const two = notePin(one, title, "Say Good habits"), ask = withPointed("Add a search box", two);
    expect(splitPointed(ask).said).toBe("Make these changes:\n- On the button “Save”: make it green\n- On the heading “Habits”: Say Good habits\n- Add a search box");
    expect(pointedPaths(ask)).toEqual(["#save", "h1"]);
    // The words in the box have no part, so they may be about the whole app.
    expect(ask).not.toContain("Change only what I pointed at");
    expect(withPointed("", two)).toContain("Change only what I pointed at");
    expect(foldPointed("make them round", [...one, pin("Go", "#go"), pin("Stop", "#stop")]).said).toBe("Make these changes:\n- On the button “Save”: make it green\n- On the button “Go” and the button “Stop”: make them round");
    expect(onOneLine(splitPointed(ask).said)).toBe("On the button “Save”: make it green; On the heading “Habits”: Say Good habits; Add a search box");
    // Folded once, the words are in the ask and the parts are places alone: folding again says nothing twice.
    const f = foldPointed("", two);
    expect(foldPointed(f.said, f.pins)).toEqual(f);
  });

  it("takes a comment along by its words, and by its place only once the part is found again", () => {
    const c = pinOfComment({ text: "Bigger\n title", by: "Ben", part: { label: "Heading: Habits", path: "body > h1" } });
    expect(c).toMatchObject({ kind: "heading", text: "Habits", said: "Bigger title", by: "Ben", seek: true });
    expect(withPointed("", [c])).toBe("On the heading “Habits”: Bigger title");
    const found = readLocated({ found: [{ i: 0, kind: "heading", text: "Habits", path: "main > h1", html: "<h1>Habits</h1>" }, { i: "x" }, null] });
    const [now] = relocate([c], [c], found);
    expect(now).toEqual({ kind: "heading", text: "Habits", path: "main > h1", html: "<h1>Habits</h1>", said: "Bigger title", by: "Ben" });
    expect(pointedPaths(withPointed("", [now as Pointed]))).toEqual(["main > h1"]);
    const same = [now as Pointed];
    expect(relocate(same, same, readLocated({ found: [{ i: 0, ...now }] }))).toBe(same);
    // An answer to another question, or none, changes nothing.
    expect(relocate([c], [save], found)[0]).toBe(c);
    expect(readLocated({})).toEqual([]);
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

  it("finds parts again by place and name, where they moved to, and never one of several", () => {
    const { posted, cmd } = boot();
    document.body.innerHTML = '<main><h2>Two</h2><h1>Habits</h1><button>Go</button><button>Go</button></main>';
    cmd("locate", { parts: [{ path: "body > h1", kind: "heading", text: "Habits" }, { path: "main > h2", kind: "heading", text: "Two" }, { path: "main > h2", kind: "heading", text: "Gone" }, { path: "#go", kind: "button", text: "Go" }, 7] });
    const got = posted.find((m) => m.type === "located")?.found as { i: number; path: string; html: string }[];
    expect(got.map((f) => f.i)).toEqual([0, 1]);
    expect(document.querySelector(got[0]?.path ?? "")?.textContent).toBe("Habits");
    expect(got[0]?.html).toBe("<h1>Habits</h1>");
  });

  it("keeps the words of two blocks apart in the name of a part, and still finds one named before it did", () => {
    const { posted, cmd } = boot();
    document.body.innerHTML = "<main><section><h2>Open</h2><p>To<b>day</b>.</p></section></main>";
    cmd("point", { on: true });
    (document.querySelector("section") as HTMLElement).click();
    expect(posted[0]).toMatchObject({ kind: "area", text: "Open Today." });
    cmd("locate", { parts: [{ path: "main > section", kind: "area", text: "OpenToday." }] });
    expect(posted.find((m) => m.type === "located")?.found).toMatchObject([{ i: 0, text: "OpenToday.", path: "body > main > section" }]);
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
