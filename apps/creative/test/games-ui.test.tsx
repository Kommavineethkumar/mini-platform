// @vitest-environment happy-dom
// Game modes (Labs) on the screen: the More menu starts an idea battle, a bracket or a hot seat over the session's cards;
// the stage puts two cards face to face (or one card in the hot seat), a pick or a build is written as its own entry and
// never as a vote, and whoever runs the session moves the game on. Off by default: no stage and no menu row.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_ID, newGame, pickId } from "../src/games";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[], presence: [] as unknown[] }));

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
    entries: () => [...list], arrangement: () => ({}), presence: () => fx.presence, setPresence: vi.fn(), arrange: async () => {},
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
  fx.presence = [];
  vi.restoreAllMocks();
});
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}

const four = (): Row[] => [
  cardRow("c1", "Bike to work week", 10, ben), cardRow("c2", "Lunch roulette", 20), cardRow("c3", "Plant swap", 30, ben), cardRow("c4", "Quiet Fridays", 40),
];
const faces = () => [...root.querySelectorAll<HTMLButtonElement>(".game-stage .duel-card")];

describe("game modes", () => {
  it("show nothing and offer no game while the switch is off", async () => {
    const now = Date.now();
    await open({}, [...four(), { id: GAME_ID, value: newGame("battle", ["c1", "c2", "c3", "c4"], by, now) }]);
    expect(root.querySelector(".game-stage")).toBeNull();
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes("Play a game"))).toBe(false);
  });

  it("start a bracket from the More menu with the session's cards, clearing an old game's picks", async () => {
    const room = await open({ labsGames: true }, [...four(), { id: "gp:5:0:ben", value: { t: "pick", game: 5, step: 0, card: "c1", by: ben, at: 6 } }]);
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    await act(() => { items().find((i) => i.textContent?.trim() === "Play a game")?.click(); });
    const sheet = document.body.querySelector(".game-sheet");
    expect(sheet?.textContent).toContain("Picks are never votes");
    await act(() => { sheet?.querySelector<HTMLElement>('[data-mode="bracket"]')?.click(); });
    expect(sheet?.querySelector(".game-what")?.textContent).toBe("4 cards will play.");
    const start = [...(sheet?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === "Start bracket");
    await act(() => { start?.click(); });
    const ops = (room.batch.mock.calls as unknown as unknown[][]).at(-1)?.[0] as { op: string; id: string; value?: { t: string; mode: string; cards: string[] } }[];
    expect(ops.find((o) => o.id === GAME_ID)?.value).toMatchObject({ t: "game", mode: "bracket", cards: expect.arrayContaining(["c1", "c2", "c3", "c4"]) });
    expect(ops).toContainEqual({ op: "del", id: "gp:5:0:ben" });
  });

  it("put two cards face to face, and a pick is its own entry, never a vote", async () => {
    const now = Date.now();
    const g = newGame("bracket", ["c1", "c2", "c3", "c4"], by, now);
    const room = await open({ labsGames: true }, [...four(), { id: GAME_ID, value: g }]);
    expect(root.querySelector(".game-stage")?.getAttribute("aria-label")).toBe("Bracket");
    expect(root.querySelector<HTMLElement>('.game-bracket[aria-label="The bracket"]')?.tabIndex).toBe(0);
    expect(faces().map((f) => f.querySelector(".face-text")?.textContent)).toEqual(["Bike to work week", "Quiet Fridays"]);
    await act(() => { faces()[1]?.click(); });
    expect(room.update).toHaveBeenCalledWith(pickId(now, 0, "me"), expect.objectContaining({ t: "pick", card: "c4", step: 0 }));
    expect((room.update.mock.calls as unknown as [string][]).some(([id]) => id.startsWith("v"))).toBe(false);
  });

  it("let whoever runs the session close a match, sending the most picked card through", async () => {
    const now = Date.now();
    const g = newGame("bracket", ["c1", "c2", "c3", "c4"], by, now);
    const room = await open({ labsGames: true }, [
      ...four(), { id: GAME_ID, value: g },
      { id: pickId(now, 0, "ben"), value: { t: "pick", game: now, step: 0, card: "c4", by: ben, at: now + 10 } },
    ]);
    const close = [...root.querySelectorAll<HTMLElement>(".game-stage button")].find((b) => b.textContent === "Close this match");
    await act(() => { close?.click(); });
    expect(room.update).toHaveBeenCalledWith(GAME_ID, expect.objectContaining({ step: 1, won: ["c4"] }));
  });

  it("go on once everyone who can pick has, and wait for nobody who can only look", async () => {
    const now = Date.now(), g = newGame("bracket", ["c1", "c2", "c3", "c4"], by, now - 5000);
    fx.presence = [{ id: "ben", name: "Ben", role: "member", hue: 1 }, { id: "vera", name: "Vera", role: "viewer", hue: 2 }];
    const pick = (who: typeof by) => ({ id: pickId(g.starts, 0, who.id), value: { t: "pick", game: g.starts, step: 0, card: "c4", by: who, at: now - 3000 } });
    const room = await open({ labsGames: true }, [...four(), { id: GAME_ID, value: g }, pick(by), pick(ben)]);
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(room.update).toHaveBeenCalledWith(GAME_ID, expect.objectContaining({ step: 1, won: ["c4"] }));
  });

  it("give the hot seat's card a minute of builds from everyone", async () => {
    const now = Date.now();
    const g = newGame("hotseat", ["c1", "c2"], by, now);
    const room = await open({ labsGames: true }, [...four(), { id: GAME_ID, value: g },
      { id: `gb:${now}:a`, value: { t: "build", game: now, card: "c1", text: "And a leaderboard", by: ben, at: now + 5 } }]);
    expect(root.querySelector(".seat-text")?.textContent).toBe("Bike to work week");
    expect(root.querySelector(".seat-who")?.textContent).toBe("Ben's card is in the hot seat");
    expect([...root.querySelectorAll(".seat-build .build-text")].map((b) => b.textContent)).toEqual(["And a leaderboard"]);
    const input = root.querySelector<HTMLInputElement>(".seat-add input");
    await act(() => { if (input) { input.value = "Free breakfast at the finish"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
    await act(() => { root.querySelector<HTMLFormElement>(".seat-add")?.requestSubmit(); });
    const sent = room.update.mock.calls.at(-1) as unknown as [string, { t: string; card: string; text: string }];
    expect(sent[0].startsWith(`gb:${now}:`)).toBe(true);
    expect(sent[1]).toMatchObject({ t: "build", card: "c1", text: "Free breakfast at the finish" });
  });

  it("keep what someone was writing when the hot seat moves on, for the card it was written for", async () => {
    const now = Date.now();
    const list = [...four(), { id: GAME_ID, value: newGame("hotseat", ["c1", "c2"], ben, now) as unknown }];
    const room = await open({ labsGames: true }, list);
    const input = root.querySelector<HTMLInputElement>(".seat-add input");
    input?.focus();
    await act(() => { if (input) { input.value = "Free breakfast at the fin"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
    const move = async (to: Record<string, unknown>) => {
      const row = list.at(-1);
      if (row) row.value = { ...(row.value as object), ...to };
      await act(() => { room.change(); });
    };
    await move({ step: 1, won: [""], stepAt: now + 60_000 });
    expect(root.querySelector(".seat-text")?.textContent).not.toBe("Bike to work week");
    // The same field, the same words and the keyboard still in it.
    expect(root.querySelector(".seat-add input")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input?.value).toBe("Free breakfast at the fin");
    expect(root.querySelector(".game-stage")?.textContent).toContain("Time was up. This still goes to “Bike to work week”.");
    // Also once every seat is done, and after the game was made smaller for a moment.
    await move({ step: 2, won: ["", ""], stepAt: now + 120_000 });
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="Make the game smaller"]')?.click(); });
    await act(() => { [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Back to the game")?.click(); });
    expect(root.querySelector<HTMLInputElement>(".seat-add input")?.value).toBe("Free breakfast at the fin");
    await act(() => { root.querySelector<HTMLFormElement>(".seat-add")?.requestSubmit(); });
    const sent = room.update.mock.calls.at(-1) as unknown as [string, unknown];
    expect(sent[1]).toMatchObject({ t: "build", card: "c1", text: "Free breakfast at the fin" });
    expect(root.querySelector(".seat-add")).toBeNull();
  });
});
