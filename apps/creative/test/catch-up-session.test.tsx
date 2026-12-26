// @vitest-environment happy-dom
// Catch up (Labs): opening a session you have been in before says what came in since, marks those cards and walks
// through them. Off by default, and with the switch off the board is exactly as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RULES_ID } from "../src/model";
import { Session } from "../src/Session";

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

const by = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const ben = { id: "ben", name: "Ben" };
const SINCE = 1000;
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 10 } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by: asha, at: SINCE + 5 } },
  { id: "c3", value: { t: "card", text: "Book club", lane: "ideas", by: ben, at: 20 } },
  { id: "v:c1:ben", value: { t: "vote", card: "c1", by: ben, at: SINCE + 9 } },
  { id: "v:c1:asha", value: { t: "vote", card: "c1", by: asha, at: SINCE + 7 } },
  { id: "v:c3:me", value: { t: "vote", card: "c3", by, at: SINCE + 8 } },
];

function fakeRoom(list: { id: string; value: unknown }[]) {
  const status: CollabStatus = "live";
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    remove(id: string) {
      const at = list.findIndex((row) => row.id === id);
      if (at >= 0) { list.splice(at, 1); for (const fn of listeners) fn(); }
    },
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const KEY = "creative.seen.k.x1";
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  localStorage.clear();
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
const line = () => root.querySelector<HTMLElement>(".catch-up");
const step = () => [...(line()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.getAttribute("aria-label") !== "Dismiss");
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;

describe("catching up on a session", () => {
  it("changes nothing while the switch is off", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({});
    expect(line()).toBeNull();
    expect(root.querySelector(".catch-mark")).toBeNull();
    expect(localStorage.getItem(KEY)).toBe(String(SINCE));
  });

  it("says nothing on a first visit, and remembers it", async () => {
    await open({ labsCatchUp: true });
    expect(line()).toBeNull();
    expect(Number(localStorage.getItem(KEY))).toBeGreaterThan(SINCE);
  });

  it("says what other people added since, marks those cards, and walks through them", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({ labsCatchUp: true });
    expect(line()?.getAttribute("aria-label")).toBe("Since you were here");
    expect(line()?.querySelector(".catch-text")?.textContent).toBe("Since you were here: 1 new card and 2 votes, from Ben and Asha.");
    expect(card("Hack week").querySelector(".catch-mark")?.textContent).toBe("2 new votes");
    expect(card("Customer day").querySelector(".catch-mark")?.textContent).toBe("New");
    expect(card("Book club").querySelector(".catch-mark")).toBeNull();
    expect(step()?.textContent).toBe("Show me");
    await act(() => { step()?.click(); });
    expect(card("Hack week").querySelector(".catch-mark")).toBeNull();
    expect(card("Hack week").querySelector(".catch-pulse")).not.toBeNull();
    expect(said()).toBe("1 of 2: Hack week");
    expect(step()?.textContent).toBe("Next (2 of 2)");
    await act(() => { step()?.click(); });
    expect(card("Customer day").querySelector(".catch-pulse")).not.toBeNull();
    expect(step()?.textContent).toBe("Done");
    await act(() => { step()?.click(); });
    expect(line()).toBeNull();
    expect(root.querySelector(".catch-mark")).toBeNull();
  });

  it("keeps a later update unread when a teammate removes the card just reviewed", async () => {
    localStorage.setItem(KEY, String(SINCE));
    const room = await open({ labsCatchUp: true });
    await act(() => { step()?.click(); });
    expect(said()).toBe("1 of 2: Hack week");
    await act(() => room.remove("c1"));
    expect(root.querySelector('[data-card="c1"]')).toBeNull();
    expect(card("Customer day").querySelector(".catch-mark")?.textContent).toBe("New");
    expect(step()?.textContent).toBe("Next (2 of 2)");
    await act(() => { step()?.click(); });
    expect(card("Customer day").querySelector(".catch-pulse")).not.toBeNull();
    expect(said()).toBe("2 of 2: Customer day");
    expect(step()?.textContent).toBe("Done");
    expect(room.update).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("can be dismissed at once", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({ labsCatchUp: true });
    await act(() => { line()?.querySelector<HTMLElement>('button[aria-label="Dismiss"]')?.click(); });
    expect(line()).toBeNull();
    expect(root.querySelector(".catch-mark")).toBeNull();
  });

  it("leaves the votes out while they are hidden", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({ labsCatchUp: true }, [{ id: RULES_ID, value: { t: "rules", votes: 3, hidden: true, by, at: 5 } }]);
    expect(line()?.querySelector(".catch-text")?.textContent).toBe("Since you were here: 1 new card, from Asha.");
    expect(card("Hack week").querySelector(".catch-mark")).toBeNull();
  });
});
