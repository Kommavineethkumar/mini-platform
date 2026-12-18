// @vitest-environment happy-dom
// Pour: the model (the genie outline, nearness, the magnet, the keys, the lists) and the pill and sheet that draw it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  POUR, POUR_SETTING, PourMenu, drinkStyle, gridMove, keepInPocket, landOf, magnetLean, nearness, pillName, pocketLabel, pourEdges, pourLab, pourShape, pourStyle,
  presenceDots, recentAfter, sheetRows, splitTiles, streak, usePourPocket,
  type CollabPeerLike, type PocketItem, type PourHandle, type PourRect, type PourTile,
} from "./index";
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };

const pill: PourRect = { x: 480, y: 10, w: 80, h: 28 };
const body: PourRect = { x: 200, y: 300, w: 160, h: 160 };
const boxOf = (pts: [number, number][]) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const close = (a: number, b: number, d = 0.01) => Math.abs(a - b) <= d;

describe("the pour outline", () => {
  it("lands exactly on the piece's box at the end", () => {
    const s = pourShape(pill, body, 1);
    expect(s.box.x).toBeCloseTo(body.x, 6);
    expect(s.box.y).toBeCloseTo(body.y, 6);
    expect(s.box.w).toBeCloseTo(body.w, 6);
    expect(s.box.h).toBeCloseTo(body.h, 6);
  });

  it("starts as a thin stream at the pill's mouth, narrower than the pill", () => {
    const s = pourShape(pill, body, 0);
    expect(s.box.y).toBeCloseTo(pill.y + pill.h, 3);
    expect(s.box.h).toBeLessThan(4);
    expect(s.box.w).toBeLessThanOrEqual(pill.w * POUR.neck + 0.01);
    expect(close(s.box.x + s.box.w / 2, pill.x + pill.w / 2)).toBe(true);
  });

  it("is a genie mid-flight: the far edge leads, and the near end stays narrower than the far end", () => {
    const { lead, lag } = pourEdges(0.4);
    expect(lead).toBeGreaterThan(lag);
    const s = pourShape(pill, body, 0.4);
    const n = s.points.length / 2;
    const nearWidth = (s.points[s.points.length - 1]?.[0] ?? 0) - (s.points[0]?.[0] ?? 0);
    const farWidth = (s.points[n]?.[0] ?? 0) - (s.points[n - 1]?.[0] ?? 0);
    expect(nearWidth).toBeLessThan(farWidth);
    // The far (bottom) edge is further along its way than the near (top) edge.
    const b = boxOf(s.points);
    expect((b.y1 - (pill.y + pill.h)) / (body.y + body.h - (pill.y + pill.h))).toBeGreaterThan((b.y0 - (pill.y + pill.h)) / (body.y - (pill.y + pill.h)));
  });

  it("flows upward into a piece above the pill, and still lands on its box", () => {
    const above: PourRect = { x: 100, y: -300, w: 120, h: 90 };
    const start = pourShape(pill, above, 0);
    expect(start.box.y + start.box.h).toBeCloseTo(pill.y, 3);
    const end = pourShape(pill, above, 1);
    expect(end.box.y).toBeCloseTo(above.y, 6);
    expect(end.box.h).toBeCloseTo(above.h, 6);
  });

  it("is drawn with transform and clip-path only, relative to the layer", () => {
    const s = pourStyle(pill, body, 1, { x: 20, y: 30 });
    expect(s.transform).toBe("translate(180px, 270px) scale(1, 1)");
    expect(s.clipPath.startsWith("polygon(")).toBe(true);
    expect(s.clipPath).toContain("0% 0%");
    expect(s.clipPath).toContain("100% 100%");
    const mid = pourStyle(pill, body, 0.3);
    expect(mid.transform).toMatch(/^translate\([-\d.]+px, [-\d.]+px\) scale\([\d.]+, [\d.]+\)$/);
  });

  it("drinks in as the pour played backwards, with a streak only while it moves", () => {
    expect(drinkStyle(pill, body, 0)).toEqual(pourStyle(pill, body, 1));
    expect(drinkStyle(pill, body, 1)).toEqual(pourStyle(pill, body, 0));
    expect(streak(0).every(([, o]) => o === 0)).toBe(true);
    expect(streak(1).every(([, o]) => o === 0)).toBe(true);
    const mid = streak(0.5);
    expect(mid).toHaveLength(2);
    expect(mid[0]?.[1]).toBeGreaterThan(mid[1]?.[1] ?? 1);
    expect(mid[0]?.[0]).toBeLessThan(0.5);
  });
});

describe("the pill waking", () => {
  it("rises as the pointer nears the top edge", () => {
    expect(nearness(100, 0)).toBe(0);
    expect(nearness(0, 0)).toBe(1);
    expect(nearness(POUR.nearZone / 2, 0)).toBe(0.5);
    expect(nearness(-5, 0)).toBe(0);
  });

  it("leans a few pixels toward the pointer, and not at all on top of it or out of reach", () => {
    const r: PourRect = { x: 0, y: 0, w: 80, h: 28 };
    expect(magnetLean({ x: 40, y: 14 }, r)).toEqual({ x: 0, y: 0 });
    expect(magnetLean({ x: 40 + POUR.magnetReach + 1, y: 14 }, r)).toEqual({ x: 0, y: 0 });
    const l = magnetLean({ x: 40 + POUR.magnetReach / 2, y: 14 }, r);
    expect(l.x).toBeGreaterThan(0);
    expect(l.x).toBeLessThanOrEqual(POUR.magnetMax);
    expect(magnetLean({ x: 40 - 60, y: 14 }, r).x).toBeLessThan(0);
  });

  it("names the room in the pill's words", () => {
    expect(pillName("Add", 0)).toBe("Add");
    expect(pillName("Add", 1)).toBe("Add. 1 person here");
    expect(pillName("Add", 3)).toBe("Add. 3 people here");
    expect(presenceDots([1, 2, 3, 4, 5])).toEqual({ dots: [1, 2, 3], more: 2 });
  });
});

describe("the sheet's model", () => {
  it("keeps about six tiles and puts the rest behind More, but never one alone", () => {
    expect(splitTiles([1, 2, 3, 4, 5, 6, 7])).toEqual({ shown: [1, 2, 3, 4, 5, 6, 7], more: [] });
    expect(splitTiles([1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual({ shown: [1, 2, 3, 4, 5, 6], more: [7, 8, 9] });
  });

  it("moves through a grid with the arrow keys, keeping the column as near as the row allows", () => {
    const rows = sheetRows(6, [1, 2, 0, 1]);
    expect(rows).toEqual([3, 3, 1, 2, 1]);
    expect(gridMove(rows, { row: 0, col: 2 }, "ArrowRight")).toEqual({ row: 1, col: 0 });
    expect(gridMove(rows, { row: 0, col: 0 }, "ArrowLeft")).toEqual({ row: 4, col: 0 });
    expect(gridMove(rows, { row: 1, col: 2 }, "ArrowDown")).toEqual({ row: 2, col: 0 });
    expect(gridMove(rows, { row: 0, col: 1 }, "ArrowUp")).toEqual({ row: 4, col: 0 });
    expect(gridMove(rows, { row: 3, col: 1 }, "ArrowUp")).toEqual({ row: 2, col: 0 });
    expect(gridMove(rows, { row: 2, col: 0 }, "Home")).toEqual({ row: 0, col: 0 });
    expect(gridMove(rows, { row: 0, col: 0 }, "End")).toEqual({ row: 4, col: 0 });
    expect(gridMove(rows, { row: 0, col: 0 }, "a")).toBeNull();
    expect(gridMove([], { row: 0, col: 0 }, "ArrowDown")).toBeNull();
  });

  it("keeps recent choices newest first, and the pocket newest first, one per piece, with the oldest falling out", () => {
    expect(recentAfter(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(recentAfter(["a", "b", "c"], "d")).toEqual(["d", "a", "b"]);
    const it = (id: string): PocketItem<number> => ({ id, label: id, data: 1 });
    let pocket: PocketItem<number>[] = [];
    for (const id of ["1", "2", "3", "4", "5", "6", "7"]) pocket = keepInPocket(pocket, it(id));
    expect(pocket.map((p) => p.id)).toEqual(["7", "6", "5", "4", "3", "2"]);
    expect(keepInPocket(pocket, it("4")).map((p) => p.id)).toEqual(["4", "7", "6", "5", "3", "2"]);
    expect(pocketLabel("  a  long\nlabel that goes on and on and on and on ", 12)).toBe("a long labe…");
  });

  it("is on only when the app's setting is exactly true", () => {
    expect(POUR_SETTING).toBe("labsPour");
    expect(pourLab({ labsPour: true })).toBe(true);
    expect(pourLab({ labsPour: "true" })).toBe(false);
    expect(pourLab({})).toBe(false);
    expect(pourLab(null)).toBe(false);
  });
});

describe("where a piece landed", () => {
  it("reads a box, an element, or a function asked a frame later; nothing for no size", async () => {
    expect(await landOf({ x: 1, y: 2, w: 3, h: 4 })).toEqual({ rect: { x: 1, y: 2, w: 3, h: 4 }, el: null });
    expect(await landOf(Promise.resolve({ left: 1, top: 2, width: 3, height: 4 }))).toEqual({ rect: { x: 1, y: 2, w: 3, h: 4 }, el: null });
    expect(await landOf(() => ({ x: 5, y: 6, w: 7, h: 8 }))).toEqual({ rect: { x: 5, y: 6, w: 7, h: 8 }, el: null });
    expect(await landOf({ x: 1, y: 2, w: 0, h: 4 })).toBeNull();
    expect(await landOf(undefined)).toBeNull();
  });
});

// ---------------------------------------------------------------- the component

let host: HTMLDivElement;
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); });
afterEach(() => {
  render(null, host);
  host.remove();
  document.documentElement.removeAttribute("data-motion");
  vi.restoreAllMocks();
});

const tile = (id: string, run: PourTile["run"] = () => undefined): PourTile => ({ id, label: `Tile ${id}`, icon: "plus", run });
const tiles = (n: number, run?: PourTile["run"]) => Array.from({ length: n }, (_, i) => tile(String(i + 1), run));
const frames = async (n = 4) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const q = <T extends Element>(sel: string): T => { const el = host.querySelector<T>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
const items = () => [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const key = (target: EventTarget, k: string, extra: KeyboardEventInit = {}) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra })); });

describe("PourMenu", () => {
  it("draws nothing with nothing to add and nothing in the pocket", () => {
    act(() => render(<PourMenu tiles={[]} label="Add to this board" />, host));
    expect(host.querySelector(".pour-pill")).toBeNull();
  });

  it("is one pill that names itself, its shortcut and the people here", () => {
    const peers: CollabPeerLike[] = [{ id: "a", name: "Asha", role: "member", hue: 1 }, { id: "b", name: "Ben", role: "member", hue: 2 }];
    act(() => render(<PourMenu tiles={tiles(2)} label="Add to this board" peers={peers} />, host));
    const b = q<HTMLButtonElement>(".pour-pill");
    expect(b.getAttribute("aria-label")).toBe("Add. 2 people here");
    expect(b.getAttribute("aria-haspopup")).toBe("menu");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-keyshortcuts")).toBe("Alt+A");
    expect(host.querySelectorAll(".pour-dot")).toHaveLength(2);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("opens a menu of tiles within the budget, with the rest behind More", async () => {
    act(() => render(<PourMenu tiles={tiles(9)} label="Add to this board" />, host));
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    const menu = q<HTMLElement>('[role="menu"]');
    expect(menu.getAttribute("aria-label")).toBe("Add to this board");
    expect(q<HTMLButtonElement>(".pour-pill").getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll(".pour-tile")).toHaveLength(6);
    const more = q<HTMLButtonElement>(".pour-more");
    expect(more.textContent).toBe("More (3)");
    act(() => more.click());
    expect(host.querySelectorAll(".pour-tile")).toHaveLength(9);
    expect(document.activeElement).toBe(items()[0]);
  });

  it("moves with the arrow keys and closes on Escape, giving the keyboard back to the pill", async () => {
    act(() => render(<PourMenu tiles={tiles(5)} label="Add" />, host));
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    const all = items();
    expect(document.activeElement).toBe(all[0]);
    key(must(all[0]), "ArrowRight");
    expect(document.activeElement).toBe(all[1]);
    key(must(all[1]), "ArrowDown");
    expect(document.activeElement).toBe(all[4]);
    key(must(all[4]), "Home");
    expect(document.activeElement).toBe(all[0]);
    key(must(all[0]), "Escape");
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(q(".pour-pill"));
  });

  it("opens and closes on Alt+A, but not while typing", () => {
    const field = document.createElement("input");
    document.body.appendChild(field);
    act(() => render(<PourMenu tiles={tiles(2)} label="Add" />, host));
    key(field, "a", { code: "KeyA", altKey: true });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    key(document.body, "a", { code: "KeyA", altKey: true });
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    key(document.body, "a", { code: "KeyA", altKey: true });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    field.remove();
  });

  it("runs the chosen tile once the sheet has gone, and offers it again under Recent", async () => {
    const run = vi.fn(() => undefined);
    act(() => render(<PourMenu tiles={[tile("note", run), tile("box")]} label="Add" />, host));
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    act(() => must(items()[0]).click());
    expect(host.querySelector('[role="menu"]')).toBeNull();
    await frames(2);
    expect(run).toHaveBeenCalledTimes(1);
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    const recent = q<HTMLElement>('fieldset[aria-label="Recent"]');
    expect(recent.textContent).toContain("Tile note");
  });

  it("pours a stream from the pill into where the piece landed, drawn with clip-path", async () => {
    vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 480, top: 10, width: 80, height: 28, x: 480, y: 10, right: 560, bottom: 38, toJSON: () => ({}) } as DOMRect);
    act(() => render(<PourMenu tiles={[tile("note", () => ({ x: 200, y: 300, w: 160, h: 160 }))]} label="Add" />, host));
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    act(() => must(items()[0]).click());
    await frames(3);
    const ghost = q<HTMLElement>('.pour-ghost[data-kind="pour"]');
    expect(ghost.style.width).toBe("160px");
    expect(ghost.style.transform).toMatch(/^translate\(/);
    expect(q(".pour-layer").hasAttribute("data-busy")).toBe(true);
    expect(ghost.textContent).toContain("Tile note");
  });

  it("under reduced motion only marks where the piece lands, with no stream", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 480, top: 10, width: 80, height: 28, x: 480, y: 10, right: 560, bottom: 38, toJSON: () => ({}) } as DOMRect);
    act(() => render(<PourMenu tiles={[tile("note", () => ({ x: 200, y: 300, w: 160, h: 160 }))]} label="Add" />, host));
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    act(() => must(items()[0]).click());
    await frames(3);
    const ghost = q<HTMLElement>(".pour-ghost");
    expect(ghost.hasAttribute("data-reduced")).toBe(true);
    expect(ghost.style.clipPath).toBe("");
    expect(ghost.style.transform).toBe("translate(200px, 300px)");
  });

  it("drinks a piece into the pocket, says so, and pours it back from the sheet", async () => {
    vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 480, top: 10, width: 80, height: 28, x: 480, y: 10, right: 560, bottom: 38, toJSON: () => ({}) } as DOMRect);
    const handle: { current: PourHandle | null } = { current: null };
    const poured = vi.fn((_data: string) => undefined);
    function Harness() {
      const pocket = usePourPocket<string>();
      return <PourMenu tiles={tiles(1)} label="Add" handle={handle} pocket={{ items: pocket.items, pour: (it) => poured(it.data), empty: pocket.empty }} drink={{ keep: pocket.keep }} />;
    }
    act(() => render(<Harness />, host));
    expect(handle.current?.over(500, 20)).toBe(true);
    expect(handle.current?.over(10, 300)).toBe(false);
    act(() => handle.current?.thirsty(true));
    expect(q(".pour-dock").hasAttribute("data-thirsty")).toBe(true);
    expect(q(".pour-pill").textContent).toContain("Drop to keep");
    act(() => { handle.current?.thirsty(false); handle.current?.drink({ item: { id: "s1", label: "Sticky note", data: "the data" }, from: { x: 300, y: 200, w: 100, h: 100 } }); });
    await frames(1);
    expect(q('[role="status"]').textContent).toContain("Kept Sticky note in the pocket");
    expect(host.querySelectorAll(".pour-ghost").length).toBeGreaterThanOrEqual(1);
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    const pocket = q<HTMLElement>('fieldset[aria-label="Pocket"]');
    const back = pocket.querySelector<HTMLButtonElement>('[aria-label="Pour back Sticky note"]');
    expect(back).not.toBeNull();
    act(() => back?.click());
    await frames(2);
    expect(poured).toHaveBeenCalledWith("the data");
    expect(q('[role="status"]').textContent).toBe("Poured back Sticky note.");
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    act(() => [...host.querySelectorAll<HTMLButtonElement>(".pour-chip")].find((b) => b.textContent === "Empty the pocket")?.click());
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    expect(host.querySelector('[aria-label="Pocket"]')).toBeNull();
  });

  it("offers to keep the selection only while there is one", async () => {
    const take = vi.fn(() => ({ item: { id: "x", label: "Hero block", data: 1 }, from: null }));
    let selected: string | null = null;
    act(() => render(<PourMenu tiles={tiles(1)} label="Add" drink={{ keep: () => {}, selection: () => selected, takeSelection: take }} />, host));
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    expect(host.querySelector(".pour-keep")).toBeNull();
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    selected = "Keep the selected block in the pocket";
    act(() => q<HTMLButtonElement>(".pour-pill").click());
    await frames(1);
    const row = q<HTMLButtonElement>(".pour-keep");
    expect(row.textContent).toContain("Keep the selected block in the pocket");
    act(() => row.click());
    expect(take).toHaveBeenCalledTimes(1);
  });

  it("takes an HTML drag dropped on the pill when the app says it can keep it", () => {
    const keep = vi.fn();
    act(() => render(<PourMenu tiles={tiles(1)} label="Add" drink={{
      keep, accepts: () => true, dropped: () => ({ item: { id: "c1", label: "Card", data: 1 }, from: null }),
    }} />, host));
    const b = q<HTMLButtonElement>(".pour-pill");
    // Preact listens under the property's own case where the DOM has no `ondragenter` (happy-dom): fire both spellings.
    const fire = (type: string, Type: string) => act(() => { for (const t of [type, Type]) b.dispatchEvent(new Event(t, { bubbles: true, cancelable: true })); });
    fire("dragenter", "DragEnter");
    expect(q(".pour-dock").hasAttribute("data-thirsty")).toBe(true);
    fire("drop", "Drop");
    expect(keep).toHaveBeenCalledWith({ id: "c1", label: "Card", data: 1 });
    expect(q(".pour-dock").hasAttribute("data-thirsty")).toBe(false);
  });
});
