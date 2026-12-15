// @vitest-environment happy-dom
// Rooms that drift (labs.drift) in the Rooms sidebar: the Recency or Pull choice, the "why here" line on rows that moved up,
// the order held still while the pointer or the focus is on the list, placed rooms staying put, keyboard order following the
// drawn order, and the palette's two commands.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";
import { AWAY_MS } from "../../state/drift";
import { DRIFT_KEY, __resetDriftForTests, driftSort, driftSortPref } from "../../state/driftStore";
import { labDrift } from "../../state/labs";
import type { ShellLayout, ViewItem } from "../../state/layout";
import { roomFromArrangement, type Room } from "../../state/rooms";
import { __resetRoomsForTests, roomsState } from "../../state/roomsStore";
import { folded, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import { apps, focusedId, layout, pendingRequests, winW } from "../../state/store";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS } from "../roomsCommands";
import { RoomsList } from "./Rooms";
import { sbDrag } from "./dnd";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const must = <T,>(x: T | null | undefined, what: string): T => { if (x == null) throw new Error(`missing ${what}`); return x; };
// Midday today, so "today" counts never cross midnight whatever time the suite runs.
const NOW = new Date().setHours(12, 0, 0, 0);
const MIN = 60_000;

function room(id: string, name: string, ago: number, appIds: string[], o: Partial<Room> = {}): Room {
  const l: ShellLayout = { mode: appIds.length as 1 | 2, items: appIds.map((a, i) => v(`${id}${i}`, a)) };
  const r = roomFromArrangement(l, [], { maxCols: 3, now: NOW - 10 * 60 * MIN }, { id, name, origin: "save" });
  return { ...r, visitedAt: NOW - ago, visits: [NOW - ago], ...o };
}
// Recency order: Docs, Run, Mail, Planning. Only Mail shows Terminal, so a Terminal approval is Mail's.
const docs = room("rm_docs0000", "Docs and review", 10 * MIN, ["browser", "editor"]);
const run = room("rm_runn0000", "Run and watch", 30 * MIN, ["browser", "editor"]);
const mail = room("rm_mail0000", "Mail triage", 60 * MIN, ["term", "browser"]);
const plan = room("rm_plan0000", "Planning", 90 * MIN, ["editor", "browser"]);
const ask = (id: string) => ({ id, kind: "action", actor: { kind: "app", appId: "term" }, appId: "term", summary: "Run a command", detail: {}, risk: "low", status: "pending", limits: {}, createdAt: NOW, expiresAt: NOW + 60 * MIN, routedTo: "shell" }) as never;

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("editor", "Editor"), app("term", "Terminal")];
  sidebarEntries.value = [];
  folded.value = new Set();
  layout.value = { mode: 1, items: [v("x", "browser")] };
  focusedId.value = "x";
  pendingRequests.value = [];
  __resetRoomsForTests("");
  __resetDriftForTests();
  roomsState.value = { v: 1, rooms: [docs, run, mail, plan], seen: {}, dismissed: [] };
  labDrift.value = false;
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
  labDrift.value = false;
  pendingRequests.value = [];
  __resetDriftForTests();
  __resetRoomsForTests("");
});
const draw = () => act(() => render(h(RoomsList, { onMenu: vi.fn() }), root));
const names = () => [...root.querySelectorAll<HTMLElement>(".rm-list .rm-row .nm")].map((n) => n.textContent);
const whys = () => [...root.querySelectorAll<HTMLElement>(".rm-list .rm-row")].map((r) => r.querySelector(".rm-why")?.textContent ?? "");
const toggle = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>('fieldset[aria-label="Order rooms by"] button')].find((b) => b.textContent === label), label);
const list = () => must(root.querySelector<HTMLElement>('.rm-list[role="listbox"]'), "the list");

describe("Rooms that drift", () => {
  it("with the lab off there is no choice and the list is in Recency order, even with Pull kept", () => {
    localStorage.setItem(DRIFT_KEY, JSON.stringify("pull"));
    driftSortPref.value = "pull";
    pendingRequests.value = [ask("q1")];
    draw();
    expect(root.querySelector('[aria-label="Order rooms by"]')).toBeNull();
    expect(driftSort.value).toBe("recent");
    expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
    expect(whys().every((w) => w === "")).toBe(true);
  });

  it("Pull floats the room that waits on you and says why; Recency is one press back; the choice stays on this device", () => {
    labDrift.value = true;
    pendingRequests.value = [ask("q1")];
    draw();
    expect(toggle("Recency").getAttribute("aria-pressed")).toBe("true");
    expect(names()[0]).toBe("Docs and review");
    act(() => toggle("Pull").click());
    expect(toggle("Pull").getAttribute("aria-pressed")).toBe("true");
    expect(JSON.parse(localStorage.getItem(DRIFT_KEY) ?? "null")).toBe("pull");
    expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
    expect(whys()).toEqual(["Waiting on you: 1 approval", "", "", ""]);
    const row = must(root.querySelector<HTMLElement>('[data-room-row="rm_mail0000"]'), '[data-room-row="rm_mail0000"]');
    expect(row.getAttribute("aria-label")).toContain("Moved up: Waiting on you: 1 approval.");
    // Rows that only moved down, or did not move, carry no line.
    expect(must(root.querySelector('[data-room-row="rm_docs0000"]'), '[data-room-row="rm_docs0000"]').hasAttribute("data-why")).toBe(false);
    act(() => toggle("Recency").click());
    expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
    expect(whys().every((w) => w === "")).toBe(true);
    expect(JSON.parse(localStorage.getItem(DRIFT_KEY) ?? "null")).toBe("recent");
  });

  it("a room you keep coming back to today floats up and says so", () => {
    labDrift.value = true;
    driftSortPref.value = "pull";
    const back = { ...plan, visits: [NOW - 5 * MIN, NOW - 4 * MIN, NOW - 3 * MIN, NOW - 90 * MIN] };
    roomsState.value = { v: 1, rooms: [docs, run, mail, back], seen: {}, dismissed: [] };
    draw();
    expect(names()[0]).toBe("Planning");
    expect(whys()[0]).toBe("You came back 4 times today");
  });

  it("never moves a row under the pointer or the focus; after being away from the list, it follows again", () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    labDrift.value = true;
    driftSortPref.value = "pull";
    draw();
    expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
    act(() => { list().dispatchEvent(new Event("pointerenter")); });
    act(() => { pendingRequests.value = [ask("q1")]; });
    act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
    expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
    // Pointer gone, but the keyboard focus is on a row: still held.
    act(() => { must(root.querySelector<HTMLElement>('[data-room-row="rm_runn0000"]'), '[data-room-row="rm_runn0000"]').focus(); });
    act(() => { list().dispatchEvent(new Event("pointerleave")); });
    act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
    expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
    // Focus leaves too: not straight away…
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    act(() => { vi.advanceTimersByTime(AWAY_MS - 1_000); });
    expect(names()[0]).toBe("Docs and review");
    // …but once away for long enough.
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
    expect(whys()[0]).toBe("Waiting on you: 1 approval");
  });

  it("opening the list again takes the order afresh", () => {
    labDrift.value = true;
    driftSortPref.value = "pull";
    draw();
    act(() => { list().dispatchEvent(new Event("pointerenter")); });
    act(() => { pendingRequests.value = [ask("q1")]; });
    expect(names()[0]).toBe("Docs and review");
    act(() => render(null, root));
    draw();
    expect(names()[0]).toBe("Mail triage");
  });

  const fakeAll = () => { vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(NOW); };
  const RECENCY = ["Docs and review", "Run and watch", "Mail triage", "Planning"];

  it("with the lab off (or Recency chosen) nothing is listened to and no timer runs", () => {
    fakeAll();
    const types: string[] = [];
    const add = vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation((t: string) => { types.push(t); });
    driftSortPref.value = "pull";
    draw();
    expect(vi.getTimerCount()).toBe(0);
    expect(types.filter((t) => t === "pointerenter" || t === "focusin" || t === "visibilitychange")).toEqual([]);
    add.mockRestore();
    labDrift.value = true;
    driftSortPref.value = "recent";
    act(() => render(null, root));
    draw();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("turning the lab off mid-hold restores the old order at once and clears the timer", () => {
    fakeAll();
    labDrift.value = true;
    driftSortPref.value = "pull";
    draw();
    act(() => { list().dispatchEvent(new Event("pointerenter")); });
    act(() => { pendingRequests.value = [ask("q1")]; });
    act(() => { list().dispatchEvent(new Event("pointerleave")); });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    act(() => { labDrift.value = false; });
    expect(names()).toEqual(RECENCY);
    expect(vi.getTimerCount()).toBe(0);
    expect(root.querySelector('[aria-label="Order rooms by"]')).toBeNull();
  });

  it("a drag of a sidebar row over the list counts as the pointer being on it: no row moves under it", () => {
    fakeAll();
    labDrift.value = true;
    driftSortPref.value = "pull";
    draw();
    act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
    act(() => { sbDrag.value = { appId: "term", id: "t1", kind: "tab", title: "t" } as never; });
    act(() => { pendingRequests.value = [ask("q1")]; });
    act(() => { vi.advanceTimersByTime(AWAY_MS * 2); });
    expect(names()).toEqual(RECENCY);
    act(() => { sbDrag.value = null; });
    act(() => { vi.advanceTimersByTime(AWAY_MS + 1_000); });
    expect(names()[0]).toBe("Mail triage");
  });

  it("a hidden window settles the order even with the pointer or focus left on the list", () => {
    fakeAll();
    labDrift.value = true;
    driftSortPref.value = "pull";
    draw();
    act(() => { list().dispatchEvent(new Event("pointerenter")); });
    act(() => { pendingRequests.value = [ask("q1")]; });
    expect(names()).toEqual(RECENCY);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(names()[0]).toBe("Mail triage");
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });

  it("in forced colours the pressed choice and its focus ring are drawn in system colours", () => {
    const css = readFileSync("src/frame/sidebar/rooms.css", "utf8");
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
    expect(forced).toContain('.rm-order-b[aria-pressed="true"]');
    expect(forced).toContain(".rm-order-b:focus-visible");
  });

  it("placed rooms stay where they are", () => {
    labDrift.value = true;
    driftSortPref.value = "pull";
    roomsState.value = { v: 1, rooms: [{ ...docs, pinned: true, order: 0 }, run, mail, plan], seen: {}, dismissed: [] };
    pendingRequests.value = [ask("q1")];
    draw();
    expect(names()).toEqual(["Docs and review", "Mail triage", "Run and watch", "Planning"]);
  });

  it("the arrow keys walk the drawn order, and Alt+Up places a room as it shows", () => {
    labDrift.value = true;
    driftSortPref.value = "pull";
    pendingRequests.value = [ask("q1")];
    draw();
    const first = must(root.querySelector<HTMLElement>('[data-room-row="rm_mail0000"]'), '[data-room-row="rm_mail0000"]');
    expect(first.tabIndex).toBe(0);
    act(() => { first.focus(); first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    return new Promise<void>((done) => requestAnimationFrame(() => {
      expect((document.activeElement as HTMLElement).dataset.roomRow).toBe("rm_docs0000");
      // Alt+Up on Run and watch (third as drawn): Mail and Run are placed in that order, and stay put.
      const runRow = must(root.querySelector<HTMLElement>('[data-room-row="rm_runn0000"]'), '[data-room-row="rm_runn0000"]');
      act(() => { runRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); });
      expect(names()).toEqual(["Mail triage", "Run and watch", "Docs and review", "Planning"]);
      const placed = roomsState.value.rooms.filter((r) => r.pinned).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((r) => r.id);
      expect(placed).toEqual(["rm_mail0000", "rm_runn0000"]);
      done();
    }));
  });

  it("the palette offers the order you are not in, only with the lab on and Rooms in the sidebar", () => {
    const cmd = (n: string) => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === n), n);
    const was = sidebarLayout.value;
    sidebarLayout.value = "rooms";
    expect(cmd("rooms.orderPull").available()).toBe(false);
    labDrift.value = true;
    expect(cmd("rooms.orderPull").available()).toBe(true);
    expect(cmd("rooms.orderRecent").available()).toBe(false);
    act(() => must(ROOMS_COMMANDS["rooms.orderPull"], "rooms.orderPull")());
    expect(driftSort.value).toBe("pull");
    expect(cmd("rooms.orderPull").available()).toBe(false);
    expect(cmd("rooms.orderRecent").available()).toBe(true);
    act(() => must(ROOMS_COMMANDS["rooms.orderRecent"], "rooms.orderRecent")());
    expect(driftSort.value).toBe("recent");
    sidebarLayout.value = was;
    labDrift.value = false;
  });
});

describe("Rooms that drift: rows that move, move", () => {
  const ROW = 56;
  let frames: FrameRequestCallback[];
  const row = (id: string) => must(root.querySelector<HTMLElement>(`[data-room-row="${id}"]`), id);
  const runFrames = () => act(() => { for (const f of frames.splice(0)) f(0); });
  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    // Layout stand-in: each room row is one 56 px row at its place in the list; everything else sits at the origin.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const rows = this.classList.contains("rm-row") && this.parentElement ? [...this.parentElement.querySelectorAll(":scope > .rm-row")] : [];
      const top = rows.indexOf(this) * ROW;
      return { left: 0, top: Math.max(0, top), right: 200, bottom: Math.max(0, top) + ROW, width: 200, height: ROW, x: 0, y: Math.max(0, top), toJSON: () => ({}) } as DOMRect;
    });
  });
  afterEach(() => {
    document.documentElement.removeAttribute("data-motion");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("picking Pull slides each moved row from its old place to its new one, briefly", () => {
    labDrift.value = true;
    pendingRequests.value = [ask("q1")];
    draw();
    expect(row("rm_mail0000").dataset.flipKey).toBe("rm_mail0000");
    act(() => toggle("Pull").click());
    expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
    // Mail went from the third row to the first: it starts two rows lower. Docs and Run each went down one row.
    expect(row("rm_mail0000").style.transform).toBe(`translate(0px, ${2 * ROW}px)`);
    expect(row("rm_docs0000").style.transform).toBe(`translate(0px, ${-ROW}px)`);
    expect(row("rm_runn0000").style.transform).toBe(`translate(0px, ${-ROW}px)`);
    expect(row("rm_plan0000").style.transform).toBe("");
    runFrames();
    expect(row("rm_mail0000").style.transform).toBe("");
    expect(row("rm_mail0000").style.transition).toContain("--dur-layout");
    act(() => { row("rm_mail0000").dispatchEvent(new Event("transitionend")); });
    expect(row("rm_mail0000").style.transition).toBe("");
  });

  it("with Mini's own reduced motion, or the system's, the rows are simply in place", () => {
    labDrift.value = true;
    pendingRequests.value = [ask("q1")];
    applyMotion("reduced");
    draw();
    act(() => toggle("Pull").click());
    expect(names()[0]).toBe("Mail triage");
    expect(root.querySelectorAll<HTMLElement>(".rm-row[style*=translate]")).toHaveLength(0);
    expect(frames).toHaveLength(0);
    act(() => toggle("Recency").click());

    applyMotion("system");
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("prefers-reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} }));
    act(() => toggle("Pull").click());
    expect(names()[0]).toBe("Mail triage");
    expect(root.querySelectorAll<HTMLElement>(".rm-row[style*=translate]")).toHaveLength(0);
  });

  it("with the lab off rows take no part and nothing slides", () => {
    draw();
    expect(row("rm_mail0000").hasAttribute("data-flip-key")).toBe(false);
    // Alt+Up places a room in Recency order: it moves, without a slide.
    act(() => { row("rm_mail0000").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); });
    expect(names()).toEqual(["Docs and review", "Mail triage", "Run and watch", "Planning"]);
    expect(root.querySelectorAll<HTMLElement>(".rm-row[style*=translate]")).toHaveLength(0);
  });

  it("the keyboard focus stays on the same room while it moves", () => {
    labDrift.value = true;
    driftSortPref.value = "pull";
    pendingRequests.value = [ask("q1")];
    draw();
    expect(names()).toEqual(["Mail triage", "Docs and review", "Run and watch", "Planning"]);
    const mailRow = row("rm_mail0000");
    act(() => { mailRow.focus(); });
    // Alt+Down twice: Mail triage steps below Docs, then below Run, sliding each time, and the focus never leaves it (no frame
    // has run yet, so it is not the arrow key's own refocus that keeps it; moving a focused row in the page drops its focus).
    act(() => { mailRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); });
    expect(names()).toEqual(["Docs and review", "Mail triage", "Run and watch", "Planning"]);
    expect(document.activeElement).toBe(mailRow);
    expect(mailRow.style.transform).toBe(`translate(0px, ${-ROW}px)`);
    act(() => { mailRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); });
    expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
    expect(document.activeElement).toBe(mailRow);
  });

  describe("deferred Room keyboard focus", () => {
    const press = (from: HTMLElement, key: string) => {
      const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => { from.dispatchEvent(ev); });
      expect(ev.defaultPrevented).toBe(true);
    };

    beforeEach(() => {
      labDrift.value = true;
      driftSortPref.value = "pull";
      draw();
      runFrames();
      expect(pendingRequests.value).toEqual([]);
      expect(names()).toEqual(["Docs and review", "Run and watch", "Mail triage", "Planning"]);
    });

    it.each(["outside the list", "on another Room row"])("keeps a newer focus move %s", (where) => {
      const before = layout.value;
      const savedRooms = roomsState.value;
      const docsRow = row(docs.id);
      const runRow = row(run.id);
      const mailRow = row(mail.id);
      const outside = document.createElement("button");
      document.body.appendChild(outside);
      try {
        act(() => docsRow.focus());
        press(docsRow, "ArrowDown");
        runFrames();
        expect(document.activeElement).toBe(runRow);
        expect(runRow.tabIndex).toBe(0);

        press(runRow, "ArrowDown");
        const newer = where === "outside the list" ? outside : row(plan.id);
        act(() => newer.focus());
        expect(document.activeElement).toBe(newer);
        runFrames();
        expect.soft(document.activeElement).toBe(newer);
        expect.soft(mailRow.tabIndex).toBe(-1);
        expect(layout.value).toBe(before);
        expect(roomsState.value).toBe(savedRooms);
      } finally {
        outside.remove();
      }
    });

    it("lands only the newest queued Room key command", () => {
      const origin = row(docs.id);
      const older = row(run.id);
      const newest = row(plan.id);
      let olderLandings = 0;
      older.addEventListener("focus", () => { olderLandings += 1; });
      act(() => origin.focus());
      press(origin, "ArrowDown");
      press(origin, "End");
      runFrames();
      expect(document.activeElement).toBe(newest);
      expect(newest.tabIndex).toBe(0);
      expect(olderLandings).toBe(0);
    });

    it("moves one row for two ArrowDowns before a frame, then one more on the next frame", () => {
      const first = row(docs.id);
      const second = row(run.id);
      const third = row(mail.id);
      act(() => first.focus());
      press(first, "ArrowDown");
      press(first, "ArrowDown");
      runFrames();
      expect(document.activeElement).toBe(second);
      expect(second.tabIndex).toBe(0);

      press(second, "ArrowDown");
      runFrames();
      expect(document.activeElement).toBe(third);
      expect(third.tabIndex).toBe(0);
    });

    it("keeps the focused tab stop when the queued target vanishes during a synthetic drag", () => {
      const wasDragging = sbDrag.value;
      const first = row(docs.id);
      const staying = row(run.id);
      const target = row(mail.id);
      const savedRooms = roomsState.value;
      act(() => first.focus());
      press(first, "ArrowDown");
      runFrames();
      expect(document.activeElement).toBe(staying);
      try {
        // Only the drag-presence signal is simulated; no drop or move operation.
        act(() => { sbDrag.value = { appId: "term", id: "test-drag", kind: "tab", title: "Fictional" } as never; });
        press(staying, "ArrowDown");
        act(() => { roomsState.value = { ...savedRooms, rooms: savedRooms.rooms.filter((room) => room.id !== mail.id) }; });
        expect(target.isConnected).toBe(false);
        runFrames();
        expect(document.activeElement).toBe(staying);
        expect(staying.tabIndex).toBe(0);
        expect(first.tabIndex).toBe(-1);
      } finally {
        act(() => { sbDrag.value = wasDragging; });
      }
    });

    it("recovers on the intended row when the origin was removed and nothing took focus", () => {
      const origin = row(docs.id);
      const next = row(run.id);
      const savedRooms = roomsState.value;
      act(() => origin.focus());
      press(origin, "ArrowDown");
      // Simulate another render removing this fictional row, not a Delete command or a persisted change.
      act(() => { roomsState.value = { ...savedRooms, rooms: savedRooms.rooms.filter((room) => room.id !== docs.id) }; });
      expect(origin.isConnected).toBe(false);
      expect([null, document.body, document.documentElement, origin]).toContain(document.activeElement);
      runFrames();
      expect(document.activeElement).toBe(next);
      expect(next.tabIndex).toBe(0);
    });
  });

  it("the focus is not pulled back when it went somewhere else on purpose", () => {
    labDrift.value = true;
    pendingRequests.value = [ask("q1")];
    draw();
    act(() => { row("rm_runn0000").focus(); });
    const pull = toggle("Pull");
    act(() => { pull.focus(); pull.click(); });
    expect(names()[0]).toBe("Mail triage");
    expect(document.activeElement).toBe(pull);
  });
});
