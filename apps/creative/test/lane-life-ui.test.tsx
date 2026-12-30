// @vitest-environment happy-dom
// Life on the lane tabs (Labs) on the screen: in a narrow window showing one lane at a time, a hidden lane's tab shows
// who in the live session is on a card there and how many cards other people added there, and opening it clears the
// count. Off by default, and never on a wide window.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NARROW } from "../src/LaneSwitch";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown, settings: {} as Record<string, unknown>, narrow: true,
  snap: undefined as unknown as Record<string, unknown>, listeners: new Set<() => void>(),
  settingsListeners: new Set<(s: Record<string, unknown>) => void>(),
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: (type: string, cb: (s: Record<string, unknown>) => void) => {
        if (type === "settings") fx.settingsListeners.add(cb);
        return () => { fx.settingsListeners.delete(cb); };
      },
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {}, lookAt: vi.fn(), start: vi.fn(async () => ({ ok: true })), react: vi.fn(() => true), raiseHand: vi.fn(() => true),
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
  fx.settingsListeners.clear();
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
const said = () => root.querySelector(".lane-life-said")?.textContent ?? "";
const goLive = (people: unknown[]) => act(() => { fx.snap = snapOf("live", people); for (const f of fx.listeners) f(); });
const setSettings = (settings: Record<string, unknown>) => act(() => {
  fx.settings = settings;
  for (const f of fx.settingsListeners) f(settings);
});

describe("life on the lane tabs", () => {
  it("shows nothing while the switch is off", async () => {
    const rows = [cardRow("a1", "First", "ideas")];
    const room = await open({}, rows);
    rows.push(cardRow("b1", "Theirs", "shortlist", amy, 5));
    await act(() => room.change());
    expect(root.querySelector(".tab-fresh, .tab-faces")).toBeNull();
    expect(root.querySelector(".lane-life-said")).toBeNull();
  });

  it("counts cards someone else adds to a hidden lane, says so once, and clears when the lane opens", async () => {
    const rows = [cardRow("a1", "First", "ideas"), cardRow("b0", "Old", "shortlist")];
    const room = await open({ labsLaneLife: true }, rows);
    expect(root.querySelector(".tab-fresh")).toBeNull();
    rows.push(cardRow("b1", "Theirs", "shortlist", amy, 5), cardRow("b2", "Also theirs", "shortlist", amy, 6), cardRow("a2", "Mine", "shortlist", by, 7));
    await act(() => room.change());
    expect(tab("Shortlist").querySelector(".tab-fresh")?.textContent).toBe("+2");
    expect(tab("Shortlist").textContent).toContain("2 new");
    expect(said()).toBe("2 new cards in Shortlist.");
    // A card added to the lane in view is seen there and then.
    rows.push(cardRow("a3", "Here", "ideas", amy, 8));
    await act(() => room.change());
    expect(tab("Ideas").querySelector(".tab-fresh")).toBeNull();
    await act(() => { tab("Shortlist").click(); });
    expect(tab("Shortlist").querySelector(".tab-fresh")).toBeNull();
    await act(() => { tab("Ideas").click(); });
    expect(tab("Shortlist").querySelector(".tab-fresh")).toBeNull();
  });

  it("retires the old announcement when the lane display is turned off and on again", async () => {
    const rows = [cardRow("a1", "First", "ideas")];
    const room = await open({ labsLaneLife: true }, rows);
    rows.push(cardRow("b1", "Theirs", "shortlist", amy, 5));
    await act(() => room.change());
    expect(said()).toBe("A new card in Shortlist.");
    expect(tab("Shortlist").querySelector(".tab-fresh")?.textContent).toBe("+1");

    await setSettings({});
    expect(root.querySelector(".lane-life-said, .tab-fresh")).toBeNull();
    await setSettings({ labsLaneLife: true });
    expect(root.querySelector(".lane-life-said")).not.toBeNull();
    expect(said()).toBe("");
    expect(root.querySelector(".tab-fresh")).toBeNull();

    rows.push(cardRow("b2", "New after returning", "shortlist", amy, 6));
    await act(() => room.change());
    expect(tab("Shortlist").querySelector(".tab-fresh")?.textContent).toBe("+1");
    expect(said()).toBe("A new card in Shortlist.");
    expect(room.update).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
  });

  it("shows who in the live session is on a card in a hidden lane", async () => {
    await open({ labsLaneLife: true }, [cardRow("a1", "First", "ideas"), cardRow("b1", "Short", "shortlist")]);
    await goLive([person("me", "Rico", "a1", true), person("amy", "Amy Park", "b1"), person("ben", "Ben", "a1")]);
    const faces = tab("Shortlist").querySelectorAll(".tab-face");
    expect(faces.length).toBe(1);
    expect(faces[0]?.textContent).toContain("AP");
    expect(faces[0]?.getAttribute("data-peer-hue")).toBe("2");
    expect(tab("Shortlist").textContent).toContain("Amy Park here");
    // The lane shown draws no faces: its cards are in view.
    expect(tab("Ideas").querySelector(".tab-face")).toBeNull();
    await goLive([person("me", "Rico", "a1", true), person("amy", "Amy Park", "a1")]);
    expect(tab("Shortlist").querySelector(".tab-face")).toBeNull();
  });

  it("stays out of a wide window", async () => {
    fx.narrow = false;
    const rows = [cardRow("a1", "First", "ideas")];
    const room = await open({ labsLaneLife: true }, rows);
    rows.push(cardRow("b1", "Theirs", "shortlist", amy, 5));
    await act(() => room.change());
    expect(root.querySelector(".lane-switch, .tab-fresh")).toBeNull();
  });
});
