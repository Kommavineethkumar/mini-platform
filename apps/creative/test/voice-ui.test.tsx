// @vitest-environment happy-dom
// Hear live sessions calmly (Labs) on the screen: with the lab on, what other people do reaches one polite line, Recently
// said lists it with a way to the card and a choice of how much to hear, and the old status span gives way to the voice.
// Off by default: the session keeps its one status span and the menu offers no Recently said.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { activeVoice } from "../src/voice";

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
const ben = { id: "ben", name: "Ben" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number, who = by): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<(e: { status: CollabStatus }) => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: (e: { status: CollabStatus }) => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    push(row: Row) { list.push(row); for (const cb of watch) cb({ status }); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.heard = [];
  vi.restoreAllMocks();
});
const settle = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const polite = () => root.querySelector('[role="status"][aria-live="polite"]')?.textContent ?? "";
const oldSpan = () => root.querySelector('main > span.sr-only[role="status"]');
const dialog = () => document.body.querySelector<HTMLElement>(".creative-recent");

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  await settle();
  return fx.room as ReturnType<typeof fakeRoom>;
}
const press = (init: KeyboardEventInit) => act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init })); });

describe("Hear live sessions calmly", () => {
  it("is off by default: the old status span stays, no voice, nothing in the menu", async () => {
    const room = await open({}, [cardRow("c1", "Coffee", 1, ben)]);
    expect(oldSpan()).not.toBeNull();
    expect(activeVoice()).toBeNull();
    await act(() => { room.push(cardRow("c2", "Tea", 2, ben)); });
    await settle();
    expect(polite()).not.toContain("Ben added");
    await press({ altKey: true, shiftKey: true, code: "KeyH", key: "H" });
    expect(dialog()).toBeNull();
  });

  it("says what other people add, not what was there on opening, and lists it in Recently said", async () => {
    const room = await open({ labsVoice: true }, [cardRow("c1", "Coffee", 1, ben)]);
    expect(activeVoice()).not.toBeNull();
    expect(polite()).not.toContain("Coffee");
    await act(() => { room.push(cardRow("c2", "Tea", 2, ben)); });
    await settle();
    expect(polite()).toBe("Ben added a card to Ideas: Tea");

    await press({ altKey: true, shiftKey: true, code: "KeyH", key: "H" });
    const d = dialog();
    expect(d).not.toBeNull();
    expect(d?.querySelector(".recent-line")?.textContent).toContain("Ben added a card to Ideas: Tea");
    expect([...(d?.querySelectorAll("button") ?? [])].some((b) => b.textContent === "Go to card")).toBe(true);
  });

  it("keeps the choice of how much to hear", async () => {
    await open({ labsVoice: true }, []);
    await press({ altKey: true, shiftKey: true, code: "KeyH", key: "H" });
    const radios = [...(dialog()?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [])];
    expect(radios).toHaveLength(3);
    await act(() => { radios[1]?.click(); });
    expect(activeVoice()?.hear()).toBe("mine");
    expect(localStorage.getItem("creative.voice.hear")).toBe("mine");
  });

  it("leaves the voice when the session closes", async () => {
    await open({ labsVoice: true }, []);
    expect(activeVoice()).not.toBeNull();
    await act(() => render(null, root));
    expect(activeVoice()).toBeNull();
  });
});
