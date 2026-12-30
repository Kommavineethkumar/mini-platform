// @vitest-environment happy-dom
// Zoom and board map (Labs) on the screen: off, the board is as before; on, the board sits in one view that zooms, with a
// pill to zoom out, in, to 100% and to fit, and the zoom keys. The pill says the zoom and the status line hears it.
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
const texts = () => [...root.querySelectorAll(".card .card-text")].map((p) => p.textContent);
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const level = () => root.querySelector(".board-zoom-level")?.textContent;
const press = (label: string) => act(() => { root.querySelector<HTMLButtonElement>(`.board-zoom [aria-label="${label}"]`)?.click(); });
const rows = [cardRow("c1", "Ship on Friday", 1), cardRow("c2", "Ask the customers", 2)];

describe("zoom and board map", () => {
  beforeEach(() => { document.documentElement.dataset.motion = "reduced"; });
  afterEach(() => { delete document.documentElement.dataset.motion; });

  it("leaves the board as it was while the switch is off", async () => {
    await open({}, rows);
    expect(texts()).toEqual(["Ship on Friday", "Ask the customers"]);
    expect(root.querySelector(".board-view")).toBeNull();
    expect(root.querySelector(".board-zoom")).toBeNull();
  });

  it("puts the board in one view with a zoom pill when on", async () => {
    await open({ labsBoardMap: true }, rows);
    expect(root.querySelector(".board-view .board-world .lanes")).not.toBeNull();
    expect(texts()).toEqual(["Ship on Friday", "Ask the customers"]);
    expect(level()).toBe("100%");
  });

  it("zooms out, in and back to 100% from the pill, and says so", async () => {
    await open({ labsBoardMap: true }, rows);
    await press("Zoom out (−)");
    await settle();
    expect(level()).toBe("80%");
    expect(root.querySelector<HTMLElement>(".board-world")?.style.transform).toBe("scale(0.8)");
    expect(said()).toBe("Zoom 80%");
    await press("Zoom in (+)");
    await press("Zoom in (+)");
    await settle();
    expect(level()).toBe("125%");
    await act(() => { root.querySelector<HTMLButtonElement>(".board-zoom-level")?.click(); });
    await settle();
    expect(level()).toBe("100%");
  });

  it("follows the zoom keys outside a field, and leaves a field's typing alone", async () => {
    await open({ labsBoardMap: true }, rows);
    await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "-", bubbles: true })); });
    await settle();
    expect(level()).toBe("80%");
    const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
    if (field) {
      await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "=", bubbles: true })); });
      await settle();
      expect(level()).toBe("80%");
    }
    await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true })); });
    await settle();
    expect(level()).toBe("100%");
  });

  it("tells what is drawn over the cards that they moved, and keeps the Comment pill off the board that zooms", async () => {
    await open({ labsBoardMap: true, labsPins: true }, rows);
    await settle();
    const moved = vi.fn();
    root.querySelector(".board-world > .lanes")?.addEventListener("scroll", moved);
    await press("Zoom out (−)");
    await settle();
    expect(moved).toHaveBeenCalled();
    expect(root.querySelector(".pins-layer")?.closest(".board-world")).not.toBeNull();
    expect(root.querySelector(".pin-dock")).not.toBeNull();
    expect(root.querySelector(".pin-dock")?.closest(".board-world")).toBeNull();
  });

  it("follows the switch live", async () => {
    await open({}, rows);
    expect(root.querySelector(".board-zoom")).toBeNull();
    await act(() => { for (const cb of fx.heard) cb({ labsBoardMap: true }); });
    expect(root.querySelector(".board-zoom")).not.toBeNull();
  });
});
