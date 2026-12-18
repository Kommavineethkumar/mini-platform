// @vitest-environment happy-dom
// Within thumb reach (Labs) on the screen: a narrow session gets a dock at its foot with the lane before and after,
// "Add a card" for the lane shown and, once live, Raise hand. Off by default, and never on a wide window.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NARROW } from "../src/LaneSwitch";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown, settings: {} as Record<string, unknown>, narrow: true,
  snap: undefined as unknown as Record<string, unknown>, listeners: new Set<() => void>(), raiseHand: vi.fn((_up: boolean) => true),
}));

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
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {}, lookAt: vi.fn(), start: vi.fn(async () => ({ ok: true })), react: vi.fn(() => true), raiseHand: fx.raiseHand,
    }),
  };
});

const by = { id: "me", name: "Rico" };
const amy = { id: "amy", name: "Amy" };
const person = (id: string, name: string, focus: string | null, me = false) => ({ id, name, hue: me ? null : 2, me, host: me, hand: null, reaction: null, focus });
const snapOf = (phase: string, people: unknown[]): Record<string, unknown> => ({
  state: phase === "live" ? { title: "Offsite ideas", kind: "brainstorm", host: by, startedAt: 1, endedAt: null, timer: null, spotlight: null } : null,
  phase, people, hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: true },
  hostHere: true, canStart: true, canControl: true, canTakeOver: false,
});
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, lane: string, who = by, at = 1): Row => ({ id, value: { t: "card", text, lane, by: who, at } });

function fakeRoom(entries: Row[]) {
  const watch = new Set<(e: { status: CollabStatus }) => void>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: (e: { status: CollabStatus }) => void) { if (event !== "change") return () => {}; watch.add(cb); return () => { watch.delete(cb); }; },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
const realMatchMedia = window.matchMedia;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = snapOf("idle", [person("me", "Rico", null, true)]);
  fx.listeners.clear();
  window.matchMedia = ((q: string) => ({
    matches: q === NARROW ? fx.narrow : false, media: q, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  window.matchMedia = realMatchMedia;
  fx.settings = {};
  fx.narrow = true;
});

async function open(settings: Record<string, unknown>, rows: Row[]) {
  fx.settings = settings;
  const room = fakeRoom(rows);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const tabs = () => [...root.querySelectorAll<HTMLElement>('.lane-switch [role="tab"]')];
const tab = (name: string) => {
  const t = tabs().find((b) => b.querySelector(".lane-switch-name")?.textContent === name);
  if (!t) throw new Error(`no tab ${name}`);
  return t;
};
const goLive = (people: unknown[]) => act(() => { fx.snap = snapOf("live", people); for (const f of fx.listeners) f(); });

const dock = () => root.querySelector<HTMLElement>(".thumb-dock");
const press = (label: string) => {
  const b = dock()?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!b) throw new Error(`no ${label}`);
  return act(() => { b.click(); });
};
const shown = () => root.querySelector<HTMLElement>('.lane-switch [role="tab"][aria-selected="true"] .lane-switch-name')?.textContent;
const rows = () => [cardRow("a1", "First", "ideas"), cardRow("b1", "Short", "shortlist")];

describe("within thumb reach", () => {
  it("shows no dock while the switch is off", async () => {
    await open({}, rows());
    expect(dock()).toBeNull();
  });

  it("steps between lanes from the foot of the screen", async () => {
    await open({ labsThumbReach: true }, rows());
    expect(dock()).not.toBeNull();
    expect(shown()).toBe("Ideas");
    const back = dock()?.querySelector<HTMLButtonElement>("button[aria-label=\"No lane before this one\"]");
    expect(back?.disabled).toBe(true);
    await press("On to Shortlist");
    expect(shown()).toBe("Shortlist");
    expect(dock()?.querySelector(".thumb-add-lane")?.textContent).toBe("Shortlist");
    expect(dock()?.querySelectorAll(".thumb-dot.on").length).toBe(1);
    await press("Back to Ideas");
    expect(shown()).toBe("Ideas");
  });

  it("takes you to the shown lane's add field", async () => {
    await open({ labsThumbReach: true }, rows());
    const add = dock()?.querySelector<HTMLButtonElement>(".thumb-add");
    if (!add) throw new Error("no add");
    await act(() => { add.click(); });
    const field = document.activeElement as HTMLElement | null;
    expect(field?.tagName).toBe("TEXTAREA");
    expect(field?.closest("section.lane")?.hasAttribute("hidden")).toBe(false);
  });

  it("offers Raise hand only once the live session has started", async () => {
    await open({ labsThumbReach: true }, rows());
    expect(dock()?.querySelector('button[aria-label="Raise hand"]')).toBeNull();
    await act(() => { fx.snap = snapOf("live", [person("me", "Rico", null, true)]); for (const f of fx.listeners) f(); });
    await press("Raise hand");
    expect(fx.raiseHand).toHaveBeenCalledWith(true);
  });

  it("stays out of a wide window", async () => {
    fx.narrow = false;
    await open({ labsThumbReach: true }, rows());
    expect(dock()).toBeNull();
  });
});
