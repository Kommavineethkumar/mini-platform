// @vitest-environment happy-dom
// Everyone's pointers (Labs), following someone's view: pressing a name or Shift+P follows that person, the card their
// pointer rests on is brought into view here (its lane shown first on a phone), and following stops when I move the board
// myself, press Stop or Escape, or they leave. Host controls can start and stop it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeerLike } from "@mini/kit";
import { followingNow, followPerson, PointerLayer, stopFollowing, type PointerRoom } from "../src/PointerLayer";
import { FOLLOW_REST_MS, followNext } from "../src/pointers";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, level: "reduced" as "full" | "reduced" | "off" }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: { get settings() { return fx.settings; }, on: () => () => {} },
}));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

const rect = (el: Element, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
};

/** The one element under root that matches; a test fails loudly when it is missing. */
function q<T extends Element = Element>(root: ParentNode, sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
}

let host: HTMLElement;
let board: HTMLElement;
let sent: unknown[];
let room: PointerRoom;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16) as unknown as number);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  fx.settings = { labsPointers: true };
  fx.level = "reduced";
  sent = [];
  room = { scope: { self: { id: "me" } }, setPresence: (p) => { sent.push(p.cursor); } };
  host = document.createElement("div");
  host.innerHTML = `
    <div class="lanes">
      <section class="lane" data-lane="went"><div class="card" data-card="k1"><p>Free lunch</p></div></section>
      <section class="lane" data-lane="try"><div class="card" data-card="k2">Ship it</div></section>
    </div>`;
  document.body.append(host);
  board = q<HTMLElement>(host, ".lanes");
  rect(board, 0, 0, 600, 400);
  rect(q(host, "[data-lane=went]"), 0, 0, 300, 400);
  rect(q(host, "[data-lane=try]"), 300, 0, 300, 400);
  rect(q(host, "[data-card=k1]"), 10, 10, 200, 100);
  rect(q(host, "[data-card=k2]"), 310, 10, 200, 100);
  shownLane = [];
  scrolled = [];
  for (const id of ["k1", "k2"]) q<HTMLElement>(host, `[data-card=${id}]`).scrollIntoView = () => { scrolled.push(id); };
});
let scrolled: string[] = [];
afterEach(() => {
  act(() => render(null, mount()));
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mount = () => {
  let m = board.querySelector<HTMLElement>(".mount");
  if (!m) { m = document.createElement("div"); m.className = "mount"; board.append(m); }
  return m;
};
let shownLane: string[] = [];
const draw = (peers: CollabPeerLike[]) => {
  act(() => render(<PointerLayer room={room} peers={peers} board={{ current: board }} showLane={(l) => shownLane.push(l)} />, mount()));
  const layer = board.querySelector(".ptrs");
  if (layer) rect(layer, 0, 0, 600, 400);
};
const tick = (ms = 300) => act(() => { vi.advanceTimersByTime(ms); });
const peer = (name: string, cursor: unknown, extra: Partial<CollabPeerLike> = {}): CollabPeerLike => ({ id: name.toLowerCase(), name, role: "member", hue: 2, session: `s-${name}`, cursor: cursor as CollabPeerLike["cursor"], ...extra });

const asha = (card: string) => peer("Asha", { target: `c:${card}`, x: 0.5, y: 0.5 });
const ben = (card: string) => peer("Ben", { target: `c:${card}`, x: 0.5, y: 0.5 }, { hue: 5 });
const press = (key: string, shiftKey = false, target: EventTarget = window) =>
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true })); });
const bar = () => board.querySelector(".follow-bar");
const said = () => host.querySelector('.sr-only[role="status"]:last-of-type')?.textContent ?? "";

describe("following someone's view", () => {
  it("picks people in turn, then no one", () => {
    expect(followNext([], null)).toBeNull();
    expect(followNext(["a", "b"], null)).toBe("a");
    expect(followNext(["a", "b"], "a")).toBe("b");
    expect(followNext(["a", "b"], "b")).toBeNull();
    expect(followNext(["a", "b"], "gone")).toBe("a");
  });

  it("follows the person whose name I press, and brings the card they rest on into view", () => {
    draw([asha("k1")]);
    tick();
    act(() => { q<HTMLElement>(board, ".ptr-tag").click(); });
    expect(q(board, ".follow-text").textContent).toBe("Following Asha");
    expect(q(board, ".ptr-who").getAttribute("data-followed")).toBe("true");
    expect(followingNow()).toBe("s-Asha");
    expect(said()).toBe("Following Asha");
    draw([asha("k2")]);
    tick(FOLLOW_REST_MS + 50);
    expect(scrolled).toEqual(["k2"]);
  });

  it("shows a hidden lane first on a phone, then the card", () => {
    q<HTMLElement>(host, "[data-lane=try]").hidden = true;
    draw([asha("k1")]);
    tick();
    act(() => { followPerson("asha"); });
    draw([asha("k2")]);
    tick(FOLLOW_REST_MS + 50);
    expect(shownLane).toEqual(["try"]);
    expect(scrolled).toContain("k2");
  });

  it("Shift+P goes through everyone, then stops", () => {
    draw([asha("k1"), ben("k2")]);
    tick();
    press("P", true);
    expect(q(board, ".follow-text").textContent).toBe("Following Asha");
    press("P", true);
    expect(q(board, ".follow-text").textContent).toBe("Following Ben");
    press("P", true);
    expect(bar()).toBeNull();
    expect(said()).toBe("Stopped following Ben");
  });

  it("stops when I scroll the board myself, press Stop, or press Escape", () => {
    draw([asha("k1")]);
    tick();
    act(() => { followPerson("s-Asha"); });
    act(() => { board.dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
    expect(bar()).toBeNull();
    act(() => { followPerson("s-Asha"); });
    act(() => { q<HTMLElement>(board, ".follow-stop").click(); });
    expect(bar()).toBeNull();
    act(() => { followPerson("s-Asha"); });
    press("Escape");
    expect(bar()).toBeNull();
    expect(followingNow()).toBeNull();
  });

  it("an arrow key on the board stops it, typing does not", () => {
    const input = document.createElement("input");
    board.append(input);
    draw([asha("k1")]);
    tick();
    act(() => { followPerson("asha"); });
    press("ArrowDown", false, input);
    expect(bar()).not.toBeNull();
    press("ArrowDown", false, q(host, "[data-card=k1]"));
    expect(bar()).toBeNull();
  });

  it("stops, and says so, when the person followed leaves", () => {
    draw([asha("k1")]);
    tick();
    act(() => { followPerson("asha"); });
    draw([]);
    tick(2000);
    expect(bar()).toBeNull();
    expect(said()).toBe("Asha left, so you stopped following");
  });

  it("host controls cannot follow while the switch is off", () => {
    fx.settings = {};
    draw([asha("k1")]);
    expect(followPerson("asha")).toBe(false);
    stopFollowing();
    expect(followingNow()).toBeNull();
  });
});
