// @vitest-environment happy-dom
// Sort together (Labs) on the board: another person's drag shows as their hand, a ghost of the card in their colour,
// the card's home outlined and the card they hover ringed. My own drag rides my presence. Off by default.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, setLive: undefined as unknown }));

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
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(), setLive: (x: unknown) => (fx.setLive as (x: unknown) => void)(x),
    }),
  };
});

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number, lane = "ideas"): Row => ({ id, value: { t: "card", text, lane, by, at } });
const entries = (): Row[] => [cardRow("c1", "Hack week", 10), cardRow("c2", "Hackathon in spring", 20), cardRow("c3", "Book club", 30)];

function fakeRoom(list: Row[], peers: unknown[]) {
  const status: CollabStatus = "live";
  const watch = new Map<string, Set<() => void>>();
  let people = peers;
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => people, setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      const set = watch.get(event) ?? new Set();
      watch.set(event, set);
      set.add(cb);
      return () => { set.delete(cb); };
    },
    move(next: unknown[]) { people = next; for (const cb of watch.get("presence") ?? []) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const DRAG_PROPS = ["ondragstart", "ondragend", "ondragenter", "ondragover", "ondragleave", "ondrop"];
const shimmed: string[] = [];
beforeAll(() => {
  for (const p of DRAG_PROPS) {
    if (p in HTMLElement.prototype) continue;
    Object.defineProperty(HTMLElement.prototype, p, { value: null, writable: true, configurable: true });
    shimmed.push(p);
  }
});
// happy-dom lays nothing out, so give every element a box: the hands are placed from the boxes of cards and lanes.
let boxes: { mockRestore: () => void } | undefined;
beforeAll(() => {
  boxes = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
    ({ left: 10, top: 20, right: 210, bottom: 120, width: 200, height: 100, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect);
});
afterAll(() => { boxes?.mockRestore(); });
afterAll(() => { for (const p of shimmed) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[p]; });

const amy = (hold: unknown) => ({ id: "amy", name: "Amy", hue: 2, session: "a", at: 1, live: { hold } });
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.setLive = vi.fn(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, peers: unknown[]) {
  fx.settings = settings;
  const room = fakeRoom(entries(), peers);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card[data-card]")].find(c => c.querySelector(".card-text")?.textContent === text);

describe("sort together", () => {
  it("shows nothing of other people's drags while the switch is off", async () => {
    await open({}, [amy({ card: "c3", onto: "c1" })]);
    expect(root.querySelector(".hands-layer")).toBeNull();
    expect(root.querySelector("[data-lane]")).not.toBeNull();
  });

  it("shows another person's hand: their name on a ghost of the card, its home outlined, the target ringed", async () => {
    await open({ labsSortTogether: true }, [amy({ card: "c3", lane: "ideas", x: 0.5, y: 0.2, onto: "c1" })]);
    const hand = root.querySelector<HTMLElement>(".hands-layer .hand");
    expect(hand).not.toBeNull();
    expect(hand?.getAttribute("data-peer-hue")).toBe("2");
    expect(hand?.querySelector(".hand-name")?.textContent).toContain("Amy");
    expect(hand?.querySelector(".hand-words")?.textContent).toBe("Book club");
    expect(hand?.querySelector(".hand-ghost-card")?.classList.contains("over")).toBe(true);
    expect(hand?.querySelector(".hand-onto")).not.toBeNull();
    expect(root.querySelector(".hands-layer")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.textContent).toContain("Amy is moving Book club");
  });

  it("ignores my own presence and a hold on a card that is not on the board", async () => {
    await open({ labsSortTogether: true }, [
      { id: "me", name: "Rico", hue: 1, session: "m", at: 1, live: { hold: { card: "c1" } } },
      amy({ card: "nope" }),
    ]);
    expect(root.querySelectorAll(".hands-layer .hand")).toHaveLength(0);
  });

  it("lets the hand go when they drop it", async () => {
    const room = await open({ labsSortTogether: true }, [amy({ card: "c3", onto: "c1" })]);
    expect(root.querySelectorAll(".hands-layer .hand")).toHaveLength(1);
    expect(root.querySelector(".hand-home .hand-name-home")?.textContent).toContain("Amy");
    await act(async () => { room.move([{ id: "amy", name: "Amy", hue: 2, session: "a", at: 2 }]); });
    expect(root.querySelectorAll(".hands-layer .hand")).toHaveLength(0);
  });

  it("publishes my drag on my presence and clears it when I let go", async () => {
    await open({ labsSortTogether: true }, []);
    const book = card("Book club");
    expect(book).toBeTruthy();
    await act(() => { book?.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true })); });
    expect(fx.setLive).toHaveBeenCalledWith({ hold: { card: "c3" } });
    await act(() => { book?.dispatchEvent(new Event("dragend", { bubbles: true, cancelable: true })); });
    expect(fx.setLive).toHaveBeenLastCalledWith(null);
  });
});
