// @vitest-environment happy-dom
// One look for Trail (trailWhere.tsx): the one panel and row behind Canvas's "Where this frame went", Creative's "Where this session
// is" and Builder's "Where this app is". Its anatomy and names, the keyboard (focus in, Tab kept, Up/Down/Home/End between rows,
// focus kept when a control goes), the waiting action, the long name's tooltip, motion and the CSS it ships.
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyFrameHidden, setOverlayHold, setOverlayReady, TRAIL_WHERE_WIDTH, TrailWhere, trailActClass, trailWhereAt, type TrailWhereRow } from "./index";

let root: HTMLDivElement;
let tick = 0;
beforeEach(() => {
  // The window's popup manager is shared: a press that closed a panel swallows a click for a moment, so each test gets its own time.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000 + ++tick * 5000);
  root = document.body.appendChild(document.createElement("div"));
  document.documentElement.setAttribute("data-motion", "full");
});
afterEach(() => {
  vi.useRealTimers();
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  document.documentElement.removeAttribute("data-motion");
  applyFrameHidden(false);
  setOverlayHold(null);
  setOverlayReady(null);
});

const LONG = "The spring launch board for the whole design team, with every frame from the last three months";
const rows = (o: { onOpen?: () => void; onUpdate?: () => void; waiting?: boolean } = {}): TrailWhereRow[] => [
  { key: "board", place: "board", app: "canvas", name: LONG, state: "Sent an older version", said: null,
    action: { text: "Update", label: "Update the board", waiting: !!o.waiting, onPress: o.onUpdate ?? (() => {}) } },
  { key: "session", place: "session", app: "creative", name: "Spring launch review", state: "Review started in Creative", live: 3,
    action: { text: "Open", label: "Open Spring launch review in Creative", hint: "Opens the review where it is", onPress: o.onOpen ?? (() => {}) } },
  { key: "sketch", place: "sketch", app: "canvas", name: "Tally sketch", state: "Sketched here", action: null },
  { key: "talk", place: "talk", app: "creative", name: "Talk about the differences", state: "3 of 5 cards done",
    action: { text: "Open", label: "Open the talk about the differences in Creative", onPress: () => {} } },
];
const flush = async () => { await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
async function draw(list: TrailWhereRow[] = rows(), onClose = vi.fn()) {
  await act(async () => { render(h(TrailWhere, { title: "Where Tally is", rows: list, x: 10, y: 20, onClose, class: "app-where" }), root); });
  await flush();
  return onClose;
}
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const box = () => document.querySelector<HTMLElement>(".mini-trail-where");
const rowEls = () => [...document.querySelectorAll<HTMLElement>(".mini-trail-where-row")];
const acts = () => [...document.querySelectorAll<HTMLButtonElement>(".mini-trail-where-act")];
const key = (k: string, o: KeyboardEventInit = {}) =>
  act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });

describe("TrailWhere: one row anatomy", () => {
  it("is a dialog named for what opened it, with that name as its quiet heading and the list's name", async () => {
    await draw();
    expect(panel()?.getAttribute("aria-label")).toBe("Where Tally is");
    expect(box()?.classList.contains("app-where")).toBe(true);
    const head = document.querySelector(".mini-trail-where-head");
    expect(head?.textContent).toBe("Where Tally is");
    expect(head?.getAttribute("aria-hidden")).toBe("true");
    expect(document.querySelector(".mini-trail-where-list")?.getAttribute("aria-label")).toBe("Where Tally is");
  });

  it("draws each row as its mark, name, state, live line, result and at most one action, in order", async () => {
    await draw();
    expect(rowEls().map((r) => r.dataset.place)).toEqual(["board", "session", "sketch", "talk"]);
    for (const r of rowEls()) {
      // The app mark is a picture: the words say where.
      expect(r.querySelector(".mini-trail-where-mark")?.getAttribute("aria-hidden")).toBe("true");
      expect(r.querySelectorAll("button").length).toBeLessThanOrEqual(1);
    }
    expect(rowEls().map((r) => r.querySelector(".mini-trail-where-state")?.textContent)).toEqual([
      "Sent an older version", "Review started in Creative", "Sketched here", "3 of 5 cards done",
    ]);
    expect(rowEls()[1]?.querySelector(".mini-trail-where-live")?.textContent).toBe("Live in Creative · 3 here");
    expect(rowEls()[0]?.querySelector(".mini-trail-where-live")).toBeNull();
    // A row whose press answers has its own polite live region, empty until something is said; others have none.
    expect(rowEls()[0]?.querySelector(".mini-trail-where-said")?.getAttribute("role")).toBe("status");
    expect(rowEls()[0]?.querySelector(".mini-trail-where-said")?.textContent).toBe("");
    expect(rowEls()[1]?.querySelector(".mini-trail-where-said")).toBeNull();
    // A row with nothing to do has no button at all.
    expect(rowEls()[2]?.querySelector("button")).toBeNull();
    // No second primary action anywhere.
    expect(panel()?.querySelectorAll(".btn.primary")).toHaveLength(0);
  });

  it("cuts a long name to one line, with the whole name in its tooltip", async () => {
    await draw();
    const name = rowEls()[0]?.querySelector(".mini-trail-where-name");
    expect(name?.classList.contains("ell")).toBe(true);
    expect(name?.getAttribute("title")).toBe(LONG);
    expect(name?.textContent).toBe(LONG);
  });

  it("shows few words on an action, its whole name read out and in its tooltip (or the hint where it says more)", async () => {
    await draw();
    expect(acts().map((b) => [b.textContent, b.getAttribute("aria-label"), b.getAttribute("title"), b.getAttribute("type")])).toEqual([
      ["Update", "Update the board", "Update the board", "button"],
      ["Open", "Open Spring launch review in Creative", "Opens the review where it is", "button"],
      ["Open", "Open the talk about the differences in Creative", "Open the talk about the differences in Creative", "button"],
    ]);
    for (const b of acts()) expect(b.className).toContain("mini-linkbtn-accent");
  });

  it("says what a row's press did in that row, and whether it worked", async () => {
    const list = rows();
    await draw(list);
    const first = list[0];
    if (!first) throw new Error("expected a row");
    await draw([{ ...first, said: { text: "Canvas board not confirmed", ok: false } }, ...list.slice(1)]);
    const said = rowEls()[0]?.querySelector(".mini-trail-where-said");
    expect(said?.textContent).toBe("Canvas board not confirmed");
    expect(said?.getAttribute("data-ok")).toBe("false");
  });
});

describe("TrailWhere: the keyboard", () => {
  it("moves the focus in to the first row's action", async () => {
    await draw();
    expect(document.activeElement).toBe(acts()[0]);
  });

  it("goes past a quiet link in a state line to the row's action", async () => {
    const list = rows();
    const first = list[0];
    if (!first) throw new Error("expected a row");
    await draw([{ ...first, state: h("button", { type: "button", class: "quiet" }, "3 notes") }, ...list.slice(1)]);
    expect(document.activeElement).toBe(acts()[0]);
  });

  it("takes the focus itself when no row has an action", async () => {
    await draw([{ key: "sketch", place: "sketch", app: "canvas", name: "Tally sketch", state: "Sketched here" }]);
    expect(document.activeElement).toBe(box());
  });

  it("moves between rows with Up and Down (wrapping, skipping a row with nothing to press), and to the ends with Home and End", async () => {
    await draw();
    const [update, open, talk] = acts();
    key("ArrowDown");
    expect(document.activeElement).toBe(open);
    key("ArrowDown");
    expect(document.activeElement).toBe(talk);
    key("ArrowDown");
    expect(document.activeElement).toBe(update);
    key("ArrowUp");
    expect(document.activeElement).toBe(talk);
    key("Home");
    expect(document.activeElement).toBe(update);
    key("End");
    expect(document.activeElement).toBe(talk);
  });

  it("keeps Tab inside the panel, so every row can be reached", async () => {
    await draw();
    const last = acts().at(-1);
    last?.focus();
    key("Tab");
    expect(panel()?.contains(document.activeElement)).toBe(true);
  });

  it("closes on Escape", async () => {
    const onClose = await draw();
    key("Escape");
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the focus in the panel when the control that had it goes away", async () => {
    const list = rows();
    await draw(list);
    acts()[2]?.focus();
    await draw(list.filter((r) => r.key !== "talk"));
    expect(panel()?.contains(document.activeElement)).toBe(true);
  });

  it("closes itself when no row is left", async () => {
    const onClose = await draw();
    await draw([], onClose);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("TrailWhere: a waiting action", () => {
  it("only looks waiting, keeps the focus, and does nothing when pressed", async () => {
    const onUpdate = vi.fn();
    await draw(rows({ waiting: true, onUpdate }));
    const update = acts()[0];
    expect(update?.getAttribute("aria-disabled")).toBe("true");
    expect(update?.hasAttribute("disabled")).toBe(false);
    await act(async () => { update?.click(); });
    expect(onUpdate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(update);
  });

  it("is the same class as the strip's own action", () => {
    expect(trailActClass("x").split(" ")).toEqual(expect.arrayContaining(["mini-linkbtn", "mini-linkbtn-accent", "mini-linkbtn-inline", "mini-trail-act", "x"]));
  });
});

describe("TrailWhere: motion", () => {
  it("rows arrive a beat apart", async () => {
    await draw();
    expect(box()?.hasAttribute("data-still")).toBe(false);
    expect(rowEls().map((r) => r.style.getPropertyValue("--trail-where-i"))).toEqual(["0", "1", "2", "3"]);
  });

  it("with reduced motion, or in a hidden frame, nothing moves", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    await draw();
    expect(box()?.hasAttribute("data-still")).toBe(true);
    act(() => { render(null, root); });
    document.documentElement.setAttribute("data-motion", "full");
    applyFrameHidden(true);
    await draw();
    expect(box()?.hasAttribute("data-still")).toBe(true);
  });
});

describe("trailWhereAt", () => {
  it("opens under the thing, at the kit's width, narrower on a narrow window", () => {
    const el = document.createElement("button");
    el.getBoundingClientRect = () => ({ left: 10.4, bottom: 30.6, top: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
    const wide = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { value: 1200, configurable: true });
    expect(trailWhereAt(el)).toEqual({ x: 10, y: 35, width: TRAIL_WHERE_WIDTH });
    Object.defineProperty(window, "innerWidth", { value: 250, configurable: true });
    expect(trailWhereAt(el).width).toBe(234);
    Object.defineProperty(window, "innerWidth", { value: wide, configurable: true });
  });
});

describe("trailWhere.css", () => {
  const css = readFileSync("src/trailWhere.css", "utf8");
  it("uses kit tokens only: no raw colours, sizes or times", () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(body).not.toMatch(/\d+(\.\d+)?m?s\b/);
    expect(body).not.toMatch(/(font-size|padding|margin|gap):[^;]*\d+px/);
  });
  it("holds still with reduced motion, motion off and in a hidden frame", () => {
    for (const s of [':root[data-motion="reduced"]', ":root[data-motion-off]", ":root[data-frame-hidden]", '@media (prefers-reduced-motion: reduce)']) expect(css).toContain(s);
  });
  it("gives forced colours the system's colours, and a waiting action GrayText", () => {
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*CanvasText[\s\S]*GrayText/);
  });
});
