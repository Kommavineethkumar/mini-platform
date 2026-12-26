// @vitest-environment happy-dom
// Parking lot (Labs) on the screen: a card's menu parks it as a numbered ticket under the lanes, Bring back and Surprise me
// return tickets to their lanes, and the lot opens in a session's last minutes. Off by default: nothing is parked.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { parkId } from "../src/park";
import { stackId } from "../src/model";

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
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;

async function open(settings: Record<string, unknown>, list: Row[], ends?: number) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  const opening = ends === undefined ? { session: "x1", title: "Offsite ideas", kind: "brainstorm" as const } : { session: "x1", title: "Offsite ideas", kind: "brainstorm" as const, starts: ends - 60 * 60_000, ends };
  await act(async () => { render(<Session opening={opening} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const t0 = Date.now() - 200_000;
const rows = (): Row[] => [
  cardRow("c1", "Weekly demo", t0, ben),
  cardRow("c2", "Team lunch", t0 + 60_000),
  cardRow("c3", "Office plants", t0 + 120_000, ben),
];
const parked = (card: string, at: number, who = by): Row => ({ id: parkId(card), value: { t: "park", card, by: who, at } });
const named = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === name);
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const lot = () => root.querySelector<HTMLElement>(".park-lot");
const toggle = () => root.querySelector<HTMLButtonElement>(".park-toggle");
const tickets = () => [...root.querySelectorAll(".park-ticket")].map((t) => `${t.querySelector(".park-no")?.textContent} ${t.querySelector(".park-text")?.textContent}`);

describe("parking lot", () => {
  it("changes nothing while the switch is off, even with cards parked", async () => {
    await open({}, [...rows(), parked("c1", t0 + 130_000)]);
    expect(texts()).toHaveLength(3);
    expect(lot()).toBeNull();
    await click(named("More for Weekly demo"));
    expect(items().some((i) => i.textContent?.includes("Park"))).toBe(false);
  });

  it("parks a card from its menu and says so", async () => {
    const room = await open({ labsPark: true }, rows());
    expect(lot()).toBeNull();
    await click(named("More for Team lunch"));
    await click(items().find((i) => i.textContent?.trim() === "Park for later"));
    expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: parkId("c2"), value: expect.objectContaining({ t: "park", card: "c2", by }) }]);
    await act(async () => { await Promise.resolve(); });
    expect(said()).toBe("Parked: Team lunch. 1 card parked.");
  });

  it("keeps a parked card off the board as a numbered ticket, and brings it back", async () => {
    const room = await open({ labsPark: true }, [...rows(), parked("c3", t0 + 130_000), parked("c1", t0 + 140_000, ben)]);
    expect(texts()).toEqual(["Team lunch"]);
    expect(toggle()?.textContent).toContain("2 cards parked");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    await click(toggle());
    expect(tickets()).toEqual(["No. 01 Office plants", "No. 02 Weekly demo"]);
    expect(root.querySelector(".park-ticket .park-by")?.textContent).toBe("By Ben · Parked by Rico");
    await click(named("Bring back No. 02"));
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: parkId("c1") }]);
    await act(async () => { await Promise.resolve(); });
    expect(said()).toBe("No. 02 is back in Ideas: Weekly demo.");
  });

  it("brings one back at random with Surprise me", async () => {
    const room = await open({ labsPark: true }, [...rows(), parked("c3", t0 + 130_000), parked("c1", t0 + 140_000)]);
    await click(toggle());
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    await click([...root.querySelectorAll<HTMLElement>(".park-lot button")].find((b) => b.textContent === "Surprise me"));
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: parkId("c3") }]);
  });

  it("parks a whole stack from its top card", async () => {
    const stack: Row = { id: stackId("c2"), value: { t: "stack", card: "c2", onto: "c1", by, at: t0 + 125_000 } };
    const room = await open({ labsPark: true, labsStacks: true }, [...rows(), stack]);
    await click(named("More for Weekly demo"));
    await click(items().find((i) => i.textContent?.trim() === "More for this card"));
    await click(items().find((i) => i.textContent?.trim() === "Park the stack for later"));
    expect(room.batch).toHaveBeenCalledWith([
      { op: "set", id: parkId("c1"), value: expect.objectContaining({ t: "park", card: "c1" }) },
      { op: "set", id: parkId("c2"), value: expect.objectContaining({ t: "park", card: "c2" }) },
    ]);
  });

  it("opens in a session's last minutes and says what is still parked", async () => {
    await open({ labsPark: true }, [...rows(), parked("c1", t0 + 130_000)], Date.now() + 3 * 60_000);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".park-call")?.textContent).toBe("The session ends soon. 1 card is still parked.");
    expect(tickets()).toEqual(["No. 01 Weekly demo"]);
  });

  it("offers no parking and no Bring back on a board that is read only", async () => {
    fx.settings = { labsPark: true };
    const room = fakeRoom([...rows(), parked("c1", t0 + 130_000)]);
    room.readOnly = true;
    fx.room = room;
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await click(toggle());
    expect(tickets()).toEqual(["No. 01 Weekly demo"]);
    expect(named("Bring back No. 01")).toBeUndefined();
  });
});
