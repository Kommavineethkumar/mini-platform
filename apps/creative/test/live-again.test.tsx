// @vitest-environment happy-dom
// A session that goes live a second time: who held the floor, the host being followed and how far the plan was belong to the time
// before. Two people on their own screens, over the SDK's real rooms and live layer and a pretend portal (live/crowd.ts).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCollabRoom, type CollabDriverContext, type CollabRoomOptions } from "@mini/sdk";
import { FLOOR_ID, giving } from "../src/floor";
import { BREAKOUT_ID, newBreakout, TABLES } from "../src/breakout";
import { goTo, newPlan, PLAN_ID, usualSteps } from "../src/hostPlan";
import { LEAD_ID, leading } from "../src/lead";
import { newRound, ROUND_ID } from "../src/round";
import { Session } from "../src/Session";
import { crowd, crowdScope, type Crowd, type Who } from "./live/crowd";

const fx = vi.hoisted(() => ({
  who: { id: "amy", name: "Amy" } as { id: string; name: string },
  open: undefined as undefined | ((name: string, options?: unknown) => Promise<unknown>),
  scope: undefined as undefined | (() => unknown),
  settings: {} as Record<string, unknown>,
}));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => fx.scope?.(),
        onScope: () => () => {},
        // The room opens as whoever's screen is being drawn: each screen below is drawn with its own person set.
        room: (name: string, options?: unknown) => {
          if (!fx.open) throw new Error("no crowd");
          return fx.open(name, options);
        },
      },
      settings: fx.settings, on: () => () => {}, ui: { setTitle: () => {} },
    },
  };
});

const amy: Who = { id: "amy", name: "Amy" };
const bea: Who = { id: "bea", name: "Bea" };
const OPENING = { session: "offsite", title: "Offsite ideas", kind: "brainstorm" as const };

interface Screen { who: Who; root: HTMLElement }
let c: Crowd;
let screens: Screen[] = [];

beforeEach(() => {
  c = crowd();
  fx.scope = () => crowdScope(fx.who);
  fx.open = (name, options) => c.open(fx.who, name, options as CollabRoomOptions<unknown>);
  Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  for (const k of Object.keys(fx.settings)) delete fx.settings[k];
  for (const s of screens) { await act(() => render(null, s.root)); s.root.remove(); }
  screens = [];
  for (const n of document.body.querySelectorAll("[role=menu], [role=dialog]")) n.remove();
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

/** Open the session on `who`'s own screen. */
async function openAs(who: Who): Promise<Screen> {
  const root = document.body.appendChild(document.createElement("div"));
  root.dataset.who = who.id;
  fx.who = who;
  await act(async () => { render(<Session opening={OPENING} onBack={() => {}} />, root); });
  await flush();
  const s = { who, root };
  screens.push(s);
  await vi.waitFor(() => expect(lane(s, "Ideas")).toBeTruthy());
  return s;
}
const lane = (s: Screen, title: string) => s.root.querySelector<HTMLElement>(`section.lane[aria-label="${title}"]`);
const buttonNamed = (s: Screen, name: string) => [...s.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const click = async (el: Element | null | undefined) => {
  expect(el, "something to press").toBeTruthy();
  await act(() => { (el as HTMLElement).click(); });
  await flush();
};

describe("a session that goes live again", () => {
  it("starts with the floor free, nobody led and its plan at the beginning, on every screen", async () => {
    Object.assign(fx.settings, { labsGiveFloor: true, labsFollowHost: true, labsHostPlan: true });
    const a = await openAs(amy), b = await openAs(bea);
    await click(buttonNamed(a, "Start session"));
    const room = await c.open(amy, "s.offsite"), at = Date.now();
    await act(async () => {
      await room.update(FLOOR_ID, giving(bea, true, amy, at));
      await room.update(LEAD_ID, leading(null, true, amy, at));
      await room.update(PLAN_ID, goTo(newPlan(usualSteps("brainstorm"), amy, at), 1, amy, at));
    });
    await flush();
    for (const s of [a, b]) await vi.waitFor(() => expect(s.root.querySelector(".floor-bar"), s.who.name).toBeTruthy());
    expect(b.root.querySelector(".lead-row.follower")).toBeTruthy();
    expect([...b.root.querySelectorAll<HTMLElement>(".plan-stone")].map((x) => x.dataset.state)).toContain("now");

    await click(buttonNamed(a, "End"));
    const sure = buttonNamed(a, "End session") ?? [...document.body.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((x) => x.textContent?.trim() === "End session");
    if (sure) await click(sure);
    await vi.waitFor(() => expect(b.root.querySelector(".floor-bar")).toBeNull());
    const again = await vi.waitFor(() => { const x = [...a.root.querySelectorAll<HTMLButtonElement>("button")].find((y) => /^Start/.test(y.textContent?.trim() ?? "")); expect(x).toBeTruthy(); return x; });
    await click(again);
    await vi.waitFor(() => expect(buttonNamed(a, "End")).toBeTruthy());
    for (const s of [a, b]) {
      await vi.waitFor(() => expect(s.root.querySelector(".floor-row"), s.who.name).toBeTruthy());
      expect(s.root.querySelector(".floor-bar"), s.who.name).toBeNull();
      expect(s.root.querySelector(".lane.called"), s.who.name).toBeNull();
      const stones = [...s.root.querySelectorAll<HTMLElement>(".plan-stone")].map((x) => x.dataset.state);
      expect(stones, s.who.name).toHaveLength(3);
      expect(stones, s.who.name).not.toContain("now");
    }
    expect(b.root.querySelector(".lead-row.follower")).toBeNull();
    expect(buttonNamed(a, "Give the floor")).toBeTruthy();
    room.close();
  });
});

describe("two people who end the same thing at the same moment", () => {
  it.each([["a writing round", "Finish now", ".round-bar"], ["the group tables", "Bring everyone back", ".bo-bar"]])("%s ends, and neither is told that it did not", async (_what, name, bar) => {
    Object.assign(fx.settings, { labsRound: true, labsBreakout: true });
    const a = await openAs(amy);
    // Bea's line takes a moment, both ways, once `slow` is set: her press leaves before she hears of Amy's.
    let slow: Promise<void> | null = null;
    fx.open = (name, options) => createCollabRoom(c.host(bea), name, { ...(options as CollabRoomOptions<unknown>), driver: (ctx: CollabDriverContext) => {
      const d = c.driverFor(bea)(ctx);
      return { ...d, send: async (ops) => { await slow; return d.send(ops); }, listen: (cb) => d.listen((m) => { if (slow) void slow.then(() => setTimeout(() => cb(m), 5)); else cb(m); }) };
    } });
    const b = await openAs(bea);
    const room = await c.open(amy, "s.offsite"), at = Date.now() - 5000;
    const groups = TABLES.slice(0, 2).map((t, i) => ({ id: `g${i}`, name: t.name, hue: t.hue, people: [i === 0 ? amy : bea] }));
    await act(async () => { await (bar === ".round-bar" ? room.update(ROUND_ID, newRound(3, amy, at)) : room.update(BREAKOUT_ID, newBreakout(groups, 5, amy, at))); });
    await flush();
    const press = [a, b].map((s) => { const x = buttonNamed(s, name); expect(x, s.who.name).toBeTruthy(); return x as HTMLElement; });
    let arrives = () => {};
    slow = new Promise((r) => { arrives = r; });
    await act(() => { for (const x of press) x.click(); });
    await flush();
    await act(async () => { arrives(); slow = null; await new Promise((r) => setTimeout(r, 30)); });
    for (const s of [a, b]) {
      await vi.waitFor(() => expect(buttonNamed(s, name), s.who.name).toBeUndefined());
      expect(s.root.textContent, s.who.name).not.toMatch(/Not saved|not changed|did not change|was not/);
    }
    room.close();
  });
});
