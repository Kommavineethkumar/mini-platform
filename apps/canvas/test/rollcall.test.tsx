// @vitest-environment happy-dom
// Roll call (Labs): who is here, doing what, where; and the list that opens from the faces.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { QUIET_MS, doingOf, lineOf, pointOf, rollLab, rollOf } from "../src/rollcall";
import { RollCall } from "../src/RollList";

const NOW = 1_000_000;

describe("the Roll call switch", () => {
  it("is on only for an explicit true", () => {
    expect(rollLab({ labsRollCall: true })).toBe(true);
    for (const s of [undefined, null, {}, { labsRollCall: 1 }]) expect(rollLab(s)).toBe(false);
  });
});

describe("where a person is", () => {
  it("is their pointer, else the middle of their shared view, else unknown", () => {
    expect(pointOf({ cursor: { x: 5, y: 6 }, live: { view: { cx: 1, cy: 2, zoom: 1 } } })).toEqual({ x: 5, y: 6 });
    expect(pointOf({ live: { view: { cx: 1, cy: 2, zoom: 1 } } })).toEqual({ x: 1, y: 2 });
    expect(pointOf({ cursor: { x: Number.NaN, y: 1 } })).toBeNull();
    expect(pointOf({})).toBeNull();
  });
});

describe("what a person is doing", () => {
  it("names the most telling sign first", () => {
    expect(doingOf({ live: { spot: { s: 3 }, laser: { pts: [] } } }, NOW)).toEqual({ text: "Has the spotlight", leading: true });
    expect(doingOf({ live: { present: { slide: "a", index: 0 } } }, NOW)).toEqual({ text: "Presenting slides", leading: true });
    expect(doingOf({ live: { say: { text: "hi", done: false } } }, NOW).text).toBe("Typing a note");
    expect(doingOf({ live: { say: { text: "hi", done: true } } }, NOW).text).toBe("Looking around");
    expect(doingOf({ live: { drag: { ids: ["a"] } } }, NOW).text).toBe("Moving shapes");
    expect(doingOf({ editing: "a" }, NOW).text).toBe("Editing text");
    expect(doingOf({ selection: ["a"] }, NOW).text).toBe("Has a shape selected");
    expect(doingOf({ selection: ["a", "b"] }, NOW).text).toBe("Has 2 shapes selected");
  });
  it("calls someone quiet only when nothing else is going on", () => {
    expect(doingOf({ at: NOW - QUIET_MS - 60_000 }, NOW).text).toBe("Quiet for 3 minutes");
    expect(doingOf({ at: NOW - 2 * 3_600_000 }, NOW).text).toBe("Quiet for over an hour");
    expect(doingOf({ at: NOW - 1000 }, NOW).text).toBe("Looking around");
    expect(doingOf({ at: NOW - 2 * 3_600_000, selection: ["a"] }, NOW).text).toBe("Has a shape selected");
  });
});

describe("the roll", () => {
  const place = (p: { x: number; y: number }) => (p.x < 100 ? "Q3 plan" : null);
  it("puts presenters first, then names in order, each with a place", () => {
    const rows = rollOf([
      { session: "c", name: "Cy", hue: 3, cursor: { x: 500, y: 0 } },
      { session: "b", name: "Ben", hue: 2 },
      { session: "a", name: "Asha", hue: 1, cursor: { x: 10, y: 0 }, live: { spot: { s: 1 } } },
    ], place, NOW);
    expect(rows.map((r) => r.name)).toEqual(["Asha", "Ben", "Cy"]);
    expect(rows.map(lineOf)).toEqual([
      "Has the spotlight in Q3 plan",
      "Looking around, not on the board yet",
      "Looking around on the board",
    ]);
    expect(rows[1]?.at).toBeNull();
  });
  it("gives a nameless person a plain name and a key", () => {
    const [row] = rollOf([{ id: "x", name: "  " }], place, NOW);
    expect(row?.name).toBe("Someone");
    expect(row?.key).toBe("x");
  });
});

describe("the Roll call list", () => {
  let host: HTMLDivElement;
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
  afterEach(() => { act(() => { render(null, host); }); host.remove(); });
  const rows = rollOf([
    { session: "a", name: "Asha Rao", hue: 1, cursor: { x: 10, y: 0 } },
    { session: "b", name: "Ben", hue: 2 },
  ], () => null, NOW);

  it("opens from the faces, offers Go and Follow where someone can be reached, and closes", () => {
    const go = vi.fn(), follow = vi.fn();
    act(() => { render(<RollCall rows={rows} go={go} follow={follow} />, host); });
    const open = host.querySelector(".rollcall-open") as HTMLButtonElement;
    expect(open.getAttribute("aria-label")).toBe("2 people here, show who and where");
    expect(open.getAttribute("aria-expanded")).toBe("false");
    act(() => { open.click(); });
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelectorAll(".rollcall-row")).toHaveLength(2);
    expect(host.textContent).toContain("Looking around on the board");
    expect(host.textContent).toContain("not on the board yet");
    const goes = host.querySelectorAll('button[aria-label^="Go to"]');
    expect(goes).toHaveLength(1);
    act(() => { (goes[0] as HTMLButtonElement).click(); });
    expect(go).toHaveBeenCalledWith(expect.objectContaining({ name: "Asha Rao" }));
    expect(host.querySelector(".rollcall-list")).toBeNull();
    act(() => { open.click(); });
    act(() => { host.querySelector<HTMLButtonElement>('button[aria-label="Follow Asha Rao"]')?.click(); });
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it("counts a teammate with two windows once, and two people of one name twice; the list has every window", () => {
    const twice = rollOf([
      { id: "ben", session: "b1", name: "Ben" }, { id: "ben", session: "b2", name: "Ben" }, { id: "ben-2", session: "b3", name: "Ben" },
    ], () => null, NOW);
    act(() => { render(<RollCall rows={twice} go={vi.fn()} />, host); });
    const open = host.querySelector(".rollcall-open") as HTMLButtonElement;
    expect(open.getAttribute("aria-label")).toBe("2 people here, show who and where");
    expect(open.querySelectorAll(".peer-chip")).toHaveLength(2);
    expect(open.querySelector(".rollcall-count")?.textContent).toBe("2 here");
    act(() => { open.click(); });
    expect(host.querySelectorAll(".rollcall-row")).toHaveLength(3);
  });

  it("distinguishes Roll Call actions for the same name by place, then visible order", () => {
    const go = vi.fn(), follow = vi.fn();
    const together = rollOf([
      { session: "a", name: "Alex", cursor: { x: 10, y: 10 } },
      { session: "b", name: "Alex", cursor: { x: 20, y: 20 } },
      { session: "c", name: "Alex", cursor: { x: 110, y: 10 } },
      { session: "d", name: "Alex" },
      { session: "lee", name: "Lee", cursor: { x: 310, y: 10 } },
    ], p => p.x < 100 ? "Roadmap" : p.x < 200 ? "Planning" : null, NOW);
    const button = (selector: string) => {
      const el = host.querySelector<HTMLButtonElement>(selector);
      if (!el) throw new Error("Missing Roll Call button");
      return el;
    };
    act(() => { render(<RollCall rows={together} go={go} follow={follow} />, host); });
    const opener = button(".rollcall-open");
    act(() => { opener.click(); });
    const labels = [...host.querySelectorAll(".rollcall-list button")].map(el => el.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Go to Alex, in Roadmap, 1 of 2", "Follow Alex, in Roadmap, 1 of 2",
      "Go to Alex, in Roadmap, 2 of 2", "Follow Alex, in Roadmap, 2 of 2",
      "Go to Alex, in Planning", "Follow Alex, in Planning", "Go to Lee", "Follow Lee",
    ]);
    act(() => { button('[aria-label="Go to Alex, in Roadmap, 2 of 2"]').click(); });
    expect(go).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: "b", at: { x: 20, y: 20 } }));
    act(() => { opener.click(); });
    act(() => { button('[aria-label="Follow Alex, in Planning"]').click(); });
    expect(follow).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: "c", at: { x: 110, y: 10 } }));
  });

  it("closes on Escape and gives focus back", () => {
    act(() => { render(<RollCall rows={rows} go={() => {}} />, host); });
    const open = host.querySelector(".rollcall-open") as HTMLButtonElement;
    act(() => { open.click(); });
    expect(host.querySelector('button[aria-label^="Follow"]')).toBeNull();
    act(() => { host.querySelector(".rollcall-list")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(host.querySelector(".rollcall-list")).toBeNull();
    expect(document.activeElement).toBe(open);
  });

  it.each(["Go to Asha Rao", "Follow Asha Rao"])("keeps Roll Call usable when the active %s action disappears", (label) => {
    const doc = host.ownerDocument;
    const foreground = vi.spyOn(doc, "hasFocus").mockReturnValue(true);
    const go = vi.fn(), follow = vi.fn();
    const must = (selector: string) => {
      const found = host.querySelector<HTMLButtonElement>(selector);
      if (!found) throw new Error(`Missing button: ${selector}`);
      return found;
    };
    const draw = (next: typeof rows) => act(() => { render(<RollCall rows={next} go={go} follow={follow} />, host); });
    try {
      draw(rows);
      const opener = must(".rollcall-open");
      act(() => { opener.focus(); opener.click(); });
      const action = must(`button[aria-label="${label}"]`);
      action.focus();
      expect(doc.activeElement).toBe(action);
      draw(rows.map(row => row.name === "Ben" ? { ...row, at: { x: 20, y: 0 } } : row));
      expect(doc.activeElement).toBe(action);
      if (label.startsWith("Go")) draw(rows.filter(row => row.name !== "Asha Rao"));
      else draw(rows.map(row => row.name === "Asha Rao" ? { ...row, at: null } : row));
      expect(action.isConnected).toBe(false);
      expect(opener.getAttribute("aria-expanded")).toBe("true");
      expect(doc.activeElement).toBe(opener);
      act(() => { opener.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(opener.getAttribute("aria-expanded")).toBe("false");
      expect(doc.activeElement).toBe(opener);
      expect(go).not.toHaveBeenCalled();
      expect(follow).not.toHaveBeenCalled();
    } finally { foreground.mockRestore(); }
  });

  it.each(["parked", "background", "outside", "last person"])("does not focus a departed row's opener when %s", (kind) => {
    const doc = host.ownerDocument;
    const foreground = vi.spyOn(doc, "hasFocus").mockReturnValue(kind !== "background");
    const outside = doc.createElement("button");
    doc.body.append(outside);
    const body = doc.documentElement;
    if (kind === "parked") body.setAttribute("data-frame-hidden", "");
    const draw = (next: typeof rows) => act(() => { render(<RollCall rows={next} go={() => {}} />, host); });
    try {
      draw(rows);
      const opener = host.querySelector<HTMLButtonElement>(".rollcall-open");
      if (!opener) throw new Error("Missing Roll Call opener");
      act(() => opener.click());
      const action = host.querySelector<HTMLButtonElement>('button[aria-label="Go to Asha Rao"]');
      if (!action) throw new Error("Missing Go action");
      const focus = vi.spyOn(opener, "focus");
      if (kind === "outside") outside.focus(); else action.focus();
      draw(kind === "last person" ? [] : rows.filter(row => row.name !== "Asha Rao"));
      expect(action.isConnected).toBe(false);
      expect(focus).not.toHaveBeenCalled();
      if (kind === "outside") expect(doc.activeElement).toBe(outside);
    } finally {
      outside.remove();
      foreground.mockRestore();
      if (kind === "parked") body.removeAttribute("data-frame-hidden");
    }
  });

  it("opens from the faces of People arriving and leaving too, and from their count", () => {
    let more = () => {};
    const door = (open: () => void) => { more = open; return <ul aria-label="People here"><li>Asha</li></ul>; };
    act(() => { render(<RollCall rows={rows} go={() => {}} door={door} />, host); });
    const button = host.querySelector<HTMLButtonElement>(".rollcall-open");
    expect(host.querySelector('ul[aria-label="People here"]')).toBeTruthy();
    expect(button?.classList.contains("rollcall-over")).toBe(true);
    expect(button?.textContent).toBe("");
    act(() => button?.click());
    expect(host.querySelectorAll(".rollcall-row")).toHaveLength(rows.length);
    act(() => button?.click());
    act(() => more());
    expect(button?.getAttribute("aria-expanded")).toBe("true");
    // The last one leaving keeps their moment, with nothing to open.
    act(() => { render(<RollCall rows={[]} go={() => {}} door={door} />, host); });
    expect(host.textContent).toBe("Asha");
    expect(host.querySelector("button")).toBeNull();
  });

  it("closes with Escape while the keyboard is still on the board, which keeps it", () => {
    act(() => { render(<><button type="button" id="board">Board</button><RollCall rows={rows} go={() => {}} /></>, host); });
    const board = host.querySelector<HTMLButtonElement>("#board"), opener = host.querySelector<HTMLButtonElement>(".rollcall-open"), told = vi.fn();
    act(() => opener?.click());
    board?.focus();
    board?.addEventListener("keydown", told);
    act(() => { board?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(opener?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(board);
    expect(told).not.toHaveBeenCalled(); // the board does not let go of its selection as well
  });

  it("draws nothing with nobody here", () => {
    act(() => { render(<RollCall rows={[]} go={() => {}} />, host); });
    expect(host.innerHTML).toBe("");
  });
});
