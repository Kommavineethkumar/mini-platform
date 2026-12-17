// @vitest-environment happy-dom
// Trail: the stops a hand-off carries, read strictly, the book an app keeps, and the line of chips that shows the path.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  arrivedTrail, extendTrail, keepTrail, readTrail, readTrailBook, Trail, TRAIL_BOOK_MAX, TRAIL_MAX, trailFor, trailWords, withTrail,
  type TrailBackCheck, type TrailStop,
} from "./index";

// A stand-in for an app's own rule: a project id from Builder, a session from Creative, nothing from Canvas.
const check: TrailBackCheck = (from, b) => {
  const r = typeof b === "object" && b !== null ? (b as Record<string, unknown>) : null;
  if (from === "builder" && r && typeof r.project === "string" && /^[a-z0-9]{1,20}$/.test(r.project)) return { project: r.project };
  if (from === "creative" && r && typeof r.session === "string") return { session: r.session };
  return undefined;
};
const stop = (from: TrailStop["from"], title: string, at = 1000, back?: Record<string, unknown>) => ({ from, title, at, ...(back ? { back } : {}) });

describe("readTrail", () => {
  it("keeps only the stop's own keys and reads each back by the receiver's rule", () => {
    const t = readTrail([{ from: "builder", title: "  Launch\ntracker ", at: 5.4, back: { project: "p1", extra: 1 }, who: "Asha", votes: 3 }], check);
    expect(t).toEqual([{ from: "builder", title: "Launch tracker", at: 5, back: { project: "p1" } }]);
    expect(Object.keys(t[0] ?? {})).toEqual(["from", "title", "at", "back"]);
  });

  it("drops bad stops and never fails the rest", () => {
    const t = readTrail([
      stop("creative", "Spring launch"), null, "x", { from: "mail", title: "x", at: 1 }, { from: "canvas", title: "  ", at: 1 },
      { from: "canvas", title: "Board", at: Number.NaN }, { from: "builder", title: "App", at: 1, back: { project: "../../etc" } },
      stop("canvas", "Launch board"),
    ], check);
    expect(t.map((s) => s.title)).toEqual(["Spring launch", "Launch board"]);
  });

  it("is empty for anything but a list, cuts long titles and keeps the newest stops", () => {
    expect(readTrail({ 0: stop("canvas", "x") }, check)).toEqual([]);
    expect(readTrail([stop("canvas", "x".repeat(300))], check)[0]?.title).toHaveLength(120);
    const many = Array.from({ length: 10 }, (_, i) => stop("canvas", `Board ${i}`, i));
    expect(readTrail(many, check).map((s) => s.title)).toEqual(["Board 4", "Board 5", "Board 6", "Board 7", "Board 8", "Board 9"]);
    expect(extendTrail(readTrail(many, check), stop("builder", "New")).length).toBe(TRAIL_MAX);
  });
});

describe("arrivedTrail", () => {
  it("adds the sender as the last stop, with its back only when the rule takes it", () => {
    const h = { v: 1, id: "abcdefgh", at: 2000, from: "builder", title: "Launch tracker", back: { project: "p9" }, trail: [stop("creative", "Spring launch", 1000, { session: "s1" })] };
    expect(arrivedTrail(h, check)).toEqual([stop("creative", "Spring launch", 1000, { session: "s1" }), stop("builder", "Launch tracker", 2000, { project: "p9" })]);
    expect(arrivedTrail({ ...h, back: { project: "NOPE!" } }, check)?.[1]).toEqual(stop("builder", "Launch tracker", 2000));
    expect(arrivedTrail({ ...h, trail: "nonsense" }, check)).toHaveLength(1);
    expect(arrivedTrail({ ...h, from: "mail" }, check)).toBeNull();
  });
});

describe("withTrail", () => {
  it("adds the trail as the last key, and nothing when there is none", () => {
    const p = { handoff: { v: 1 as const, id: "abcdefgh", from: "canvas" } };
    expect(withTrail(p, [])).toBe(p);
    expect(withTrail(p, null)).toBe(p);
    const out = withTrail(p, [stop("creative", "Spring launch")]);
    expect(Object.keys(out.handoff)).toEqual(["v", "id", "from", "trail"]);
  });
});

describe("the book", () => {
  it("keeps one entry a key, the newest last, at most its limit, and reads stored entries again", () => {
    let book = keepTrail([], { key: "a", trail: [stop("canvas", "One")] });
    book = keepTrail(book, { key: "b", trail: [stop("canvas", "Two")] });
    book = keepTrail(book, { key: "a", trail: [stop("canvas", "Three")] });
    expect(book.map((e) => e.key)).toEqual(["b", "a"]);
    expect(trailFor(book, "a")[0]?.title).toBe("Three");
    expect(trailFor(book, "zzz")).toEqual([]);
    for (let i = 0; i < 60; i++) book = keepTrail(book, { key: `k${i}`, trail: [stop("canvas", "x")] });
    expect(book).toHaveLength(TRAIL_BOOK_MAX);
    expect(readTrailBook([{ key: "a", trail: [stop("builder", "x", 1, { project: "BAD!" })] }, { key: 3 }, { key: "ok", trail: [stop("canvas", "y")], ids: ["s:1", 4] }], check))
      .toEqual([{ key: "ok", trail: [stop("canvas", "y")], ids: ["s:1"] }]);
    expect(readTrailBook("x", check)).toEqual([]);
  });
});

describe("Trail", () => {
  let host: HTMLDivElement;
  const mount = (ui: preact.ComponentChild) => { host = document.createElement("div"); document.body.append(host); act(() => render(ui, host)); return host; };
  afterEach(() => { render(null, host); host.remove(); document.documentElement.removeAttribute("data-motion"); });

  it("draws each stop as a chip, earlier ones as buttons that open them, the last as where you are", () => {
    const open = vi.fn();
    const el = mount(<Trail stops={[{ app: "Creative", icon: "users", title: "Spring launch", onOpen: open }, { app: "Canvas", title: "Launch board" }]} here={{ app: "Builder", title: "Launch tracker" }} />);
    const nav = el.querySelector("nav.mini-trail");
    expect(nav?.getAttribute("aria-label")).toBe("Where this has been");
    const items = [...el.querySelectorAll("li")];
    expect(items.map((li) => li.textContent)).toEqual(["CreativeSpring launch", "CanvasLaunch board", "BuilderLaunch tracker"]);
    expect(items[2]?.getAttribute("aria-current")).toBe("location");
    const buttons = [...el.querySelectorAll("button")];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.getAttribute("aria-label")).toBe("Open in Creative: Spring launch");
    act(() => buttons[0]?.click());
    expect(open).toHaveBeenCalledTimes(1);
    expect(items[1]?.querySelector("button")).toBeNull();
  });

  it("says a repeated name once, and moves between chips with the arrow keys", () => {
    expect(trailWords([{ app: "Creative", title: "Spring launch" }, { app: "Canvas", title: "spring launch" }])).toEqual([{ app: "Creative", title: "Spring launch" }, { app: "Canvas", title: null }]);
    const el = mount(<Trail stops={[{ app: "Creative", title: "A", onOpen: () => {} }, { app: "Canvas", title: "B", onOpen: () => {} }]} here={{ app: "Builder", title: "B" }} />);
    expect(el.querySelectorAll(".mini-trail-title")).toHaveLength(2);
    const [a, b] = [...el.querySelectorAll<HTMLButtonElement>("button")];
    a?.focus();
    act(() => { a?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(b);
    act(() => { b?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(document.activeElement).toBe(a);
  });

  it("lets the chips arrive a beat apart, and simply appear with reduced motion", () => {
    let el = mount(<Trail stops={[{ app: "Creative", title: "A" }]} here={{ app: "Canvas", title: "B" }} />);
    expect(el.querySelector("nav")?.hasAttribute("data-still")).toBe(false);
    expect([...el.querySelectorAll("li")].map((li) => li.style.getPropertyValue("--trail-i"))).toEqual(["0", "1"]);
    render(null, host); host.remove();
    document.documentElement.setAttribute("data-motion", "reduced");
    el = mount(<Trail stops={[{ app: "Creative", title: "A" }]} here={{ app: "Canvas", title: "B" }} />);
    expect(el.querySelector("nav")?.hasAttribute("data-still")).toBe(true);
  });
});
