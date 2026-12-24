// @vitest-environment happy-dom
// Everyone's pointers (Labs), "look here": P points where my mouse is or at the card I am on, and it travels as my live
// extra for a few seconds; someone else's point opens a ring on the same card here, frames it, and is said once; a
// point this screen does not show becomes a chip that brings it into view; the card menu's row points at its card.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSession } from "@mini/sdk";
import { PointerLayer, type PointerRoom } from "../src/PointerLayer";
import { canPointHere, pointHere, type LivePeer } from "../src/PointMarks";
import { POINT_GAP_MS, POINT_KEY, POINT_MS } from "../src/pointers";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: { get settings() { return fx.settings; }, on: () => () => {} },
}));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

function q<T extends Element = Element>(root: ParentNode, sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el;
}
const rect = (el: Element, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
};

let host: HTMLElement;
let board: HTMLElement;
let shared: (Record<string, unknown> | null)[];
let live: LiveSession;
let room: PointerRoom;
let shown: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16) as unknown as number);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  fx.settings = { labsPointers: true };
  fx.level = "full";
  shared = [];
  shown = [];
  live = { setLive: (x: Record<string, unknown> | null) => { shared.push(x); } } as unknown as LiveSession;
  room = { scope: { self: { id: "me" } }, setPresence: () => {} };
  host = document.createElement("div");
  host.innerHTML = `
    <div class="lanes">
      <section class="lane" data-lane="went"><h2>Went well</h2><ul><li class="card" data-card="k1" tabindex="0">Free lunch</li><li class="card" data-card="k3">Far down</li></ul></section>
      <section class="lane" data-lane="try"><h2>To try</h2><ul><li class="card" data-card="k2">Ship it</li></ul></section>
    </div>`;
  document.body.append(host);
  board = q<HTMLElement>(host, ".lanes");
  rect(board, 0, 0, 600, 400);
  rect(q(host, "[data-lane=went]"), 0, 0, 300, 400);
  rect(q(host, "[data-lane=went] ul"), 0, 30, 300, 370);
  rect(q(host, "[data-lane=try]"), 300, 0, 300, 400);
  rect(q(host, "[data-lane=try] ul"), 300, 30, 300, 370);
  rect(q(host, "[data-card=k1]"), 10, 40, 200, 100);
  rect(q(host, "[data-card=k3]"), 10, 900, 200, 100);
  rect(q(host, "[data-card=k2]"), 310, 40, 200, 100);
});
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
const names = { card: (id: string) => ({ k1: "Free lunch", k2: "Ship it", k3: "Far down" })[id], lane: (id: string) => ({ went: "Went well", try: "To try" })[id] };
const draw = (peers: LivePeer[]) => act(() => {
  render(<PointerLayer room={room} live={live} peers={peers} board={{ current: board }} names={names} showLane={(l) => shown.push(l)} />, mount());
});
const tick = (ms = 250) => act(() => { vi.advanceTimersByTime(ms); });
const press = (key: string, target: EventTarget = document.body) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const asha = (point: unknown): LivePeer => ({ id: "asha", name: "Asha", role: "member", hue: 3, session: "s-asha", live: point === null ? null : { [POINT_KEY]: point } });
const said = () => q(board, '[role="status"]').textContent;

describe("pointing myself", () => {
  it("P points at the card the keyboard is on, for POINT_MS, and says so", () => {
    draw([]);
    act(() => q<HTMLElement>(host, "[data-card=k1]").focus());
    press("p");
    const point = shared.at(-1)?.[POINT_KEY] as { target: string; x: number; y: number; n: number };
    expect(point).toMatchObject({ target: "c:k1", x: 0.5, y: 0.5 });
    expect(said()).toBe("You pointed at the card “Free lunch”");
    tick();
    expect(q(board, ".pt-tag").textContent).toBe("You pointed here");
    tick(POINT_MS);
    expect(shared.at(-1)).toBeNull();
    expect(board.querySelector(".pt")).toBeNull();
  });

  it("P points where the mouse is over the board, and not twice in a moment", () => {
    draw([]);
    act(() => { q(host, "[data-card=k2]").dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 410, clientY: 90, pointerType: "mouse" })); vi.advanceTimersByTime(20); });
    press("p");
    expect(shared.at(-1)?.[POINT_KEY]).toMatchObject({ target: "c:k2", x: 0.5, y: 0.5 });
    const count = shared.length;
    press("P");
    expect(shared.length).toBe(count);
    tick(POINT_GAP_MS);
    press("p");
    expect(shared.length).toBe(count + 1);
  });

  it("leaves P alone while typing", () => {
    draw([]);
    const field = document.createElement("textarea");
    board.append(field);
    act(() => q<HTMLElement>(host, "[data-card=k1]").focus());
    press("p", field);
    expect(shared).toEqual([]);
  });

  it("offers the card menu's row only while the lab is on, and it points at that card", () => {
    expect(canPointHere()).toBe(false);
    draw([]);
    expect(canPointHere()).toBe(true);
    act(() => pointHere("k2"));
    expect(shared.at(-1)?.[POINT_KEY]).toMatchObject({ target: "c:k2" });
    fx.settings = {};
    act(() => render(null, mount()));
    expect(canPointHere()).toBe(false);
  });
});

describe("someone else's point", () => {
  it("rings the same card here, frames it, names them, and is said once", () => {
    draw([asha({ target: "c:k2", x: 0.5, y: 0.5, n: 1 })]);
    tick();
    const pt = q<HTMLElement>(board, ".pt");
    expect(pt.style.transform).toBe("translate(410.0px, 90.0px)");
    expect(pt.dataset.ripple).toBe("true");
    expect(q(board, ".pt-tag").textContent).toBe(`${q(board, ".pt-tag .peer-glyph").textContent}Asha: look here`);
    expect(q<HTMLElement>(board, ".pt-who").dataset.peerHue).toBe("3");
    expect(q<HTMLElement>(board, ".pt-frame").style.width).toBe("200px");
    expect(said()).toBe("Asha is pointing at the card “Ship it”");
    // The same point again is not new.
    draw([asha({ target: "c:k2", x: 0.5, y: 0.5, n: 1 })]);
    expect(board.querySelectorAll(".pt").length).toBe(1);
    tick(POINT_MS);
    expect(board.querySelector(".pt")).toBeNull();
  });

  it("does not ripple under reduced motion", () => {
    fx.level = "reduced";
    draw([asha({ target: "c:k2", x: 0.5, y: 0.5, n: 1 })]);
    tick();
    expect(q<HTMLElement>(board, ".pt").dataset.ripple).toBeUndefined();
  });

  it("is a chip when the card is scrolled out of its lane, and the chip brings it into view", () => {
    draw([asha({ target: "c:k3", x: 0.5, y: 0.5, n: 2 })]);
    tick();
    expect(board.querySelector(".pt")).toBeNull();
    const chip = q<HTMLButtonElement>(board, ".pt-chip");
    expect(chip.dataset.away).toBe("below");
    expect(chip.textContent).toContain("Asha is pointing");
    const card = q<HTMLElement>(host, "[data-card=k3]");
    const into = vi.fn();
    card.scrollIntoView = into;
    act(() => { chip.click(); vi.advanceTimersByTime(1); });
    expect(into).toHaveBeenCalled();
  });

  it("on a one-lane screen, waits at the edge and switches to the lane", () => {
    q<HTMLElement>(host, "[data-lane=try]").hidden = true;
    draw([asha({ target: "c:k2", x: 0.5, y: 0.5, n: 3 })]);
    tick();
    const chip = q<HTMLButtonElement>(board, ".pt-chip");
    expect(chip.dataset.away).toBe("end");
    act(() => { chip.click(); vi.advanceTimersByTime(1); });
    expect(shown).toEqual(["try"]);
  });

  it("draws nothing and listens to nothing with the lab off", () => {
    fx.settings = {};
    draw([asha({ target: "c:k2", x: 0.5, y: 0.5, n: 4 })]);
    tick();
    press("p");
    expect(board.querySelector(".pt, .pt-chip")).toBeNull();
    expect(shared).toEqual([]);
  });
});
