// @vitest-environment happy-dom
// Point at the part (Trail, Labs; core/pointAt.ts, docs/design/trail.md "Point at the part"): a note about a part outlines that
// part in the live preview while the note has the pointer or the focus. Matching (the words partsOf gives), the one command and
// how strictly it is read, the overlay inside the frame, the notes list, and the stage.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { partsOf } from "../src/core/app/changes";
import { draftOf } from "../src/core/blueprints";
import type { HomeNote } from "../src/core/feedback";
import {
  accentOf, findParts, partWords, POINT_AT, POINT_AT_WORDS, pointAtMessage, pointWords, readPointAt,
} from "../src/core/pointAt";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { AroundThisApp, type AroundThisAppProps } from "../src/ui/AroundThisApp";
import { AppStage } from "../src/ui/PreviewPane";

const LONG = "Save this one draft for later and let me come back to it on another day please";
const PAGE = `<h1>Habits</h1><h2>  Today\n  </h2><h4>Not a part</h4>
  <label for="name">Your name</label><input id="name">
  <label>Notes <textarea></textarea></label>
  <input placeholder="Search">
  <input type="hidden" name="secret">
  <input type="submit" value="Send">
  <button>Save</button><button aria-label="Close"></button><button>Delete</button><button>Delete</button>
  <button>${LONG}</button><select name="Colour"><option>Red</option></select><p>Save</p>`;

describe("Point at the part: which parts a note's words name", () => {
  beforeEach(() => { document.body.innerHTML = PAGE; });
  afterEach(() => { document.body.innerHTML = ""; });

  it("names each heading, button and field exactly as partsOf does, cut words included", () => {
    const live = Array.from(document.body.querySelectorAll("h1, h2, h3, button, input, textarea, select")).map(partWords).filter((w) => w !== null);
    expect(live).toEqual(partsOf(`<!doctype html><html><body>${PAGE}</body></html>`).map((p) => p.text));
    expect(live).toContain(`${LONG.slice(0, 59)}…`);
    expect(partWords(document.querySelector("p") as Element)).toBeNull();
    expect(partWords(document.querySelector("h4") as Element)).toBeNull();
  });

  it("outlines every part with the words, and only parts: a paragraph that says Save is not one", () => {
    expect(findParts(document, "Delete", partWords).map((e) => e.tagName)).toEqual(["BUTTON", "BUTTON"]);
    expect(findParts(document, "Save", partWords).map((e) => e.tagName)).toEqual(["BUTTON"]);
    expect(findParts(document, "Your name", partWords).map((e) => e.id)).toEqual(["name"]);
    expect(findParts(document, "Today", partWords).map((e) => e.tagName)).toEqual(["H2"]);
    expect(findParts(document, `${LONG.slice(0, 59)}…`, partWords)).toHaveLength(1);
  });

  it("finds nothing when the app no longer has the part, and never matches loosely", () => {
    expect(findParts(document, "Sign up", partWords)).toEqual([]);
    expect(findParts(document, "save", partWords)).toEqual([]);
    expect(findParts(document, "Sav", partWords)).toEqual([]);
    expect(findParts(document, "", partWords)).toEqual([]);
  });

  it("leaves Mini's own marks out", () => {
    const mark = document.createElement("div");
    mark.setAttribute("data-mini-where", "");
    mark.innerHTML = "<button>Save</button>";
    document.body.append(mark);
    expect(findParts(document, "Save", partWords)).toHaveLength(1);
  });
});

describe("Point at the part: the one command", () => {
  it("carries a note's part as one trimmed line, and clears for a note with none or words no part can have", () => {
    expect(pointWords("  Save \n draft ")).toBe("Save draft");
    expect(pointWords(undefined)).toBeNull();
    expect(pointWords("   ")).toBeNull();
    expect(pointWords("x".repeat(POINT_AT_WORDS + 1))).toBeNull();
    expect(pointAtMessage("Save", { smooth: true, accent: "#4F6BED" })).toEqual({ words: "Save", smooth: true, accent: "#4f6bed" });
    expect(pointAtMessage(undefined, { smooth: true, accent: "#4f6bed" })).toEqual({ words: null, smooth: false });
  });

  it("passes on Mini's accent only as a checked colour", () => {
    expect(accentOf("rgb( 10, 20,30 )")).toBe("rgb(10, 20, 30)");
    expect(accentOf("#abc")).toBe("#abc");
    for (const bad of ["red", "rgb(300, 0, 0)", "#12345", "url(x)", "var(--a)", "#fff;background:red", 3, null]) expect(accentOf(bad)).toBeNull();
    expect(pointAtMessage("Save", { smooth: false, accent: "url(javascript:x)" })).toEqual({ words: "Save", smooth: false });
  });

  it("reads back exactly what it sends", () => {
    for (const m of [pointAtMessage("Save", { smooth: true, accent: "rgb(1,2,3)" }), pointAtMessage(null, { smooth: true })]) {
      expect(readPointAt({ mini_preview_cmd: 1, channel: "c1", type: POINT_AT, ...m })).toEqual(m);
    }
  });

  it("refuses anything else", () => {
    const ok = { mini_preview_cmd: 1, channel: "c1", type: POINT_AT, words: "Save", smooth: false };
    expect(readPointAt(ok)).toEqual({ words: "Save", smooth: false });
    for (const bad of [
      null, "point-at", [ok],
      { ...ok, type: "point" },
      { ...ok, selector: "#go" },
      { ...ok, html: "<b>Save</b>" },
      { ...ok, words: 3 },
      { ...ok, words: "" },
      { ...ok, words: " Save" },
      { ...ok, words: "Save\nme" },
      { ...ok, words: "x".repeat(61) },
      { ...ok, smooth: "yes" },
      { ...ok, smooth: undefined },
      { ...ok, accent: "red" },
      { ...ok, accent: "#fff;x:y" },
    ]) expect(readPointAt(bad)).toBeNull();
  });
});

describe("Point at the part: the overlay inside the preview", () => {
  let rect: ReturnType<typeof vi.spyOn>;
  let scroll: ReturnType<typeof vi.fn>;
  let top = 40;
  beforeEach(() => {
    top = 40;
    rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ left: 10, top, width: 100, height: 20, right: 110, bottom: top + 20, x: 10, y: top, toJSON: () => ({}) }) as DOMRect);
    scroll = vi.fn();
    (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scroll;
  });
  afterEach(() => {
    rect.mockRestore();
    document.body.innerHTML = "";
    for (const el of Array.from(document.querySelectorAll("[data-mini-pointat]"))) el.remove();
  });

  // Boots the frame script from the very text the preview document carries, so what runs in the frame is what is tested.
  function boot(html: string, still = false, more: Record<string, unknown> = {}) {
    document.body.innerHTML = html;
    const parent = { postMessage: vi.fn() };
    const win = {
      document, parent, innerWidth: 800, innerHeight: 600,
      matchMedia: () => ({ matches: still }),
      requestAnimationFrame: (f: () => void) => { f(); return 1; },
      addEventListener: window.addEventListener.bind(window),
      ...more,
    } as unknown as Window;
    const doc = buildAppDoc("<!doctype html><html><body><p>x</p></body></html>", { theme: "light", pointAt: true }, "c1");
    const at = doc.indexOf("(function bootPointAt");
    expect(at).toBeGreaterThan(0);
    new Function("window", doc.slice(at, doc.indexOf("</script>", at)))(win);
    const cmd = (body: object, source: unknown = parent) =>
      window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type: POINT_AT, ...body }, source: source as Window }));
    return { cmd, parent };
  }
  const rings = () => Array.from(document.querySelectorAll<HTMLElement>("[data-mini-pointat] > [data-mini-pointat]"));
  const layer = () => document.documentElement.querySelector<HTMLElement>(":scope > [data-mini-pointat]");

  it("outlines every matching part, takes no clicks, and is gone when cleared, leaving the app as it was", () => {
    const { cmd, parent } = boot("<h1>Habits</h1><button>Delete</button><button>Delete</button><p>Delete</p>");
    const before = document.body.innerHTML;
    cmd(pointAtMessage("Delete", { smooth: false, accent: "#4f6bed" }));
    expect(rings()).toHaveLength(2);
    expect(layer()?.style.pointerEvents).toBe("none");
    expect(layer()?.style.getPropertyValue("--mp")).toBe("#4f6bed");
    expect(layer()?.getAttribute("aria-hidden")).toBe("true");
    expect(document.body.innerHTML).toBe(before);
    cmd(pointAtMessage(null, { smooth: false }));
    expect(layer()).toBeNull();
    expect(document.body.innerHTML).toBe(before);
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it("shows nothing when the app no longer has the part, and replaces one outline with the next", () => {
    const { cmd } = boot("<h1>Habits</h1><button>Save</button>");
    cmd(pointAtMessage("Sign up", { smooth: false }));
    expect(layer()).toBeNull();
    cmd(pointAtMessage("Save", { smooth: false }));
    cmd(pointAtMessage("Habits", { smooth: false }));
    expect(document.documentElement.querySelectorAll(":scope > [data-mini-pointat]")).toHaveLength(1);
    expect(rings()).toHaveLength(1);
  });

  it("puts the note's words nowhere in the page", () => {
    const { cmd } = boot("<button>Save</button>");
    cmd({ words: "<img src=x onerror=alert(1)>", smooth: false });
    cmd({ words: "Save", smooth: false });
    expect(document.documentElement.innerHTML).not.toContain("onerror");
    expect(layer()?.textContent).toBe("");
  });

  it("scrolls a part into view only when it is off screen, smoothly only when motion is allowed", () => {
    const { cmd } = boot("<button>Save</button>");
    cmd(pointAtMessage("Save", { smooth: true }));
    expect(scroll).not.toHaveBeenCalled();
    top = 900;
    cmd(pointAtMessage("Save", { smooth: true }));
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "smooth" }));
    cmd(pointAtMessage("Save", { smooth: false }));
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "auto" }));
  });

  it("with reduced motion on the system, never scrolls smoothly or fades", () => {
    top = 900;
    const { cmd } = boot("<button>Save</button>", true);
    cmd(pointAtMessage("Save", { smooth: true }));
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "auto" }));
    expect(rings()[0]?.style.transition).toBe("");
  });

  it("listens only to the parent, on its own channel, and only to a well-formed command", () => {
    const { cmd } = boot("<button>Save</button>");
    cmd(pointAtMessage("Save", { smooth: false }), window);
    expect(layer()).toBeNull();
    cmd({ words: "Save", smooth: false, selector: "button" });
    expect(layer()).toBeNull();
    window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "other", type: POINT_AT, words: "Save", smooth: false } }));
    expect(layer()).toBeNull();
  });

  // The frame's observers, as stubs the test fires by hand, and frames that run only when flushed.
  function live() {
    const mos: { cb: MutationCallback; on: boolean; target: Node | null }[] = [];
    const ros: { cb: () => void; on: boolean; seen: Element[] }[] = [];
    class MO {
      rec: (typeof mos)[number];
      constructor(cb: MutationCallback) { this.rec = { cb, on: false, target: null }; mos.push(this.rec); }
      observe(t: Node) { this.rec.on = true; this.rec.target = t; }
      disconnect() { this.rec.on = false; }
    }
    class RO {
      rec: (typeof ros)[number];
      constructor(cb: () => void) { this.rec = { cb, on: true, seen: [] }; ros.push(this.rec); }
      observe(el: Element) { this.rec.on = true; this.rec.seen.push(el); }
      disconnect() { this.rec.on = false; this.rec.seen = []; }
    }
    let frames: (() => void)[] = [];
    const flush = () => { const f = frames; frames = []; for (const x of f) x(); return f.length; };
    const mutate = (rec: Partial<MutationRecord>) => {
      for (const m of mos) if (m.on) m.cb([{ type: "childList", target: document.body, addedNodes: [] as unknown as NodeList, removedNodes: [] as unknown as NodeList, ...rec } as MutationRecord], {} as MutationObserver);
    };
    const more = { MutationObserver: MO, ResizeObserver: RO, requestAnimationFrame: (f: () => void) => { frames.push(f); return frames.length; } };
    return { mos, ros, flush, mutate, more, pending: () => frames.length };
  }
  const at = (g: HTMLElement | undefined) => g?.style.transform;

  it("keeps the outline on its part as the app changes, at most once a frame, and re-finds a replaced part", () => {
    const o = live();
    const { cmd } = boot("<h1>Habits</h1><button>Save</button>", false, o.more);
    cmd(pointAtMessage("Save", { smooth: false }));
    expect(at(rings()[0])).toBe("translate(6px,36px)");
    expect(o.mos[0]?.target).toBe(document.body);
    expect(o.ros[0]?.seen.map((e) => e.textContent)).toEqual(["Save"]);
    top = 120;
    o.mutate({ type: "attributes", target: document.body });
    o.mutate({ type: "characterData", target: document.querySelector("h1")?.firstChild as Node });
    o.ros[0]?.cb();
    expect(o.pending()).toBe(1);
    o.flush();
    expect(at(rings()[0])).toBe("translate(6px,116px)");
    // The app re-renders: the button is a new element with the same words.
    document.body.innerHTML = "<h1>Habits</h1><p>New</p><button>Save</button>";
    const fresh = document.querySelector("button");
    o.mutate({ target: document.body });
    o.flush();
    expect(rings()).toHaveLength(1);
    expect(o.ros[0]?.seen).toEqual([fresh]);
  });

  it("fades the outline out when the part goes away, and brings it back when the part returns", () => {
    const o = live();
    const { cmd } = boot("<button>Save</button>", false, o.more);
    cmd(pointAtMessage("Save", { smooth: true }));
    o.flush();
    expect(rings()[0]?.style.opacity).toBe("1");
    document.body.innerHTML = "<p>Loading</p>";
    o.mutate({ target: document.body });
    o.flush();
    expect(rings()).toHaveLength(1);
    expect(rings()[0]?.style.opacity).toBe("0");
    expect(rings()[0]?.style.transition).toContain("opacity");
    document.body.innerHTML = "<button>Save</button><button>Cancel</button>";
    o.mutate({ target: document.body });
    o.flush();
    expect(rings()[0]?.style.opacity).toBe("1");
    // Without motion it simply goes and comes back.
    cmd(pointAtMessage("Save", { smooth: false }));
    document.body.innerHTML = "";
    o.mutate({ target: document.body });
    o.flush();
    expect(rings()[0]?.style.opacity).toBe("0");
    document.body.innerHTML = "<button>Save</button>";
    o.mutate({ target: document.body });
    o.flush();
    expect(rings()[0]?.style.opacity).toBe("");
  });

  it("disconnects every observer when cleared or replaced, and a frame queued before then does nothing", () => {
    const o = live();
    const { cmd } = boot("<button>Save</button><h1>Habits</h1>", false, o.more);
    cmd(pointAtMessage("Save", { smooth: false }));
    cmd(pointAtMessage("Habits", { smooth: false }));
    expect(o.mos.map((m) => m.on)).toEqual([false, true]);
    expect(o.ros.map((r) => r.on)).toEqual([false, true]);
    o.mutate({ target: document.body });
    expect(o.pending()).toBe(1);
    cmd(pointAtMessage(null, { smooth: false }));
    expect(o.mos.some((m) => m.on) || o.ros.some((r) => r.on)).toBe(false);
    o.flush();
    expect(layer()).toBeNull();
    o.mutate({ target: document.body });
    expect(o.pending()).toBe(0);
  });

  it("never reacts to changes inside Mini's own overlays, its own included", () => {
    const o = live();
    const { cmd } = boot("<button>Save</button>", false, o.more);
    cmd(pointAtMessage("Save", { smooth: true }));
    o.flush();
    o.mutate({ type: "attributes", target: rings()[0] as Node });
    o.mutate({ target: layer() as Node, addedNodes: [document.createElement("div")] as unknown as NodeList });
    const where = document.createElement("div");
    where.setAttribute("data-mini-where", "");
    document.body.append(where);
    o.mutate({ target: document.body, addedNodes: [where] as unknown as NodeList });
    o.mutate({ type: "characterData", target: where.appendChild(document.createTextNode("x")) });
    expect(o.pending()).toBe(0);
    // A re-place changes nothing the observers see, so it does not ask for another.
    o.mutate({ target: document.body, addedNodes: [document.createElement("p")] as unknown as NodeList });
    expect(o.flush()).toBe(1);
    expect(o.pending()).toBe(0);
  });

  describe("moving from one note to the next", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const page = "<button>Save</button><h1>Habits</h1>";
    const byWords = () => rect.mockImplementation(function (this: Element) {
      const y = this.textContent === "Habits" ? 300 : 40;
      return { left: 10, top: y, width: this.textContent === "Habits" ? 200 : 100, height: 20, right: 0, bottom: y + 20, x: 10, y, toJSON: () => ({}) } as DOMRect;
    });

    it("glides the outline from the last part to the next when motion is allowed, then follows the page as before", () => {
      byWords();
      const o = live();
      const { cmd } = boot(page, false, o.more);
      cmd(pointAtMessage("Save", { smooth: true }));
      o.flush();
      cmd(pointAtMessage("Habits", { smooth: true }));
      const g = rings()[0];
      expect(rings()).toHaveLength(1);
      expect(g?.style.transition).toContain("transform");
      expect(g?.style.opacity).toBe("1");
      expect(at(g)).toBe("translate(6px,296px)");
      expect(g?.style.width).toBe("208px");
      vi.advanceTimersByTime(200);
      expect(g?.style.transition).not.toContain("transform");
    });

    it("glides from the outline that just went, but not from one long gone", () => {
      byWords();
      const o = live();
      const { cmd } = boot(page, false, o.more);
      cmd(pointAtMessage("Save", { smooth: true }));
      o.flush();
      cmd(pointAtMessage(null, { smooth: false }));
      expect(layer()?.style.opacity).toBe("0");
      vi.advanceTimersByTime(100);
      cmd(pointAtMessage("Habits", { smooth: true }));
      expect(document.documentElement.querySelectorAll(":scope > [data-mini-pointat]")).toHaveLength(1);
      expect(rings()[0]?.style.transition).toContain("transform");
      cmd(pointAtMessage(null, { smooth: false }));
      vi.advanceTimersByTime(400);
      expect(layer()).toBeNull();
      cmd(pointAtMessage("Save", { smooth: true }));
      expect(rings()[0]?.style.transition).not.toContain("transform");
    });

    it("simply moves, with no transition, when motion is not allowed", () => {
      byWords();
      const o = live();
      const { cmd } = boot(page, false, o.more);
      cmd(pointAtMessage("Save", { smooth: false }));
      cmd(pointAtMessage("Habits", { smooth: false }));
      expect(rings()[0]?.style.transition).toBe("");
      expect(at(rings()[0])).toBe("translate(6px,296px)");
      const still = live();
      const r = boot(page, true, still.more);
      r.cmd(pointAtMessage("Save", { smooth: true }));
      r.cmd(pointAtMessage("Habits", { smooth: true }));
      expect(rings()[0]?.style.transition).toBe("");
    });

    it("with several parts, glides the first and the others appear", () => {
      byWords();
      const o = live();
      const { cmd } = boot("<h1>Habits</h1><button>Save</button><button>Save</button>", false, o.more);
      cmd(pointAtMessage("Habits", { smooth: true }));
      o.flush();
      cmd(pointAtMessage("Save", { smooth: true }));
      const [first, second] = rings();
      expect(first?.style.transition).toContain("transform");
      expect(second?.style.transition).not.toContain("transform");
      expect(second?.style.opacity).toBe("0");
      o.flush();
      expect(second?.style.opacity).toBe("1");
    });
  });

  it("is in the preview only when asked, and never in the smoke run", () => {
    const html = "<!doctype html><html><body><p>Hi</p></body></html>";
    expect(buildAppDoc(html, { theme: "light" }, "c1")).not.toContain("bootPointAt");
    expect(buildAppDoc(html, { theme: "light", pointAt: true }, "c1")).toContain("bootPointAt");
    expect(buildAppDoc(html, { theme: "light", pointAt: true, smoke: "function(){}" }, "c1")).not.toContain("bootPointAt");
  });
});

describe("Point at the part: the notes list", () => {
  const NOTES: HomeNote[] = [
    { key: "creative:c1", from: "creative", text: "Make it bigger", part: "Save", at: 30, place: { title: "Review: Tally" } },
    { key: "canvas:n2", from: "canvas", text: "Too many headings", at: 10, place: { title: "Tally" } },
  ];
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const props = (o: Partial<AroundThisAppProps> = {}): AroundThisAppProps => ({
    notes: NOTES, onChange: vi.fn(), onDone: vi.fn(), onLater: vi.fn(),
    inStep: { behind: false, to: [], said: null, busy: false, onUpdate: vi.fn() }, ...o,
  });
  const draw = async (p: AroundThisAppProps) => { await act(async () => { render(h(AroundThisApp, p), root); }); };
  const open = async () => { await act(async () => { root.querySelector<HTMLButtonElement>(".bd-around-act")?.click(); }); };
  const row = (key: string) => root.querySelector<HTMLElement>(`[data-note="${key}"]`) as HTMLElement;

  it("points at a note's part while it has the pointer, and stops when it leaves", async () => {
    const onPoint = vi.fn();
    await draw(props({ onPoint }));
    await open();
    await act(async () => { row("creative:c1").dispatchEvent(new PointerEvent("pointerenter")); });
    expect(onPoint).toHaveBeenLastCalledWith(NOTES[0]);
    await act(async () => { row("creative:c1").dispatchEvent(new PointerEvent("pointerleave")); });
    expect(onPoint).toHaveBeenLastCalledWith(null);
    expect(onPoint).toHaveBeenCalledTimes(2);
  });

  it("points while a note's button has the keyboard focus, and keeps pointing as the focus moves within it", async () => {
    const onPoint = vi.fn();
    await draw(props({ onPoint }));
    await open();
    const [change, done] = Array.from(row("creative:c1").querySelectorAll("button"));
    await act(async () => { change?.focus(); });
    expect(onPoint).toHaveBeenLastCalledWith(NOTES[0]);
    await act(async () => { done?.focus(); });
    expect(onPoint).toHaveBeenCalledTimes(1);
    await act(async () => { done?.blur(); });
    expect(onPoint).toHaveBeenLastCalledWith(null);
  });

  it("does nothing for a note with no part", async () => {
    const onPoint = vi.fn();
    await draw(props({ onPoint }));
    await open();
    await act(async () => { row("canvas:n2").dispatchEvent(new PointerEvent("pointerenter")); });
    await act(async () => { row("canvas:n2").querySelector("button")?.focus(); });
    expect(onPoint).not.toHaveBeenCalled();
  });

  it("stops pointing when the note leaves the list or the list closes", async () => {
    const onPoint = vi.fn();
    await draw(props({ onPoint }));
    await open();
    await act(async () => { row("creative:c1").dispatchEvent(new PointerEvent("pointerenter")); });
    await draw(props({ onPoint, notes: [NOTES[1] as HomeNote] }));
    expect(onPoint).toHaveBeenLastCalledWith(null);
    await draw(props({ onPoint }));
    await act(async () => { row("creative:c1").dispatchEvent(new PointerEvent("pointerenter")); });
    // Change this closes the list.
    await act(async () => { row("creative:c1").querySelector<HTMLButtonElement>(".bd-feedback-change")?.click(); });
    expect(onPoint).toHaveBeenLastCalledWith(null);
  });
});

describe("Point at the part: the stage", () => {
  let root: HTMLElement;
  beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });
  const PAGE = "<!doctype html><html><body><button>Save</button></body></html>";
  const app: AppDraft = {
    html: PAGE, header: { name: "Tally" } as AppDraft["header"],
    turns: [{ id: "a", at: 1, ask: "tally", sha: "sa", status: "done", fixes: 0, added: [] }], head: 0, snapshots: { sa: PAGE },
  };
  const frame = () => root.querySelector("iframe.bd-stage-frame") as HTMLIFrameElement;
  const show = (pointAt?: { words: string | null }) => act(() => {
    render(h(AppStage, {
      draft: { ...draftOf("focus"), app } as Draft, theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: vi.fn(),
      ...(pointAt ? { pointAt } : {}),
    }), root);
  });
  const sentOf = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map(([m]) => m as Record<string, unknown>).filter((m) => m.type === POINT_AT);

  it("with the lab off, puts nothing in the frame and sends nothing", async () => {
    show();
    expect(frame().getAttribute("srcdoc") ?? frame().srcdoc).not.toContain("bootPointAt");
    const sent = vi.spyOn(frame().contentWindow as Window, "postMessage");
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    expect(sentOf(sent)).toEqual([]);
  });

  it("sends the note's part, sends it again after a reload, and clears when the note leaves", async () => {
    show({ words: null });
    expect(frame().getAttribute("srcdoc") ?? frame().srcdoc).toContain("bootPointAt");
    const sent = vi.spyOn(frame().contentWindow as Window, "postMessage");
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    // Nothing is pointed at: nothing to send, not even on load.
    expect(sentOf(sent)).toEqual([]);
    show({ words: "Save" });
    expect(sentOf(sent)).toEqual([expect.objectContaining({ mini_preview_cmd: 1, type: POINT_AT, words: "Save" })]);
    expect(Object.keys(sentOf(sent)[0] ?? {}).sort()).toEqual(expect.arrayContaining(["channel", "mini_preview_cmd", "smooth", "type", "words"]));
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    expect(sentOf(sent)).toHaveLength(2);
    // A build turn starts (App passes null while one runs), or the note leaves: the outline goes.
    show({ words: null });
    expect(sentOf(sent).at(-1)).toEqual(expect.objectContaining({ words: null }));
    for (const m of sentOf(sent)) expect(readPointAt(m)).not.toBeNull();
  });
});
