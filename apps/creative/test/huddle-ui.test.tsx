// @vitest-environment happy-dom
// Huddle (Labs, HuddleLayer.tsx): join from an invitation, hold Talk or the Space bar to talk about the card you're on, mute,
// leave, and the ring on the card someone else is talking about, with reduced motion keeping it still. Then the sound: a
// hold records through the microphone and everyone else in the huddle hears the clip when it is let go.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSession } from "@mini/sdk";
import { ALLOW_MIC, CLIP_PART, HUDDLE_KEY, MUTED_TALK, type HuddlePeer } from "../src/huddle";
import { HuddleDock, HuddleHalos, inHuddle, joinHuddle } from "../src/HuddleLayer";
import type { MicPort } from "../src/huddleMic";
import type { PlayClip } from "../src/huddleVoice";

type Entry = { id: string; value: unknown; seq: number; by: string; at: number };
const fx = vi.hoisted(() => ({
  level: "full" as "full" | "reduced" | "off",
  /** The voice rooms, by name, shared by every dock in a test; null: this Mini has no collab. */
  rooms: null as Map<string, { entries: Map<string, unknown>; subs: Set<() => void> }> | null,
  /** Who the next room handle writes as. */
  who: "me",
  readOnly: false,
  opened: [] as unknown[],
}));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: {
    settings: {},
    on: () => () => {},
    ui: { openView: (o: unknown) => { fx.opened.push(o); return Promise.resolve(); } },
    get collab() {
      const rooms = fx.rooms;
      if (!rooms) return undefined;
      return {
        scope: () => ({ key: "team" }),
        onScope: () => () => {},
        room: async (name: string) => {
          let r = rooms.get(name);
          if (!r) { r = { entries: new Map(), subs: new Set() }; rooms.set(name, r); }
          const store = r;
          const by = fx.who;
          let seq = 0;
          return {
            name, scope: { key: "team" }, status: "online", readOnly: fx.readOnly,
            entries: () => [...store.entries.values()] as Entry[],
            subscribe: (type: string, cb: () => void) => { if (type !== "change") return () => {}; store.subs.add(cb); return () => { store.subs.delete(cb); }; },
            batch: async (ops: { op: "set" | "del"; id: string; value?: unknown }[]) => {
              for (const o of ops) {
                if (o.op === "set") store.entries.set(o.id, { id: o.id, value: o.value, seq: ++seq, by, at: Date.now() });
                else store.entries.delete(o.id);
              }
              for (const f of [...store.subs]) f();
            },
            close: () => {},
          };
        },
      };
    },
  },
}));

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
  fx.rooms = null;
  fx.who = "me";
  fx.readOnly = false;
  fx.opened = [];
  document.body.innerHTML = "";
  host = document.createElement("div");
  host.innerHTML = `<ul><li data-card="c1" tabindex="0">Hack week</li><li data-card="c2" tabindex="0">Demo day</li></ul>`;
  root = document.createElement("div");
  document.body.append(host, root);
});
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); });

const label = (id: string) => ({ c1: "Hack week", c2: "Demo day" } as Record<string, string>)[id] ?? null;
const dock = (live: LiveSession, room: ReturnType<typeof fakeRoom>) =>
  act(() => render(<HuddleDock live={live} room={room} me={ME} host={{ current: host }} cardLabel={label} session="s1" />, root));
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
    expect(q(".huddle-caption")?.textContent).toContain("everyone in the huddle hears it");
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

// ---------------------------------------------------------------- sound

/** A shell that records on request: it answers each start, and sends the clip it is given when stopped. */
function fakeMic(answer: "record" | "refuse" | "silent" = "record") {
  let cb: ((m: { mini: 1; type: string; [k: string]: unknown }) => void) | null = null;
  const posted: Record<string, unknown>[] = [];
  let clip = "";
  const send = (m: Record<string, unknown>) => act(() => { cb?.({ mini: 1, ...m } as { mini: 1; type: string }); });
  const port: MicPort = {
    post: (m) => {
      posted.push(m);
      queueMicrotask(() => {
        if (m.type === "mic.start" && answer === "record") { send({ type: "mic.pending", re: m.id }); send({ type: "mic.started", re: m.id, mime: "audio/webm" }); }
        if (m.type === "mic.start" && answer === "refuse") send({ type: "mic.error", re: m.id, name: "NotAllowedError", message: "You have not allowed this app to use the microphone. You can allow it in the Library." });
        if (m.type === "mic.stop") send({ type: "mic.clip", re: m.id, mime: "audio/webm", audio: clip, durationMs: 1800, peak: 0.7 });
      });
    },
    listen: (f) => { cb = f; return () => { cb = null; }; },
  };
  return { port, posted, send, says: (b64: string) => { clip = b64; } };
}

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

describe("sound", () => {
  const ASHA = { id: "asha", name: "Asha" };

  async function twoDocks(o: { mic?: ReturnType<typeof fakeMic>; play?: PlayClip } = {}) {
    fx.rooms = new Map();
    const mic = o.mic ?? fakeMic();
    const plays: string[] = [];
    const play: PlayClip = o.play ?? (async (c, onLevel) => { plays.push(c.audio); onLevel(0.5); });
    const a = fakeLive();
    const b = fakeLive();
    // Both people see each other in the session.
    const roomA = fakeRoom([{ id: "asha", name: "Asha", hue: 1, live: inHud(5) }]);
    const roomB = fakeRoom([{ id: "me", name: "Vinny", hue: 3, live: inHud(1) }]);
    const rootB = document.createElement("div");
    document.body.append(rootB);
    fx.who = "me";
    act(() => render(<HuddleDock live={a.live} room={roomA} me={ME} host={{ current: host }} cardLabel={label} session="s1" micPort={mic.port} />, root));
    act(() => joinHuddle(a.live));
    await flush();
    fx.who = "asha";
    act(() => render(<HuddleDock live={b.live} room={roomB} me={ASHA} host={{ current: host }} cardLabel={label} session="s1" play={play} />, rootB));
    act(() => joinHuddle(b.live));
    await flush();
    const qb = (s: string) => rootB.querySelector<HTMLElement>(s);
    const talkA = () => must(q<HTMLButtonElement>(".huddle-talk"), ".huddle-talk");
    return { a, b, mic, plays, qb, talkA, done: () => act(() => render(null, rootB)) };
  }

  it("records while Talk is held, and everyone else in the huddle hears it when it is let go", async () => {
    const t = await twoDocks();
    t.mic.says("AAAA");
    host.querySelector("[data-card=c1]")?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    expect(t.mic.posted[0]).toMatchObject({ type: "mic.start", maxMs: 30_000 });
    // My face rings as loud as I am, and everyone else's dock sees it.
    t.mic.send({ type: "mic.level", value: 0.62 });
    expect(must(q(".huddle-face[data-me]"), "my face").style.getPropertyValue("--lv")).toBe("0.62");
    expect(t.a.last()).toMatchObject({ lv: 0.6, on: "c1" });
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await flush();
    expect(t.mic.posted.map((m) => m.type)).toEqual(["mic.start", "mic.stop"]);
    expect(t.plays).toEqual(["AAAA"]);
    expect(t.a.last()).not.toHaveProperty("lv");
    t.done();
  });

  it("shows whose clip is being heard, about which card, and lets go when it ends", async () => {
    let finish = () => {};
    const play: PlayClip = (_c, onLevel) => new Promise<void>((resolve) => { onLevel(0.8); finish = resolve; });
    const t = await twoDocks({ play });
    t.mic.says("QUJD");
    host.querySelector("[data-card=c2]")?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await flush();
    expect(t.qb(".huddle-caption")?.textContent).toBe("Hearing Vinny about “Demo day”");
    expect(t.qb(".huddle-face[data-heard]")?.getAttribute("aria-label")).toBe("Vinny");
    act(() => finish());
    await flush();
    expect(t.qb(".huddle-face[data-heard]")).toBeNull();
    t.done();
  });

  it("never plays a clip back to the one who said it", async () => {
    const mine: string[] = [];
    fx.rooms = new Map();
    const mic = fakeMic();
    mic.says("AAAA");
    const a = fakeLive();
    act(() => render(<HuddleDock live={a.live} room={fakeRoom()} me={ME} host={{ current: host }} cardLabel={label} session="s1" micPort={mic.port} play={async (c) => { mine.push(c.audio); }} />, root));
    act(() => joinHuddle(a.live));
    await flush();
    const talkBtn = must(q<HTMLButtonElement>(".huddle-talk"), ".huddle-talk");
    act(() => { talkBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    act(() => { talkBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await flush();
    expect([...(fx.rooms.get("v.s1")?.entries.keys() ?? [])]).toHaveLength(1);
    expect(mine).toEqual([]);
  });

  it("cuts a long clip into parts and puts it back together", async () => {
    const t = await twoDocks();
    const long = "A".repeat(CLIP_PART * 2 + 8);
    t.mic.says(long);
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await flush();
    expect(fx.rooms?.get("v.s1")?.entries.size).toBe(3);
    expect(t.plays).toEqual([long]);
    t.done();
  });

  it("asks to allow the microphone when Creative may not use it, and the huddle still shows who is talking", async () => {
    const t = await twoDocks({ mic: fakeMic("refuse") });
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    expect(t.a.last()).toHaveProperty("talk");
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await flush();
    expect(q(".huddle-caption span")?.textContent).toBe(ALLOW_MIC);
    act(() => must(q<HTMLButtonElement>(".huddle-caption .huddle-play"), "Allow").click());
    expect(fx.opened).toEqual([{ app: "core", view: "library", params: { appId: "dev.mini.creative", section: "granted" } }]);
    expect(t.plays).toEqual([]);
    t.done();
  });

  it("waits for a press when the window may not play sound yet", async () => {
    let blocked = true;
    const heard: string[] = [];
    const play: PlayClip = async (c) => { if (blocked) throw new Error("NotAllowedError"); heard.push(c.audio); };
    const t = await twoDocks({ play });
    t.mic.says("AAAA");
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    act(() => { t.talkA().dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); });
    await flush();
    expect(t.qb(".huddle-wait")?.textContent).toContain("Vinny said something");
    blocked = false;
    act(() => must(t.qb(".huddle-wait .huddle-play"), "Play").click());
    await flush();
    expect(heard).toEqual(["AAAA"]);
    expect(t.qb(".huddle-wait")).toBeNull();
    t.done();
  });

  it("does not record without the voice room, and says the huddle is silent", async () => {
    const mic = fakeMic();
    const a = fakeLive();
    act(() => render(<HuddleDock live={a.live} room={fakeRoom()} me={ME} host={{ current: host }} cardLabel={label} session="s1" micPort={mic.port} />, root));
    act(() => joinHuddle(a.live));
    await flush();
    const talkBtn = must(q<HTMLButtonElement>(".huddle-talk"), ".huddle-talk");
    act(() => { talkBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    expect(mic.posted).toEqual([]);
    expect(a.last()).toHaveProperty("talk");
  });
});
