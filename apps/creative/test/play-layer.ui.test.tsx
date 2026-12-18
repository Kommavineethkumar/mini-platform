// @vitest-environment happy-dom
// Playful sessions (Labs, PlayLayer.tsx): reactions rise from the card their sender is on and count up when repeated, a
// chorus takes over when several people send the same one, and the tray says who waved or came in, with one button to
// answer, while reduced motion keeps everything still.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveBurstLike, LiveReactionLike, LiveSnapshotLike } from "@mini/kit";
import type { LiveSession } from "@mini/sdk";
import { PLAY_KEY, SETTLE_MS, WAVE_MS } from "../src/play";
import { PlayAir, PlayTray, sendWave, type PlayRoom } from "../src/PlayLayer";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {}, on: () => () => {} } }));

type Person = { id: string; name: string; hue: number | null; focus: string | null };

function fakeLive(people: Person[]) {
  const subs = new Set<() => void>();
  let bursts: LiveBurstLike[] = [];
  let n = 0;
  const extras: unknown[] = [];
  const snap = (): LiveSnapshotLike => ({
    state: { title: "Retro", kind: "retro", host: { id: "me", name: "Me" }, startedAt: 0, endedAt: null, timer: null, spotlight: null },
    phase: "live", hands: [], bursts,
    people: people.map((p) => ({ ...p, me: p.id === "me", host: false, hand: null, reaction: null })),
    me: { id: "me", name: "Me", hand: false, host: false }, hostHere: true, canStart: false, canControl: false, canTakeOver: false,
  } as unknown as LiveSnapshotLike);
  let current = snap();
  const session = {
    snapshot: () => current,
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    setLive: (x: unknown) => { extras.push(x); },
  };
  const send = (id: string, kind: LiveReactionLike) => {
    const p = people.find((q) => q.id === id) ?? { name: id, hue: null };
    bursts = [...bursts, { key: `k${++n}`, kind, id, name: p.name, hue: p.hue, me: id === "me" }];
    current = snap();
    act(() => { for (const f of subs) f(); });
  };
  return { live: session as unknown as LiveSession, send, extras };
}

function fakeRoom(peers: { id: string; name: string; hue: number; live?: Record<string, unknown> }[]) {
  const subs = new Set<() => void>();
  let list = peers;
  const room: PlayRoom = {
    presence: () => list.map((p) => ({ ...p, session: `s-${p.id}` })) as ReturnType<PlayRoom["presence"]>,
    subscribe: (_t, cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
  };
  const set = (next: typeof peers) => { list = next; act(() => { for (const f of subs) f(); }); };
  return { room, set };
}

let root: HTMLElement;
function one<T extends Element = HTMLElement>(sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches ${sel}`);
  return el;
}
function first<T>(list: T[]): T {
  const x = list[0];
  if (x === undefined) throw new Error("empty");
  return x;
}
let now = 1_700_000_000_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(now);
  fx.level = "full";
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); now += 100_000; });

function Air({ live }: { live: LiveSession }) {
  const host = { current: null as HTMLDivElement | null };
  return (
    <div class="lanes" ref={(el) => { host.current = el; }}>
      <article data-card="c1">One</article>
      <PlayAir live={live} host={host} />
    </div>
  );
}

const people: Person[] = [
  { id: "me", name: "Me", hue: null, focus: null },
  { id: "ben", name: "Ben Ito", hue: 2, focus: "c1" },
  { id: "asha", name: "Asha", hue: 4, focus: null },
  { id: "nova", name: "Nova", hue: 6, focus: null },
];

describe("reactions in the air", () => {
  it("floats a new reaction with its sender's initials and counts up a quick repeat on the same mark", () => {
    const f = fakeLive(people);
    act(() => render(<Air live={f.live} />, root));
    expect(root.querySelector(".play-float")).toBeNull();
    f.send("ben", "love");
    const marks = () => [...root.querySelectorAll<HTMLElement>(".play-float")];
    expect(marks()).toHaveLength(1);
    expect(first(marks()).dataset.kind).toBe("love");
    expect(first(marks()).textContent).toContain("BI");
    f.send("ben", "love");
    f.send("ben", "love");
    expect(marks()).toHaveLength(1);
    expect(one(".play-combo").textContent).toBe("×3");
    f.send("asha", "laugh");
    expect(marks()).toHaveLength(2);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(marks()).toHaveLength(0);
  });

  it("turns the same reaction from three people into one chorus ringed with their colours, said once", () => {
    const f = fakeLive(people);
    act(() => render(<Air live={f.live} />, root));
    f.send("ben", "applause");
    f.send("asha", "applause");
    f.send("nova", "applause");
    const chorus = one<HTMLElement>(".play-chorus");
    expect(chorus.dataset.kind).toBe("applause");
    expect(chorus.querySelectorAll(".play-chorus-ring i")).toHaveLength(3);
    expect(root.querySelectorAll('.play-float[data-kind="applause"]')).toHaveLength(0);
    expect(one('[aria-live="polite"]').textContent).toBe("Chorus: 3 people, Applause");
    // The same kind rests a moment: a fourth applause does not start another chorus.
    const key = chorus;
    f.send("me", "applause");
    expect(root.querySelector(".play-chorus")).toBe(key);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(root.querySelector(".play-chorus")).toBeNull();
  });

  it("draws no marks under reduced motion but still names a chorus, and takes no pointer", () => {
    fx.level = "reduced";
    const f = fakeLive(people);
    act(() => render(<Air live={f.live} />, root));
    f.send("ben", "agree");
    expect(root.querySelector(".play-float")).toBeNull();
    f.send("asha", "agree");
    f.send("nova", "agree");
    expect(one<HTMLElement>(".play-chorus").dataset.still).toBe("");
    expect(one(".play-air").getAttribute("aria-hidden")).toBe("true");
  });
});

describe("waves", () => {
  it("shares a wave for a few seconds and then takes it down, keeping other extras", () => {
    const f = fakeLive(people);
    expect(sendWave(f.live, null)).toBe("You waved at everyone");
    const last = f.extras[f.extras.length - 1] as Record<string, { wave: { to: string | null } }>;
    expect(last[PLAY_KEY]?.wave.to).toBeNull();
    act(() => { vi.advanceTimersByTime(WAVE_MS + 10); });
    expect(f.extras[f.extras.length - 1]).toBeNull();
  });

  it("tells me who waved, lets me wave back once, and says hello to someone who comes in later", () => {
    const f = fakeLive(people);
    const r = fakeRoom([{ id: "ben", name: "Ben", hue: 2, live: { [PLAY_KEY]: { wave: { to: null, at: 1 } } } }]);
    act(() => render(<PlayTray live={f.live} room={r.room} me="me" />, root));
    // A wave already up when I came in is not announced.
    expect(root.querySelector(".play-note")).toBeNull();
    r.set([{ id: "ben", name: "Ben", hue: 2, live: { [PLAY_KEY]: { wave: { to: "me", at: 2 } } } }]);
    expect(one(".play-note-text").textContent).toBe("Ben waved at you");
    const back = one<HTMLButtonElement>(".play-note-act");
    expect(back.textContent).toBe("Wave back");
    act(() => { back.click(); });
    const sent = f.extras[f.extras.length - 1] as Record<string, { wave: { to: string } }>;
    expect(sent[PLAY_KEY]?.wave.to).toBe("ben");
    expect(one(".play-note-text").textContent).toBe("You waved at Ben");
    // Ben's answer reads as a wave back, with no button, so nobody waves for ever.
    r.set([{ id: "ben", name: "Ben", hue: 2, live: { [PLAY_KEY]: { wave: { to: "me", at: 3 } } } }]);
    const texts = () => [...root.querySelectorAll(".play-note-text")].map((e) => e.textContent);
    expect(texts()).toContain("You and Ben high-fived");
    expect([...root.querySelectorAll(".play-note-act")].map((b) => b.textContent)).not.toContain("Wave back");
    // Someone who arrives once I have settled gets a hello.
    act(() => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    r.set([{ id: "ben", name: "Ben", hue: 2 }, { id: "asha", name: "Asha", hue: 4 }]);
    expect(texts()).toContain("Asha is here");
    expect(root.querySelectorAll(".play-note").length).toBeLessThanOrEqual(3);
    // Notes go by themselves.
    for (let i = 0; i < 4; i++) act(() => { vi.advanceTimersByTime(WAVE_MS); });
    expect(root.querySelector(".play-note")).toBeNull();
  });

  it("ignores a wave meant for someone else", () => {
    const f = fakeLive(people);
    const r = fakeRoom([{ id: "ben", name: "Ben", hue: 2 }]);
    act(() => render(<PlayTray live={f.live} room={r.room} me="me" />, root));
    r.set([{ id: "ben", name: "Ben", hue: 2, live: { [PLAY_KEY]: { wave: { to: "asha", at: 9 } } } }]);
    expect(root.querySelector(".play-note")).toBeNull();
  });
});
