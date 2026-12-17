// @vitest-environment happy-dom
// Light up (Labs): cards glow with their votes, carry their voters' faces, and the More menu can dim the cards without
// votes on this screen. Off by default, and with the switch off the board is exactly as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIM_LABEL, DIM_ON_SAID, heatOf, huesByName, mostVotes, stickersOf } from "../src/lightUp";
import { RULES_ID } from "../src/model";
import { Session } from "../src/Session";
import { requireFixture } from "./requireFixture";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

describe("the light", () => {
  it("is dark without votes and brightest for the most-voted card", () => {
    expect(heatOf(0, 5)).toBe(0);
    expect(heatOf(3, 0)).toBe(0);
    expect(heatOf(5, 5)).toBe(4);
    expect(heatOf(1, 8)).toBe(1);
    expect(heatOf(4, 8)).toBe(2);
    expect(heatOf(6, 8)).toBe(3);
    expect(heatOf(1, 1)).toBe(4);
    expect(heatOf(Number.NaN, 4)).toBe(0);
  });
  it("finds the most votes on the board", () => {
    expect(mostVotes([])).toBe(0);
    expect(mostVotes([{ cards: [{ votes: 2 }, { votes: 7 }] }, { cards: [{ votes: 3 }] }])).toBe(7);
  });
  it("gives each voter a face in their colour here, steady colours for others, and +N for the rest", () => {
    const hues = huesByName([{ name: "Asha", hue: 10 }, { name: " ", hue: 1 }]);
    expect(hues.get("Asha")).toBe(2);
    const { shown, more } = stickersOf("c1", ["Asha", "Ben Ode", "Cy", "Dee", ""], hues);
    expect(shown.map((s) => s.initials)).toEqual(["A", "BO", "C"]);
    expect(shown[0]?.hue).toBe(2);
    expect(more).toBe(1);
    for (const s of shown) { expect(s.tilt).toBeGreaterThanOrEqual(-8); expect(s.tilt).toBeLessThanOrEqual(8); expect(s.hue).toBeGreaterThanOrEqual(0); expect(s.hue).toBeLessThan(8); }
    // Steady: the same card and names give the same faces every time.
    expect(stickersOf("c1", ["Ben Ode"], new Map()).shown).toEqual(stickersOf("c1", ["Ben Ode"], new Map()).shown);
  });
});

const by = { id: "me", name: "Rico" };
const vote = (card: string, id: string, name: string, at: number) => ({ id: `v:${card}:${id}`, value: { t: "vote", card, by: { id, name }, at } });
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by, at: 2 } },
  { id: "c3", value: { t: "card", text: "Book club", lane: "ideas", by, at: 3 } },
  vote("c1", "asha", "Asha", 4), vote("c1", "ben", "Ben", 5), vote("c1", "cy", "Cy", 6), vote("c1", "dee", "Dee", 7),
  vote("c2", "asha", "Asha", 8),
];

function fakeRoom(list: { id: string; value: unknown }[]) {
  const status: CollabStatus = "live";
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event === "change") listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => {
      list = [...list.filter(e => e.id !== id), { id, value }];
      for (const cb of listeners) cb();
    }),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, extra: { id: string; value: unknown }[] = []) {
  fx.settings = settings;
  const room = fakeRoom([...entries(), ...extra]);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text) as HTMLElement;
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')];

describe("on the board", () => {
  it("changes nothing while the switch is off", async () => {
    await open({});
    expect(card("Hack week").hasAttribute("data-heat")).toBe(false);
    expect(root.querySelector(".vote-stickers")).toBeNull();
    expect(root.querySelector(".lanes")?.classList.contains("lit")).toBe(false);
  });

  it("lights each card against the most-voted one, with its voters' faces on the edge", async () => {
    await open({ labsLightUp: true });
    expect(root.querySelector(".lanes")?.classList.contains("lit")).toBe(true);
    expect(card("Hack week").dataset.heat).toBe("4");
    expect(card("Customer day").dataset.heat).toBe("1");
    expect(card("Book club").dataset.heat).toBe("0");
    const faces = card("Hack week").querySelector(".vote-stickers");
    expect(faces?.getAttribute("aria-hidden")).toBe("true");
    expect([...(faces?.querySelectorAll(".vote-sticker") ?? [])].map((s) => s.textContent)).toEqual(["A", "B", "C", "+1"]);
    expect(card("Book club").querySelector(".vote-stickers")).toBeNull();
    // The count is still said in words on the button.
    expect(card("Hack week").querySelector(".vote")?.getAttribute("aria-label")).toContain("4 votes");
  });

  it("dims the cards without votes on this screen from the More menu, and says so", async () => {
    await open({ labsLightUp: true });
    const more = root.querySelector<HTMLElement>('button[aria-label="More"]');
    await act(() => { more?.click(); });
    const row = items().find((i) => i.textContent?.trim() === DIM_LABEL);
    expect(row).toBeTruthy();
    await act(() => { row?.click(); });
    expect(root.querySelector(".lanes")?.classList.contains("dim-cold")).toBe(true);
    expect(root.querySelector('main > span.sr-only[role="status"]')?.textContent).toBe(DIM_ON_SAID);
    await act(() => { more?.click(); });
    await act(() => { items().find((i) => i.textContent?.trim() === DIM_LABEL)?.click(); });
    expect(root.querySelector(".lanes")?.classList.contains("dim-cold")).toBe(false);
  });

  it("stays dark while the votes are hidden, so no glow or face tells what the counts hide", async () => {
    await open({ labsLightUp: true }, [{ id: RULES_ID, value: { t: "rules", votes: 3, hidden: true, by, at: 9 } }]);
    expect(root.querySelector(".lanes")?.classList.contains("lit")).toBe(false);
    expect(card("Hack week").hasAttribute("data-heat")).toBe(false);
    expect(root.querySelector(".vote-stickers")).toBeNull();
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes(DIM_LABEL))).toBe(false);
  });

  it("does not cast a vote during composition, even if only the IME key code is set", async () => {
    const room = await open({ labsLightUp: true });
    const target = card("Book club");
    target.focus();
    const composing = new KeyboardEvent("keydown", { key: "v", keyCode: 229, bubbles: true, cancelable: true });
    await act(() => { target.dispatchEvent(composing); });
    expect(room.update).not.toHaveBeenCalled();
    expect(composing.defaultPrevented).toBe(false);
    expect(target.dataset.heat).toBe("0");
    await act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "v", bubbles: true })); });
    expect(room.update).toHaveBeenCalledTimes(1);
    expect(target.dataset.heat).toBe("1");
    expect(target.querySelector(".vote-sticker")?.textContent).toBe("R");
  });

  it("announces a hidden vote without a count, then lights the votes when shown", async () => {
    const room = await open({ labsLightUp: true }, [{ id: RULES_ID, value: { t: "rules", votes: 3, hidden: true, by, at: 9 } }]);
    const target = card("Customer day");
    target.focus();
    await act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "v", bubbles: true })); });
    expect(target.querySelector(".vote")?.textContent).toBe("Voted");
    expect(root.querySelector("[data-heat], .vote-stickers, .card-flick")).toBeNull();
    expect(root.querySelector('main > span.sr-only[role="status"]')?.textContent).toBe("Voted for Customer day, votes hidden");
    const show = requireFixture([...root.querySelectorAll<HTMLButtonElement>(".vote-meter button")].find(b => b.textContent?.trim() === "Show votes"), "Show votes");
    await act(() => { show.click(); });
    expect(room.update).toHaveBeenCalledWith(RULES_ID, expect.objectContaining({ hidden: false, votes: 3 }));
    expect(target.dataset.heat).toBe("2");
    expect(target.querySelector(".vote")?.getAttribute("aria-label")).toContain("2 votes");
    expect([...target.querySelectorAll(".vote-sticker")].map(s => s.textContent)).toEqual(["A", "R"]);
  });

  it("offers no dimming while the switch is off", async () => {
    await open({});
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes(DIM_LABEL))).toBe(false);
  });
});
