// @vitest-environment happy-dom
// The end of a session, on three people's own screens joined through the SDK's real rooms and live layer (live/crowd.ts): what
// was still going on when the host pressed End, what each person's recap then holds, and what a session that is over says the
// day after.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomOptions } from "@mini/sdk";
import { newBreakout } from "../src/breakout";
import { recapDay, roomOf, validItem, type Item } from "../src/model";
import { newRound } from "../src/round";
import { Session } from "../src/Session";
import { WRAP_UP_TITLE } from "../src/WrapUpDialog";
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
      collab: { scope: () => fx.scope?.(), onScope: () => () => {}, room: (name: string, options?: unknown) => fx.open?.(name, options) },
      settings: fx.settings, on: () => () => {}, ui: { setTitle: () => {} },
    },
  };
});

const amy: Who = { id: "amy", name: "Amy" }, bea: Who = { id: "bea", name: "Bea" }, cal: Who = { id: "cal", name: "Cal" };
interface Screen { who: Who; root: HTMLElement }
let c: Crowd, screens: Screen[] = [], session = "", n = 0;

beforeEach(() => {
  c = crowd();
  session = `ending-${++n}`;
  fx.scope = () => crowdScope(fx.who);
  fx.open = (name, options) => c.open(fx.who, name, options as CollabRoomOptions<unknown>);
  Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  vi.useRealTimers();
  for (const k of Object.keys(fx.settings)) delete fx.settings[k];
  for (const s of screens) await close(s);
  screens = [];
});

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
async function openAs(who: Who): Promise<Screen> {
  const root = document.body.appendChild(document.createElement("div"));
  fx.who = who;
  await act(async () => { render(<Session opening={{ session, title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
  const s = { who, root };
  screens.push(s);
  await vi.waitFor(() => expect(root.querySelector('section.lane[aria-label="Ideas"]')).toBeTruthy());
  return s;
}
async function close(s: Screen) {
  await act(() => render(null, s.root));
  s.root.remove();
}
const press = async (s: Screen, name: string) => {
  const b = [...s.root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === name);
  expect(b, `${s.who.name}: ${name}`).toBeTruthy();
  await act(() => { b?.click(); });
  await flush();
};
const end = async (s: Screen) => { await press(s, "End"); await press(s, "End session"); };
const cardsOf = (s: Screen) => [...s.root.querySelectorAll("section.lane .card .card-text")].map((x) => x.textContent?.trim()).sort();
const recapOn = (s: Screen) => s.root.querySelector(".recap-toggle .muted")?.textContent;
const wrapUp = (s: Screen) => s.root.querySelector<HTMLElement>(".mini-dialog.wrapup");
const write = async (who: Who, items: Record<string, unknown>) => {
  const room = await c.open<Item>(who, roomOf(session), { validate: validItem, presenceMs: 0 });
  for (const [id, value] of Object.entries(items)) await act(async () => { await room.update(id, value as Item); });
  await flush();
  room.close();
};
const card = (by: Who | null, text: string, at = Date.now()) => ({ t: "card", text, lane: "ideas", ...(by ? { by } : { anon: true }), at });

describe("the host ends the session while something is still on", () => {
  it("a writing round ends with it: everyone's cards are up, in every recap and in the wrap-up", async () => {
    fx.settings.labsRound = true;
    fx.settings.labsWrapUp = true;
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await press(a, "Start session");
    await write(amy, { round: newRound(10, amy, Date.now() - 1000) });
    await write(bea, { b1: card(bea, "Pairing day") });
    await write(cal, { k1: card(cal, "Demo Friday") });
    await vi.waitFor(() => expect(cardsOf(b)).toEqual(["Pairing day"]));
    expect(cardsOf(a)).toEqual([]);
    (document.activeElement as HTMLElement | null)?.blur();
    await end(a);
    for (const s of [a, b, k]) {
      await vi.waitFor(() => expect(cardsOf(s), s.who.name).toEqual(["Demo Friday", "Pairing day"]));
      expect(recapOn(s), s.who.name).toContain("2 cards");
      expect(s.root.querySelector(".round-bar"), s.who.name).toBeNull();
    }
    // The wrap-up waits for them too, also for the host, who had no card on their board when they pressed End.
    await vi.waitFor(() => expect(wrapUp(a)?.textContent).toContain(WRAP_UP_TITLE));
    expect(wrapUp(a)?.querySelectorAll(".wu-tile")).toHaveLength(2);
  });

  it("tables come back with it: nobody's recap has only their own table's cards", async () => {
    fx.settings.labsBreakout = true;
    const a = await openAs(amy), b = await openAs(bea), k = await openAs(cal);
    await press(a, "Start session");
    await write(amy, { breakout: newBreakout([{ id: "g0", name: "One", hue: 0, people: [bea] }, { id: "g1", name: "Two", hue: 1, people: [cal] }], 10, amy, Date.now() - 1000) });
    await write(bea, { b1: card(bea, "Pairing day") });
    await write(cal, { k1: card(cal, "Demo Friday") });
    await vi.waitFor(() => { expect(cardsOf(b)).toEqual(["Pairing day"]); expect(cardsOf(k)).toEqual(["Demo Friday"]); });
    await end(a);
    for (const s of [a, b, k]) {
      await vi.waitFor(() => expect(cardsOf(s), s.who.name).toEqual(["Demo Friday", "Pairing day"]));
      expect(recapOn(s), s.who.name).toContain("2 cards");
    }
  });

  it("someone who was offline and comes back after the end has their card in every recap, once", async () => {
    const a = await openAs(amy), k = await openAs(cal);
    await press(a, "Start session");
    await write(amy, { a1: card(amy, "Hack week") });
    c.drop(cal);
    await flush();
    const f = k.root.querySelector<HTMLTextAreaElement>('section.lane[aria-label="Ideas"] .lane-add textarea') as HTMLTextAreaElement;
    f.focus();
    await act(() => { f.value = "Demo Friday"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await end(a);
    await act(() => c.restore(cal));
    await flush();
    for (const s of [a, k]) {
      await vi.waitFor(() => expect(recapOn(s), s.who.name).toContain("2 cards"));
      expect(cardsOf(s)).toEqual(["Demo Friday", "Hack week"]);
    }
  });
});

describe("a session that was over before you came", () => {
  it("opens as its board: the wrap-up is not laid over it", async () => {
    fx.settings.labsWrapUp = true;
    const a = await openAs(amy);
    await press(a, "Start session");
    await write(amy, { a1: card(amy, "Hack week") });
    await end(a);
    const b = await openAs(bea);
    await vi.waitFor(() => expect(recapOn(b)).toContain("1 card"));
    await flush();
    expect(wrapUp(b)).toBeNull();
  });

  it("copies its summary with the day it was held, not the day it is copied", async () => {
    const then = Date.now(), copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    const a = await openAs(amy);
    await press(a, "Start session");
    await write(amy, { a1: card(amy, "Hack week", then) });
    await end(a);
    vi.spyOn(Date, "now").mockReturnValue(then + 3 * 86_400_000);
    try {
      await press(a, "Copy summary");
      expect(copied[0]).toContain(recapDay(then));
      expect(copied[0]).not.toContain(recapDay(then + 3 * 86_400_000));
    } finally { vi.mocked(Date.now).mockRestore(); }
  });
});

describe("cards with no name to them", () => {
  it("the wrap-up gives nobody away by who has no card, and does not say that the host made it alone", async () => {
    fx.settings.labsWrapUp = true;
    const a = await openAs(amy);
    await press(a, "Start session");
    await write(bea, { x1: card(null, "We are too slow") });
    await write(cal, { k1: card(cal, "Demo Friday"), "v:x1:bea": { t: "vote", card: "x1", by: bea, at: Date.now() } });
    (document.activeElement as HTMLElement | null)?.blur();
    await end(a);
    await vi.waitFor(() => expect(wrapUp(a)).toBeTruthy());
    const credits = wrapUp(a)?.querySelector('[aria-label="Credits"]');
    expect(credits?.querySelector("h3")?.textContent).toBe("Made together");
    expect([...(credits?.querySelectorAll(".wu-credit-words") ?? [])].map((x) => x.textContent)).toEqual(["AmyHosted the session", "Bea", "Cal"]);
    expect(wrapUp(a)?.querySelector(".wu-stats")?.textContent).not.toMatch(/person|people/);
  });
});
