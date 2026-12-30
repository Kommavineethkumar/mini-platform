// @vitest-environment happy-dom
// Idea maps (Labs) on the screen: a card's menu offers "Connect to…", which lists the other cards and links the one
// picked; a link has a pill halfway along that names it, turns it around or takes it off (with Undo). Off by default:
// no link is drawn and the menu offers nothing new.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkId } from "../src/model";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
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
const cardRow = (id: string, text: string, lane = "ideas", at = 1): Row => ({ id, value: { t: "card", text, lane, by, at } });

function fakeRoom(list: Row[], peers: unknown[] = []) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => peers, setPresence: vi.fn(), arrange: async () => {},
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

// happy-dom lays nothing out: give each card a place in its lane, so the lines have somewhere to go.
function layOut() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const lane = this.closest(".lane");
    const lanes = lane?.parentElement ? [...lane.parentElement.querySelectorAll(":scope > .lane")] : [];
    const i = lane ? lanes.indexOf(lane) : 0;
    if (this.matches("li.card")) {
      const n = [...(this.parentElement?.children ?? [])].indexOf(this);
      return DOMRect.fromRect({ x: i * 320 + 10, y: 60 + n * 80, width: 280, height: 64 });
    }
    if (this.tagName === "UL" && lane) return DOMRect.fromRect({ x: i * 320, y: 40, width: 300, height: 600 });
    return DOMRect.fromRect({ x: 0, y: 0, width: 960, height: 700 });
  });
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  vi.restoreAllMocks();
});
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (text: string) => items().find((b) => b.textContent?.includes(text));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await settle(); };

async function open(settings: Record<string, unknown>, list: Row[], peers: unknown[] = []) {
  fx.settings = settings;
  fx.room = fakeRoom(list, peers);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  await settle();
  return fx.room as ReturnType<typeof fakeRoom>;
}
const more = (text: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="More for ${text}"]`);

describe("Idea maps", () => {
  it("is off by default: no layer, and the card menu offers no Connect to…", async () => {
    await open({}, [cardRow("a", "Faster sign-up"), cardRow("b", "More people stay", "shortlist")]);
    expect(root.querySelector(".links-layer")).toBeNull();
    await click(more("Faster sign-up"));
    expect(item("Connect to")).toBeUndefined();
  });

  it("links two cards from the card menu, cards in other lanes first, with their lane", async () => {
    const room = await open({ labsLinks: true }, [cardRow("a", "Faster sign-up"), cardRow("c", "Fewer fields"), cardRow("b", "More people stay", "shortlist")]);
    expect(root.querySelector(".links-layer")).not.toBeNull();
    await click(more("Faster sign-up"));
    await click(item("Connect to"));
    const rows = items().map((b) => b.textContent);
    expect(rows[0]).toContain("More people stay");
    expect(rows[0]).toContain("Shortlist");
    expect(rows[1]).toContain("Fewer fields");
    await click(item("More people stay"));
    expect(room.update).toHaveBeenCalledWith(linkId("a", "b"), expect.objectContaining({ t: "link", from: "a", to: "b", by }));
  });

  it("draws a pill on each link that names it, turns it around and takes it off with Undo", async () => {
    layOut();
    const link = { id: linkId("a", "b"), value: { t: "link", from: "a", to: "b", by, at: 5 } };
    const room = await open({ labsLinks: true }, [cardRow("a", "Faster sign-up"), cardRow("b", "More people stay", "shortlist"), link]);
    const pill = root.querySelector<HTMLButtonElement>(".link-pill");
    expect(pill?.getAttribute("aria-label")).toBe("Link: Faster sign-up, connected to More people stay");
    expect(root.querySelectorAll(".links-lines .link-line").length).toBe(1);

    await click(pill);
    await click(item("leads to"));
    expect(room.update).toHaveBeenLastCalledWith(link.id, { t: "link", from: "a", to: "b", by, at: 5, label: "leads to" });

    await click(pill);
    await click(item("Turn around"));
    expect(room.update).toHaveBeenLastCalledWith(link.id, { t: "link", from: "b", to: "a", by, at: 5 });

    await click(pill);
    await click(item("Take the link off"));
    expect(room.batch).toHaveBeenLastCalledWith([{ op: "del", id: link.id }]);
    expect(root.textContent).toContain("Link taken off");
  });
  it("tidies the linked cards into a map and back: a card pressed there is shown on the board", async () => {
    layOut();
    const link = { id: linkId("a", "b"), value: { t: "link", from: "a", to: "b", by, at: 5, label: "leads to" } };
    await open({ labsLinks: true }, [cardRow("a", "Faster sign-up"), cardRow("b", "More people stay", "shortlist"), cardRow("c", "Dark mode"), link]);
    await click(root.querySelector('.bar button[aria-label="More"]'));
    await click(item("Tidy as a map"));
    const map = root.querySelector('section[aria-label="Idea map"]');
    expect(map).not.toBeNull();
    const tiles = [...root.querySelectorAll<HTMLButtonElement>(".map-tile")];
    expect(tiles.map((t) => t.dataset.mapCard)).toEqual(["a", "b"]);
    // Left to right: the card that leads comes first.
    expect(Number.parseFloat(tiles[0]?.style.left ?? "")).toBeLessThan(Number.parseFloat(tiles[1]?.style.left ?? ""));
    expect(tiles[0]?.getAttribute("aria-label")).toContain("Faster sign-up leads to More people stay");
    expect(root.querySelector(".map-label")?.textContent).toBe("leads to");
    expect(root.querySelector(".map-loose")?.textContent).toContain("Dark mode");
    expect(map?.textContent).toContain("2 cards, 1 link, 1 not connected yet");

    await click(tiles[1]);
    // The cards fly back to the board first.
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); await new Promise((r) => requestAnimationFrame(() => r(null))); });
    expect(root.querySelector(".idea-map")).toBeNull();
    expect(document.activeElement?.closest("li.card")?.getAttribute("data-card")).toBe("b");

    await click(root.querySelector('.bar button[aria-label="More"]'));
    await click(item("Tidy as a map"));
    await act(async () => { root.querySelector(".idea-map")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(root.querySelector(".idea-map")).toBeNull();
  });
  it("draws a link someone else is drawing, in their colour, with their name", async () => {
    layOut();
    const ben = { id: "ben", name: "Ben", hue: 3, session: "s", live: { link: { from: "a", over: "b", at: 1 } } };
    await open({ labsLinks: true }, [cardRow("a", "Faster sign-up"), cardRow("b", "More people stay", "shortlist")], [ben]);
    expect(root.querySelector(".link-peer .link-peer-line")).not.toBeNull();
    expect(root.querySelector(".link-peer-target")).not.toBeNull();
    expect(root.querySelector(".link-peer-name")?.textContent).toBe("Ben is connecting");
  });

  it("stops measuring while something on the board only breathes, and follows cards that slide", async () => {
    layOut();
    const loop = { playState: "running", effect: { target: null, getTiming: () => ({ iterations: Number.POSITIVE_INFINITY }) } };
    const slide = { playState: "running", effect: { target: null, getTiming: () => ({ iterations: 1 }) } };
    let now: unknown[] = [loop];
    Object.defineProperty(HTMLElement.prototype, "getAnimations", { configurable: true, value: () => now });
    try {
      await open({ labsLinks: true }, [cardRow("a", "Faster sign-up"), cardRow("b", "More people stay", "shortlist")]);
      const frames = vi.spyOn(globalThis, "requestAnimationFrame");
      await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
      expect(frames.mock.calls.length).toBeLessThan(3);
      now = [slide];
      await act(async () => { window.dispatchEvent(new Event("resize")); await new Promise((r) => setTimeout(r, 150)); });
      expect(frames.mock.calls.length).toBeGreaterThan(3);
      now = [];
    } finally { delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations; }
  });

  it("puts the connections in the copied summary", async () => {
    const link = { id: linkId("a", "b"), value: { t: "link", from: "a", to: "b", by, at: 5, label: "leads to" } };
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await open({ labsLinks: true }, [cardRow("a", "Faster sign-up"), cardRow("b", "More people stay", "shortlist"), link]);
    await click(root.querySelector('.bar button[aria-label="More"]'));
    await click(item("Copy summary"));
    const text = String((writeText.mock.calls[0] as unknown[] | undefined)?.[0] ?? "");
    expect(text).toContain("## Connections");
    expect(text).toContain("- Faster sign-up → leads to → More people stay");
  });
});
