// @vitest-environment happy-dom
// Rewind a session (Labs) on the screen: from the More menu, a line of ticks puts this person's board back as it was, read
// only, and Back to now returns. Off by default: the menu offers no rewind.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_ID, newGame } from "../src/games";
import { MORE_SESSION, Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[] }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: (event: string, cb: (s: Record<string, unknown>) => void) => { if (event === "settings") fx.heard.push(cb); return () => {}; },
      ui: { setTitle: () => {} },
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
type Row = { id: string; value: unknown };
const ben = { id: "ben", name: "Ben" };
const cardRow = (id: string, text: string, at: number, who = by): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.heard = [];
  vi.restoreAllMocks();
});
// Cards on the board, not the copies a leaving card draws while it goes.
const texts = () => [...root.querySelectorAll("li.card .card-text")].map((p) => p.textContent);
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
/** The session's menu, and on to its second view when the row is not in the first. */
const openMenu = async () => {
  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
  if (!items().some((i) => i.textContent?.trim() === "Rewind the session")) await act(() => { items().find((i) => i.textContent?.trim() === MORE_SESSION)?.click(); });
};
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const t0 = Date.now() - 200_000;
const rows = (): Row[] => [
  cardRow("c1", "First thought", t0, ben),
  cardRow("c2", "Second thought", t0 + 60_000),
  cardRow("c3", "Late idea", t0 + 120_000, ben),
  { id: "v1", value: { t: "vote", card: "c1", by: ben, at: t0 + 130_000 } },
];
const range = () => root.querySelector<HTMLInputElement>(".rewind-range");
async function slide(to: number) {
  const r = range();
  if (!r) throw new Error("no line");
  r.value = String(to);
  await act(() => { r.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function openRewind() {
  await openMenu();
  await act(() => { items().find((i) => i.textContent?.trim() === "Rewind the session")?.click(); });
}

describe("rewind a session", () => {
  it("offers no rewind while the switch is off", async () => {
    await open({}, rows());
    await openMenu();
    expect(items().some((i) => i.textContent?.includes("Rewind"))).toBe(false);
  });

  it("opens at the first card, read only, and says so", async () => {
    await open({ labsRewind: true }, rows());
    expect(texts()).toHaveLength(3);
    await openRewind();
    expect(root.querySelector(".rewind-bar")).not.toBeNull();
    expect(root.querySelector("main")?.classList.contains("rewinding")).toBe(true);
    expect(texts()).toEqual(["First thought"]);
    expect(root.querySelector(".lane-add")).toBeNull();
    expect(said()).toBe("Looking back at the session. The board is read only until you go back to now.");
    expect(document.activeElement).toBe(range());
    expect(root.querySelectorAll(".rewind-tick")).toHaveLength(48);
  });

  it("leaves a game the room is in with the cards it has now", async () => {
    await open({ labsRewind: true, labsGames: true }, [...rows(), { id: GAME_ID, value: newGame("battle", ["c1", "c2", "c3"], by, Date.now()) }]);
    const duel = () => [...root.querySelectorAll(".game-stage .duel-card")].map((b) => b.getAttribute("aria-label"));
    const before = duel();
    expect(before).toHaveLength(2);
    await openRewind();
    expect(texts()).toEqual(["First thought"]);
    expect(duel()).toEqual(before);
  });

  it("puts the board back as it was at the moment on the line, in words too", async () => {
    await open({ labsRewind: true }, rows());
    await openRewind();
    await slide(t0 + 90_000);
    expect(texts()).toEqual(expect.arrayContaining(["First thought", "Second thought"]));
    expect(texts()).not.toContain("Late idea");
    expect(root.querySelector(".rewind-when")?.textContent).toBe("1 min in");
    expect(root.querySelector(".rewind-count")?.textContent).toBe("2 cards from 2 people");
    expect(range()?.getAttribute("aria-valuetext")).toBe("1 minute in. 2 cards from 2 people.");
  });

  it("goes back to now, with every card and the lanes to write in again", async () => {
    await open({ labsRewind: true }, rows());
    await openRewind();
    const back = [...root.querySelectorAll<HTMLElement>(".rewind-bar button")].find((b) => b.textContent === "Back to now");
    await act(() => { back?.click(); });
    expect(root.querySelector(".rewind-bar")).toBeNull();
    expect(texts()).toHaveLength(3);
    expect(root.querySelector(".lane-add")).not.toBeNull();
    expect(said()).toBe("Back to now.");
  });

  it("closes with Escape from the line", async () => {
    await open({ labsRewind: true }, rows());
    await openRewind();
    await act(() => { range()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".rewind-bar")).toBeNull();
  });

  it("plays the session forward a tick at a time under reduced motion, and pauses", async () => {
    await open({ labsRewind: true }, rows());
    await openRewind();
    expect(root.querySelector(".rewind-when")?.textContent).toBe("The start");
    const play = () => [...root.querySelectorAll<HTMLElement>(".rewind-bar button")].find((b) => b.textContent === "Play" || b.textContent === "Pause");
    await act(() => { play()?.click(); });
    expect(play()?.textContent).toBe("Pause");
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(root.querySelector(".rewind-when")?.textContent).not.toBe("The start");
    await act(() => { play()?.click(); });
    expect(play()?.textContent).toBe("Play");
  });

  it("offers no rewind with fewer than two cards", async () => {
    await open({ labsRewind: true }, [cardRow("c1", "Alone", t0)]);
    await openMenu();
    expect(items().some((i) => i.textContent?.includes("Rewind"))).toBe(false);
  });
});
