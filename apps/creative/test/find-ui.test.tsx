// @vitest-environment happy-dom
// Find on the board (Labs) on the screen: Mod+F opens a bar over the board; the cards that match are marked and the rest
// step back, each lane's heading counts its matches, Enter walks through them, a name offers that person, and Escape
// leaves the keyboard on the card. Off by default: no bar, no menu row, and Mod+F is left alone.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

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
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const field = () => root.querySelector<HTMLInputElement>(".session-find input");
const marked = () => [...root.querySelectorAll<HTMLElement>("[data-card][data-find]")].map((c) => `${c.dataset.card}:${c.dataset.find}`);

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const rows = (): Row[] => [
  cardRow("c1", "Price the plan", 1),
  cardRow("c2", "Ben's pricing idea", 2, ben),
  cardRow("c3", "A demo every week", 3),
  { id: "c4", value: { t: "card", text: "Pricing page", lane: "shortlist", by, at: 4 } },
];
const press = (key: string, more: KeyboardEventInit = {}) => act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true, ...more })); });
const type = async (text: string) => {
  const input = field();
  if (!input) throw new Error("no find field");
  await act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const key = (key: string, more: KeyboardEventInit = {}) => act(() => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });

describe("find on the board", () => {
  it("is not there while the switch is off", async () => {
    await open({}, rows());
    await press("f");
    expect(root.querySelector(".session-find")).toBeNull();
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes("Find on the board"))).toBe(false);
  });

  it("opens from the menu and from Mod+F, marks the matches and counts them by lane", async () => {
    await open({ labsFind: true }, rows());
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    const row = items().find((i) => i.textContent?.includes("Find on the board"));
    expect(row).toBeTruthy();
    await act(() => { row?.click(); });
    await settle();
    expect(field()).not.toBeNull();
    await type("pric");
    expect(marked()).toEqual(["c1:here", "c2:hit", "c4:hit"]);
    expect(root.querySelector(".lanes")?.hasAttribute("data-finding")).toBe(true);
    const heads = [...root.querySelectorAll<HTMLElement>(".lane > h2")].map((h) => h.dataset.findN);
    expect(heads).toEqual(["2", "1", "0"]);
    expect(root.querySelector(".find-count")?.textContent).toContain("1 of 3");
    expect(said()).toContain("1 of 3, in Ideas: Price the plan");
  });

  it("walks the matches with Enter and Shift+Enter, round the ends", async () => {
    await open({ labsFind: true }, rows());
    await press("f");
    await type("pric");
    await key("Enter");
    await settle();
    expect(marked()).toContain("c2:here");
    await key("Enter", { shiftKey: true });
    await key("Enter", { shiftKey: true });
    await settle();
    expect(marked()).toContain("c4:here");
  });

  it("says when nothing matches, and offers a person by name", async () => {
    await open({ labsFind: true }, rows());
    await press("f");
    await type("zzz");
    expect(root.querySelector(".find-count")?.textContent).toBe("No cards match");
    expect(root.querySelector(".lanes")?.getAttribute("data-finding")).toBe("none");
    await type("be");
    const person = root.querySelector<HTMLElement>(".find-person");
    expect(person?.textContent).toContain("Ben");
    expect(person?.textContent).toContain("1 card");
    await act(() => { person?.click(); });
    await settle();
    expect(field()?.value).toBe("Ben");
    expect(marked()).toEqual(["c2:here"]);
  });

  it("lights a card that comes to match while it is open", async () => {
    const list = rows();
    const room = await open({ labsFind: true }, list);
    await press("f");
    await type("pric");
    await act(() => { list.push(cardRow("c5", "Pricing survey", 5, ben)); room.change(); });
    await settle();
    expect(marked()).toContain("c5:new");
    expect(root.querySelector(".find-landed")?.textContent).toBe("+1");
    expect(said()).toBe("A new card matches");
  });

  it("puts the bar away with Escape, leaving the keyboard on the card and the board as it was", async () => {
    await open({ labsFind: true }, rows());
    await press("f");
    await type("demo");
    await key("Escape");
    await settle();
    expect(root.querySelector(".session-find")).toBeNull();
    expect(marked()).toEqual([]);
    expect(root.querySelector(".lanes")?.hasAttribute("data-finding")).toBe(false);
    expect((document.activeElement as HTMLElement | null)?.dataset.card).toBe("c3");
  });
});
