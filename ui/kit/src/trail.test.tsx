// @vitest-environment happy-dom
// Trail: the stops a hand-off carries, read strictly, the book an app keeps, and the line of chips that shows the path.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  arrivedTrail, extendTrail, keepTrail, peerShape, readTrail, readTrailBook, sameHere, Trail, TRAIL_BOOK_MAX, TRAIL_MAX, trailFor, trailHereDots, trailHereText,
  trailStopKey, trailWords, useTrailHere, withTrail, type TrailBackCheck, type TrailHere, type TrailHereSource, type TrailStop,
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

  it("the last chip is a button only when it opens a panel about where the work is now, and says whether that is open", () => {
    const press = vi.fn();
    const el = mount(<Trail stops={[{ app: "Canvas", title: "Launch board", onOpen: () => {} }]}
      here={{ app: "Builder", title: "Tally", open: { label: "Where Tally is", expanded: false, onPress: press } }} />);
    const chip = el.querySelector<HTMLButtonElement>("li:last-child button.mini-trail-chip");
    expect(chip?.getAttribute("aria-label")).toBe("Where Tally is");
    expect(chip?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(chip?.getAttribute("aria-expanded")).toBe("false");
    expect(chip?.hasAttribute("data-here")).toBe(true);
    expect(chip?.closest("li")?.getAttribute("aria-current")).toBe("location");
    act(() => chip?.click());
    expect(press).toHaveBeenCalledWith(chip);
    // The arrow keys reach it like the other chips.
    const first = el.querySelector<HTMLButtonElement>("li:first-child button");
    first?.focus();
    act(() => { first?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(document.activeElement).toBe(chip);
    // Without `open` it stays plain words.
    act(() => render(null, el)); el.remove();
    const plain = mount(<Trail stops={[]} here={{ app: "Builder", title: "Tally" }} />);
    expect(plain.querySelector("button")).toBeNull();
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

describe("Who is there now", () => {
  let host: HTMLDivElement;
  const mount = (ui: preact.ComponentChild) => { host = document.createElement("div"); document.body.append(host); act(() => render(ui, host)); return host; };
  afterEach(() => { if (host) { render(null, host); host.remove(); } document.documentElement.removeAttribute("data-motion"); vi.useRealTimers(); });

  it("says it in plain words and draws at most three dots and +N", () => {
    expect(trailHereText(1, "in this session")).toBe("1 person is in this session now");
    expect(trailHereText(2, "on this board")).toBe("2 people are on this board now");
    expect(trailHereText(0, "x")).toBe("");
    expect(trailHereDots({ count: 5, hues: [1, 2, 3, 4] })).toEqual({ hues: [1, 2, 3], more: 2 });
    expect(trailHereDots({ count: 2, hues: [9, 1] })).toEqual({ hues: [1, -1], more: 0 });
    expect(trailHereDots(undefined)).toEqual({ hues: [], more: 0 });
    expect(sameHere({ count: 1, hues: [2] }, { count: 1, hues: [2] })).toBe(true);
    expect(sameHere({ count: 0, hues: [] }, undefined)).toBe(true);
    expect(trailStopKey({ from: "canvas" })).toBeNull();
  });

  it("shows the people on an earlier chip, in their colours, and the chip reads as joining them", () => {
    const el = mount(<Trail stops={[{ app: "Creative", title: "Spring launch", onOpen: () => {}, here: { count: 5, hues: [1, 4, 6] }, where: "in this session" }, { app: "Canvas", title: "Board", onOpen: () => {} }]}
      here={{ app: "Builder", title: "Tracker" }} />);
    const [withPeople, without] = [...el.querySelectorAll<HTMLButtonElement>("button")];
    expect(withPeople?.getAttribute("aria-label")).toBe("Join them in Creative: Spring launch. 5 people are in this session now");
    expect(withPeople?.title).toBe("5 people are in this session now. Open in Creative to join them");
    const dots = [...(withPeople?.querySelectorAll<HTMLElement>(".mini-trail-dot") ?? [])];
    expect(dots.map((d) => d.dataset.peerHue)).toEqual(["1", "4", "6"]);
    expect(dots.map((d) => d.style.getPropertyValue("--dot-i"))).toEqual(["0", "1", "2"]);
    expect(withPeople?.querySelector(".mini-trail-more")?.textContent).toBe("+2");
    expect(withPeople?.querySelector(".mini-trail-people")?.getAttribute("aria-hidden")).toBe("true");
    // No names, ever: only the shape that goes with each colour.
    expect(withPeople?.textContent).toBe(`CreativeSpring launch${peerShape(1)}${peerShape(4)}${peerShape(6)}+2`);
    expect(without?.getAttribute("aria-label")).toBe("Open in Canvas: Board");
    expect(without?.querySelector(".mini-trail-people")).toBeNull();
  });

  it("fades the dots when the last person leaves, and drops them at once with reduced motion", async () => {
    vi.useFakeTimers();
    const ui = (here?: TrailHere) => <Trail stops={[{ app: "Creative", title: "A", onOpen: () => {}, ...(here ? { here } : {}) }]} here={{ app: "Canvas", title: "B" }} />;
    const el = mount(ui({ count: 1, hues: [2] }));
    act(() => render(ui(), host));
    expect(el.querySelector(".mini-trail-people")?.hasAttribute("data-leaving")).toBe(true);
    act(() => { vi.advanceTimersByTime(400); });
    expect(el.querySelector(".mini-trail-people")).toBeNull();
    document.documentElement.setAttribute("data-motion", "reduced");
    act(() => render(ui({ count: 1, hues: [2] }), host));
    act(() => render(ui(), host));
    expect(el.querySelector(".mini-trail-people")).toBeNull();
  });
});

describe("useTrailHere", () => {
  let host: HTMLDivElement;
  afterEach(() => { render(null, host); host.remove(); vi.useRealTimers(); });
  const STOPS: TrailStop[] = [{ from: "creative", title: "S", at: 1, back: { session: "s1" } }, { from: "builder", title: "B", at: 2 }];

  function setup(answer: (s: TrailStop) => TrailHere | null | Promise<TrailHere | null>, stops: TrailStop[] | null = STOPS) {
    vi.useFakeTimers();
    let active: ((a: boolean) => void) | null = null;
    const source = { ask: vi.fn(async (s: TrailStop) => answer(s)), rest: vi.fn() } satisfies TrailHereSource;
    const onActive = (cb: (a: boolean) => void) => { active = cb; cb(false); return () => { active = null; }; };
    const seen: (TrailHere | undefined)[][] = [];
    function Probe({ list }: { list: TrailStop[] | null }) { seen.push(useTrailHere(list, source, { onActive, everyMs: 20_000 })); return null; }
    host = document.createElement("div");
    act(() => render(<Probe list={stops} />, host));
    const flush = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };
    return { source, seen, flush, setActive: (a: boolean) => act(() => active?.(a)), rerender: (list: TrailStop[] | null) => act(() => render(<Probe list={list} />, host)) };
  }

  it("asks only while on screen: at once, every 20 s and on focus; nothing while hidden, and lets the source rest", async () => {
    const t = setup(() => ({ count: 2, hues: [3, 5] }));
    await t.flush();
    expect(t.source.ask).not.toHaveBeenCalled();
    t.setActive(true);
    await t.flush();
    // Only the stop with a way back is asked about.
    expect(t.source.ask).toHaveBeenCalledTimes(1);
    expect(t.seen.at(-1)).toEqual([{ count: 2, hues: [3, 5] }, undefined]);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(t.source.ask).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });
    expect(t.source.ask).toHaveBeenCalledTimes(3);
    t.setActive(false);
    expect(t.source.rest).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); window.dispatchEvent(new Event("focus")); });
    expect(t.source.ask).toHaveBeenCalledTimes(3);
  });

  it("reads no answer, an error or a count of 0 as nobody", async () => {
    let next: TrailHere | null | "throw" = { count: 1, hues: [1] };
    const t = setup(() => { if (next === "throw") throw new Error("gone"); return next; });
    t.setActive(true);
    await t.flush();
    expect(t.seen.at(-1)?.[0]).toEqual({ count: 1, hues: [1] });
    for (const v of [null, "throw", { count: 0, hues: [] }] as const) {
      next = v as typeof next;
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(t.seen.at(-1)?.[0]).toBeUndefined();
      next = { count: 1, hues: [1] };
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    }
  });

  it("asks nothing for a trail that is gone or has no way back, and lets go when it unmounts", async () => {
    const t = setup(() => ({ count: 1, hues: [1] }), [{ from: "creative", title: "S", at: 1 }]);
    t.setActive(true);
    await t.flush();
    expect(t.source.ask).not.toHaveBeenCalled();
    t.rerender(STOPS);
    t.setActive(true);
    await t.flush();
    expect(t.source.ask).toHaveBeenCalledTimes(1);
    t.rerender(null);
    expect(t.source.rest).toHaveBeenCalled();
    expect(t.seen.at(-1)).toEqual([]);
  });
});
