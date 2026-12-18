// @vitest-environment happy-dom
// Playful sessions, part two (Labs, PlayMore.tsx): Say puts writing dots and then a short note on the card I am on, a
// peer's note shows on theirs and goes by itself, and the board celebrates a group moment once, never one it opened with.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSession } from "@mini/sdk";
import { SAY_KEY, SAY_MS } from "../src/play";
import type { PlayRoom } from "../src/PlayLayer";
import { openSay, PlayMoments, PlaySayBox, PlaySays } from "../src/PlayMore";

const fx = vi.hoisted(() => ({ level: "full" as "full" | "reduced" | "off" }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => fx.level }));

function fakeLive(focus: string | null) {
  const extras: unknown[] = [];
  const session = {
    snapshot: () => ({ people: [{ id: "me", me: true, focus }], bursts: [] }),
    subscribe: () => () => {},
    setLive: (x: unknown) => { extras.push(x); },
  };
  return { live: session as unknown as LiveSession, extras, last: () => extras[extras.length - 1] as Record<string, unknown> | null };
}

function fakeRoom() {
  const subs = new Set<() => void>();
  let list: ReturnType<PlayRoom["presence"]> = [];
  const room: PlayRoom = { presence: () => list, subscribe: (_t, cb) => { subs.add(cb); return () => { subs.delete(cb); }; } };
  const set = (next: { id: string; name: string; hue: number; live?: Record<string, unknown> }[]) => {
    list = next.map((p) => ({ ...p, session: `s-${p.id}` })) as ReturnType<PlayRoom["presence"]>;
    act(() => { for (const f of subs) f(); });
  };
  return { room, set };
}

let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(1_700_000_000_000);
  fx.level = "full";
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

function one<T extends Element = HTMLElement>(sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches ${sel}`);
  return el;
}

function Board({ live, room }: { live: LiveSession; room: PlayRoom }) {
  const host = { current: null as HTMLDivElement | null };
  return (
    <>
      <div class="lanes" ref={(el) => { host.current = el; }}>
        <article data-card="c1">One</article>
        <PlaySays live={live} room={room} me="me" host={host} />
      </div>
      <PlaySayBox live={live} />
    </>
  );
}

const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("saying something at a card", () => {
  it("shows writing dots while I write, then my note on my card, and takes both down", () => {
    const f = fakeLive("c1");
    const r = fakeRoom();
    act(() => render(<Board live={f.live} room={r.room} />, root));
    expect(root.querySelector(".play-saybox")).toBeNull();
    act(() => openSay(f.live));
    const field = one<HTMLInputElement>(".play-saybox-field");
    expect(document.activeElement).toBe(field);
    expect(one<HTMLButtonElement>(".play-saybox-send").disabled).toBe(true);
    type(field, "Love");
    expect(f.last()?.[SAY_KEY]).toMatchObject({ text: null, card: "c1" });
    act(() => { vi.advanceTimersByTime(10); });
    type(field, "Love this one");
    act(() => { one<HTMLFormElement>(".play-saybox").requestSubmit(); });
    expect(f.last()?.[SAY_KEY]).toMatchObject({ text: "Love this one", card: "c1" });
    expect(root.querySelector(".play-saybox")).toBeNull();
    expect(one(".play-say .play-say-text").textContent).toBe("Love this one");
    act(() => { vi.advanceTimersByTime(SAY_MS + 50); });
    expect(f.last()).toBeNull();
    expect(root.querySelector(".play-say")).toBeNull();
  });

  it("takes the dots down when I close the field with Escape", () => {
    const f = fakeLive(null);
    const r = fakeRoom();
    act(() => render(<Board live={f.live} room={r.room} />, root));
    act(() => openSay(f.live));
    const field = one<HTMLInputElement>(".play-saybox-field");
    type(field, "hm");
    expect(f.last()?.[SAY_KEY]).toMatchObject({ text: null, card: null });
    act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".play-saybox")).toBeNull();
    expect(f.last()).toBeNull();
  });

  it("shows a peer's dots and note in their colour, says the note once, and lets it go", () => {
    const f = fakeLive(null);
    const r = fakeRoom();
    act(() => render(<Board live={f.live} room={r.room} />, root));
    r.set([{ id: "ben", name: "Ben", hue: 3, live: { [SAY_KEY]: { text: null, card: "c1", at: 5 } } }]);
    expect(root.querySelectorAll(".play-say[data-typing] .play-dots i")).toHaveLength(3);
    r.set([{ id: "ben", name: "Ben", hue: 3, live: { [SAY_KEY]: { text: "Ship it", card: "c1", at: 6 } } }]);
    const say = one(".play-say");
    expect(say.dataset.peerHue).toBeDefined();
    expect(say.textContent).toBe("BenShip it");
    expect(one('[aria-live="polite"]').textContent).toBe("Ben says: Ship it");
    act(() => { vi.advanceTimersByTime(SAY_MS + 100); });
    expect(root.querySelector(".play-say")).toBeNull();
  });
});

describe("group moments", () => {
  const card = (id: string, by: string) => ({ id, value: { t: "card", by: { id: by, name: by } } });
  it("celebrates once when the board reaches a moment, never for what it opened with", () => {
    const here = ["me", "ben"];
    const hues = [null, 2];
    const view = (entries: { value: unknown }[], ready = true) =>
      act(() => render(<PlayMoments entries={entries} cards={entries.length} here={here} hues={hues} veiled={false} ready={ready} />, root));
    view([], false);
    view([card("a", "me")]);
    expect(root.querySelector(".play-moment")).toBeNull();
    view([card("a", "me"), card("b", "ben")]);
    expect(one(".play-moment-line").textContent).toBe("✦You've both added a card");
    expect(root.querySelectorAll(".play-bits i")).toHaveLength(18);
    expect(one('[aria-live="polite"]').textContent).toBe("You've both added a card");
    act(() => { vi.advanceTimersByTime(4000); });
    expect(root.querySelector(".play-moment")).toBeNull();
    view([card("a", "me"), card("b", "ben"), card("c", "ben")]);
    expect(root.querySelector(".play-moment")).toBeNull();
  });

  it("is a still line under reduced motion", () => {
    fx.level = "reduced";
    const here = ["me", "ben"];
    const view = (entries: { value: unknown }[]) =>
      act(() => render(<PlayMoments entries={entries} cards={entries.length} here={here} hues={[null, 1]} veiled={false} ready />, root));
    view([card("a", "me")]);
    view([card("a", "me"), card("b", "ben")]);
    expect(one<HTMLElement>(".play-moment").dataset.still).toBe("");
    expect(root.querySelector(".play-bits")).toBeNull();
  });
});
