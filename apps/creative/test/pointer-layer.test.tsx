// @vitest-environment happy-dom
// Everyone's pointers (Labs) on the board: my pointer is sent as the card it is over, other people's are drawn on the same
// card on this screen, a still one rests, someone in a lane this screen does not show waits at the edge, and with the
// switch off nothing is sent or drawn.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeerLike } from "@mini/kit";
import { PointerLayer, type PointerRoom } from "../src/PointerLayer";
import { REST_MS } from "../src/pointers";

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
const draw = (peers: CollabPeerLike[]) => {
  act(() => render(<PointerLayer room={room} peers={peers} board={{ current: board }} />, mount()));
  const layer = board.querySelector(".ptrs");
  if (layer) rect(layer, 0, 0, 600, 400);
};
const tick = (ms = 300) => act(() => { vi.advanceTimersByTime(ms); });
const peer = (name: string, cursor: unknown, extra: Partial<CollabPeerLike> = {}): CollabPeerLike => ({ id: name.toLowerCase(), name, role: "member", hue: 2, session: `s-${name}`, cursor: cursor as CollabPeerLike["cursor"], ...extra });
const move = (el: Element, x: number, y: number, pointerType = "mouse") =>
  act(() => { el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, pointerType })); vi.advanceTimersByTime(20); });

describe("sending my pointer", () => {
  it("sends the card under it and how far into it, and takes it away when I leave the board", () => {
    draw([]);
    move(q(host, "[data-card=k1] p"), 60, 35);
    expect(sent.at(-1)).toEqual({ target: "c:k1", x: 0.25, y: 0.25 });
    move(q(host, "[data-lane=try]"), 450, 300);
    expect(sent.at(-1)).toEqual({ target: "l:try", x: 0.5, y: 0.75 });
    act(() => { board.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })); });
    expect(sent.at(-1)).toBeNull();
  });

  it("does not share a touch", () => {
    draw([]);
    move(q(host, "[data-card=k1]"), 60, 35, "touch");
    expect(sent).toEqual([]);
  });

  it("puts a keyboard user's pointer on the card they move to", () => {
    draw([]);
    const card = q<HTMLElement>(host, "[data-card=k2]");
    card.tabIndex = 0;
    act(() => card.focus());
    expect(sent.at(-1)).toEqual({ target: "c:k2", x: 0.94, y: 0.12 });
  });
});

describe("other people's pointers", () => {
  it("draws someone on the same spot of the same card, with their name and shape", () => {
    draw([peer("Asha", { target: "c:k2", x: 0.5, y: 0.5 })]);
    tick();
    const who = q<HTMLElement>(board, ".ptr-who");
    expect(who.dataset.mood).toBe("named");
    expect(q(who, ".ptr-tag").textContent).toBe("▲Asha");
    expect(q<HTMLElement>(who, ".ptr").style.transform).toBe("translate(410.0px, 60.0px)");
    expect(q(board, ".ptrs").getAttribute("aria-hidden")).toBe("true");
  });

  it("never draws my own pointer from another window", () => {
    draw([peer("Me", { target: "c:k1", x: 0.5, y: 0.5 }, { id: "me" })]);
    tick();
    expect(board.querySelectorAll(".ptr-who")).toHaveLength(0);
  });

  it("folds a still pointer's name away, and brings it back when it moves", () => {
    draw([peer("Asha", { target: "c:k1", x: 0.5, y: 0.5 })]);
    tick();
    tick(REST_MS + 600);
    expect(q<HTMLElement>(board, ".ptr-who").dataset.mood).toBe("resting");
    draw([peer("Asha", { target: "c:k1", x: 0.6, y: 0.5 })]);
    tick();
    expect(q<HTMLElement>(board, ".ptr-who").dataset.mood).toBe("named");
  });

  it("shares one tag between people bunched on the same spot", () => {
    draw([peer("Asha", { target: "c:k1", x: 0.5, y: 0.5 }), peer("Ben", { target: "c:k1", x: 0.52, y: 0.5 }, { hue: 1 })]);
    tick();
    const tags = [...board.querySelectorAll<HTMLElement>(".ptr-who")].map((w) => [w.dataset.huddled ?? "", q(w, ".ptr-name").textContent]);
    expect(tags.filter(([h]) => h === "").map(([, t]) => t)).toEqual([expect.stringMatching(/ \+1$/)]);
  });

  it("waits at the board's edge when their lane is not on this screen", () => {
    q<HTMLElement>(host, "[data-lane=try]").hidden = true;
    draw([peer("Asha", { target: "c:k2", x: 0.5, y: 0.5 })]);
    tick();
    expect(q<HTMLElement>(board, ".ptr-who").dataset.edge).toBe("end");
  });

  it("glides rather than jumps when motion is on", () => {
    fx.level = "full";
    draw([peer("Asha", { target: "c:k1", x: 0, y: 0 })]);
    tick();
    draw([peer("Asha", { target: "c:k2", x: 0, y: 0 })]);
    act(() => { vi.advanceTimersByTime(40); });
    const x = Number(/translate\(([\d.]+)px/.exec(q<HTMLElement>(board, ".ptr").style.transform)?.[1]);
    expect(x).toBeGreaterThan(10);
    expect(x).toBeLessThan(310);
    tick(1000);
    expect(q<HTMLElement>(board, ".ptr").style.transform).toBe("translate(310.0px, 10.0px)");
  });
});

describe("off", () => {
  it("sends and draws nothing", () => {
    fx.settings = {};
    draw([peer("Asha", { target: "c:k1", x: 0.5, y: 0.5 })]);
    move(q(host, "[data-card=k1]"), 60, 35);
    tick();
    expect(sent).toEqual([]);
    expect(board.querySelector(".ptrs")).toBeNull();
  });
});

describe("reading the room behind the board's calm view", () => {
  it("draws pointers that move although the calm view hands on no pointer move", async () => {
    const { calmPresence } = await import("../src/calmPresence");
    let now: CollabPeerLike[] = [peer("Asha", { target: "c:k1", x: 0.5, y: 0.5 })];
    const subs = new Set<(e: unknown) => void>();
    const raw = {
      ...room,
      presence: () => now,
      subscribe: (_t: string, cb: (e: unknown) => void) => { subs.add(cb); return () => subs.delete(cb); },
    };
    const calm = calmPresence(raw, "people");
    act(() => render(<PointerLayer room={calm} board={{ current: board }} />, mount()));
    rect(q(board, ".ptrs"), 0, 0, 600, 400);
    tick();
    const at = () => q<HTMLElement>(board, ".ptr").style.transform;
    expect(at()).toBe("translate(110.0px, 60.0px)");
    now = [peer("Asha", { target: "c:k2", x: 0.5, y: 0.5 })];
    act(() => { for (const cb of subs) cb({}); });
    tick();
    expect(at()).toBe("translate(410.0px, 60.0px)");
  });
});
