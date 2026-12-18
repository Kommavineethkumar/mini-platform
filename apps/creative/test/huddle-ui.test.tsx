// @vitest-environment happy-dom
// Huddle (Labs, HuddleLayer.tsx): join from an invitation, hold Talk or the Space bar to talk about the card you're on, mute,
// leave, and the ring on the card someone else is talking about, with reduced motion keeping it still.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSession } from "@mini/sdk";
import { HUDDLE_KEY, MUTED_TALK, type HuddlePeer } from "../src/huddle";
import { HuddleDock, HuddleHalos, inHuddle, joinHuddle } from "../src/HuddleLayer";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {}, on: () => () => {} } }));

const ME = { id: "me", name: "Vinny" };

function fakeLive() {
  const shared: (Record<string, unknown> | null)[] = [];
  const live = { setLive: (x: Record<string, unknown> | null) => { shared.push(x); } } as unknown as LiveSession;
  const last = () => (shared.at(-1)?.[HUDDLE_KEY] ?? null) as Record<string, unknown> | null;
  return { live, shared, last };
}

function fakeRoom(start: HuddlePeer[] = []) {
  let peers = start;
  const subs = new Set<() => void>();
  return {
    presence: () => peers,
    subscribe: (_: "presence", cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
    set(next: HuddlePeer[]) { peers = next; act(() => { for (const f of subs) f(); }); },
  };
}

const inHud = (since: number, more: Record<string, unknown> = {}) => ({ [HUDDLE_KEY]: { v: 1, since, muted: false, ...more } });

let root: HTMLElement;
let host: HTMLElement;
beforeEach(() => {
  fx.level = "full";
  document.body.innerHTML = "";
  host = document.createElement("div");
  host.innerHTML = `<ul><li data-card="c1" tabindex="0">Hack week</li><li data-card="c2" tabindex="0">Demo day</li></ul>`;
  root = document.createElement("div");
  document.body.append(host, root);
});
afterEach(() => { act(() => render(null, root)); });

const label = (id: string) => ({ c1: "Hack week", c2: "Demo day" } as Record<string, string>)[id] ?? null;
const dock = (live: LiveSession, room: ReturnType<typeof fakeRoom>) =>
  act(() => render(<HuddleDock live={live} room={room} me={ME} host={{ current: host }} cardLabel={label} />, root));
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T & HTMLElement>(s);
/** The element, or the test fails here. */
function must<T extends Element>(el: T | null | undefined, what: string): T {
  if (!el) throw new Error(`no ${what}`);
  return el;
}
const key = (type: "keydown" | "keyup", target: EventTarget = document.body) =>
  act(() => { target.dispatchEvent(new KeyboardEvent(type, { key: " ", code: "Space", bubbles: true, cancelable: true })); });

describe("the dock", () => {
  it("shows nothing while nobody is in, and an invitation once someone is", () => {
    const { live, last } = fakeLive();
    const room = fakeRoom([{ id: "asha", name: "Asha", hue: 1 }]);
    dock(live, room);
    expect(q(".huddle")).toBeNull();
    room.set([{ id: "asha", name: "Asha", hue: 1, live: inHud(10) }]);
    expect(q(".huddle.invite")?.textContent).toContain("Asha is in a huddle");
    act(() => must(q<HTMLButtonElement>(".huddle-join"), ".huddle-join").click());
    expect(last()).toMatchObject({ v: 1, muted: false });
    expect(q(".huddle.in")).not.toBeNull();
    expect(root.querySelectorAll(".huddle-face")).toHaveLength(2);
    expect(q(".huddle-caption")?.textContent).toContain("doesn't carry sound");
  });

  it("talks about the card under the pointer while Talk is held, and moves with the pointer", () => {
    const { live, last } = fakeLive();
    joinHuddle(live);
    dock(live, fakeRoom());
    const c1 = must(host.querySelector("[data-card=c1]"), "[data-card=c1]"), c2 = must(host.querySelector("[data-card=c2]"), "[data-card=c2]");
    act(() => { c1.dispatchEvent(new Event("pointerover", { bubbles: true })); });
    const talk = must(q<HTMLButtonElement>(".huddle-talk"), ".huddle-talk");
    act(() => { talk.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    expect(last()).toMatchObject({ on: "c1" });
    expect(typeof last()?.talk).toBe("number");
    expect(talk.getAttribute("aria-pressed")).toBe("true");
    expect(q(".huddle-caption")?.textContent).toBe("You're talking about “Hack week”");
    expect(q(".huddle-face[data-me]")?.hasAttribute("data-talking")).toBe(true);
    act(() => { c2.dispatchEvent(new Event("pointerover", { bubbles: true })); });
    expect(last()).toMatchObject({ on: "c2" });
    act(() => { talk.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    expect(last()?.talk).toBeUndefined();
    expect(last()?.on).toBeUndefined();
  });

  it("talks while the Space bar is held on the board, about the card with the keyboard, but not in a field", () => {
    const { live, last } = fakeLive();
    joinHuddle(live);
    dock(live, fakeRoom());
    const c2 = must(host.querySelector<HTMLElement>("[data-card=c2]"), "[data-card=c2]");
    act(() => c2.focus());
    key("keydown", c2);
    expect(last()).toMatchObject({ on: "c2" });
    key("keyup", c2);
    expect(last()?.talk).toBeUndefined();

    const field = document.createElement("textarea");
    document.body.append(field);
    key("keydown", field);
    expect(last()?.talk).toBeUndefined();
  });

  it("stops talking when the window loses the keyboard", () => {
    const { live, last } = fakeLive();
    joinHuddle(live);
    dock(live, fakeRoom());
    key("keydown");
    expect(typeof last()?.talk).toBe("number");
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(last()?.talk).toBeUndefined();
  });

  it("keeps a muted person in with Talk locked, and says so when they press it", () => {
    const { live, last } = fakeLive();
    joinHuddle(live);
    dock(live, fakeRoom());
    act(() => must(q<HTMLButtonElement>('.huddle-icon[aria-label="Mute"]'), ".huddle-icon[aria-label='Mute']").click());
    expect(last()).toMatchObject({ muted: true });
    expect(q(".huddle-face[data-me]")?.hasAttribute("data-muted")).toBe(true);
    act(() => { must(q(".huddle-talk"), ".huddle-talk").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    expect(last()?.talk).toBeUndefined();
    expect(q(".huddle-caption")?.textContent).toBe(MUTED_TALK);
  });

  it("says who is talking about which card, and who came, for a screen reader", () => {
    const { live } = fakeLive();
    joinHuddle(live);
    const room = fakeRoom([{ id: "ben", name: "Ben", hue: 2, live: inHud(1) }]);
    dock(live, room);
    room.set([{ id: "ben", name: "Ben", hue: 2, live: inHud(1, { talk: Date.now(), on: "c1" }) }]);
    expect(q(".huddle-caption")?.textContent).toBe("Ben is talking about “Hack week”");
    expect(root.querySelector("[aria-live]")?.textContent).toContain("Ben is talking");
    expect(q('.huddle-face[aria-label="Ben, talking"]')).not.toBeNull();
  });

  it("keeps a talking face still under reduced motion", () => {
    fx.level = "reduced";
    const { live } = fakeLive();
    joinHuddle(live);
    dock(live, fakeRoom());
    expect(q(".huddle")?.hasAttribute("data-still")).toBe(true);
  });

  it("takes me out of the huddle when it goes away", () => {
    const { live, last } = fakeLive();
    joinHuddle(live);
    dock(live, fakeRoom());
    act(() => render(null, root));
    expect(inHuddle(live)).toBe(false);
    expect(last()).toBeNull();
  });
});

describe("rings on the cards", () => {
  it("rings the card someone is talking about, with their name, and goes when they stop", () => {
    const { live } = fakeLive();
    const c1 = must(host.querySelector<HTMLElement>("[data-card=c1]"), "[data-card=c1]");
    c1.getBoundingClientRect = () => ({ left: 40, top: 60, width: 200, height: 80, right: 240, bottom: 140, x: 40, y: 60, toJSON: () => ({}) });
    const room = fakeRoom([{ id: "ben", name: "Ben", hue: 2, live: inHud(1, { talk: Date.now(), on: "c1" }) }]);
    act(() => render(<HuddleHalos live={live} room={room} me={ME} host={{ current: host }} />, root));
    const halo = q(".huddle-halo");
    expect(halo?.textContent).toBe("Ben");
    expect(halo?.style.width).toBe("200px");
    room.set([{ id: "ben", name: "Ben", hue: 2, live: inHud(1) }]);
    expect(q(".huddle-halo")).toBeNull();
  });
});
