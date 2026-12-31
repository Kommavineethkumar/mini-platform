// @vitest-environment happy-dom
// Keep the room calm (Labs, calm.ts and CalmRoom.tsx) on the screen: the host's one place for calm tools, a card's
// "Hide from everyone", a locked lane that still takes votes, and the calm screen for someone asked to step out. What the
// host set is honoured on every screen, with or without the switch; only the host's tools need it.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALM_ID, calmCardId, calmPersonId } from "../src/calm";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, host: "me" }));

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
    liveSession: () => {
      const people = [{ id: "me", name: "Rico" }, { id: "ben", name: "Ben", hue: 2 }];
      const snap = {
        state: { v: 1, title: "Offsite ideas", kind: "brainstorm", host: { id: fx.host, name: fx.host === "me" ? "Rico" : "Ann" }, startedAt: 1, endedAt: null, timer: null, spotlight: null },
        phase: "live", hands: [], bursts: [],
        people: people.map((p) => ({ ...p, me: p.id === "me", host: p.id === fx.host, hand: null, reaction: null })),
        me: { id: "me", name: "Rico", hand: false, host: fx.host === "me" }, hostHere: true, canStart: false, canControl: fx.host === "me", canTakeOver: false,
      };
      return { snapshot: () => snap, subscribe: () => () => {}, close() {}, lookAt: vi.fn(), setLive: vi.fn() };
    },
  };
});

const by = { id: "me", name: "Rico" };
const ann = { id: "ann", name: "Ann" };
type Row = { id: string; value: unknown };
const card = (id: string, text: string, lane = "ideas", who = by): Row => ({ id, value: { t: "card", text, lane, by: who, at: 1000 } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {},
    get: (id: string) => list.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}), remove: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.host = "me";
  vi.restoreAllMocks();
});
const texts = () => [...root.querySelectorAll(".card .card-text")].map((p) => p.textContent);
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const button = (name: string) => [...document.body.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const lane = (title: string) => root.querySelector<HTMLElement>(`section.lane[aria-label="${title}"]`);

async function open(settings: Record<string, unknown>, list: Row[], onAway?: (why: string) => void) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} onAway={onAway} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const calmRow = (over: Record<string, unknown>): Row => ({ id: CALM_ID, value: { t: "calm", paused: false, lanes: [], join: "anyone", allowed: [], by: ann, at: 2000, ...over } });

describe("keep the room calm", () => {
  it("offers the host no tools while the switch is off", async () => {
    await open({}, [card("c1", "Picnic")]);
    await act(() => { button("More")?.click(); });
    expect(items().some((i) => i.textContent?.includes("Keep the room calm"))).toBe(false);
    expect(root.querySelector(".calm-chip")).toBeNull();
  });

  it("honours a hidden card and a paused board even with the switch off", async () => {
    fx.host = "ann";
    await open({}, [card("c1", "Picnic"), card("c2", "Rude words", "ideas", { id: "ben", name: "Ben" }), calmRow({ paused: true }),
      { id: calmCardId("c2"), value: { t: "calmc", card: "c2", writer: "ben", by: ann, at: 2000 } }]);
    expect(texts()).toEqual(["Picnic"]);
    expect(root.querySelector(".calm-band")?.textContent).toContain("The host paused the board for a moment.");
    expect(root.querySelector("main")?.classList.contains("calm-paused")).toBe(true);
    // No add field anywhere, but the votes still work.
    expect(root.querySelector("form.lane-add")).toBeNull();
    expect(root.querySelector<HTMLButtonElement>(".card button.vote")?.disabled).toBe(false);
  });

  it("locks one lane for everyone but the host: no add field there, votes still count, and its cards keep no edit rows", async () => {
    fx.host = "ann";
    await open({}, [card("c1", "Picnic"), card("c3", "Lake trip", "shortlist"), calmRow({ lanes: ["ideas"] })]);
    const ideas = lane("Ideas");
    expect(ideas?.hasAttribute("data-calm-lock")).toBe(true);
    expect(ideas?.querySelector("form.lane-add")).toBeNull();
    expect(ideas?.querySelector(".calm-lane-lock")?.textContent).toBe("Ann locked this lane. You can still vote.");
    expect(lane("Shortlist")?.querySelector("form.lane-add")).not.toBeNull();
    expect(ideas?.querySelector<HTMLButtonElement>("button.vote")?.disabled).toBe(false);
    await act(() => { ideas?.querySelector<HTMLElement>('button[aria-label^="More for"]')?.click(); });
    const rows = items().map((i) => i.textContent);
    expect(rows.some((t) => t?.includes("Edit"))).toBe(false);
    expect(rows.some((t) => t?.includes("Delete"))).toBe(false);
    // A card elsewhere cannot be moved into the locked lane.
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await act(() => { lane("Shortlist")?.querySelector<HTMLElement>('button[aria-label^="More for"]')?.click(); });
    expect(items().some((i) => i.textContent === "Move to Ideas")).toBe(false);
  });

  it("gives the host one row in More and the panel: pause the board, lock a lane, pause someone's reactions", async () => {
    const room = await open({ labsCalmRoom: true }, [card("c1", "Picnic")]);
    await act(() => { button("More")?.click(); });
    const row = items().find((i) => i.textContent?.includes("Keep the room calm"));
    expect(row).toBeTruthy();
    await act(() => { row?.click(); });
    expect(document.body.textContent).toContain("Only you see these. Each one turns back with one press.");
    await act(() => { button("Lock Shortlist")?.click(); });
    expect(room.update).toHaveBeenCalledWith(CALM_ID, expect.objectContaining({ t: "calm", lanes: ["shortlist"], paused: false }));
    await act(() => { button("Pause reactions")?.click(); });
    expect(room.update).toHaveBeenCalledWith(calmPersonId("ben"), expect.objectContaining({ t: "calmp", quiet: true, out: false }));
  });

  it("asks once more before asking someone to leave", async () => {
    const room = await open({ labsCalmRoom: true }, [card("c1", "Picnic")]);
    await act(() => { button("More")?.click(); });
    await act(() => { items().find((i) => i.textContent?.includes("Keep the room calm"))?.click(); });
    await act(() => { button("Ask Ben to leave")?.click(); });
    expect(document.body.textContent).toContain("Ask Ben to leave? What they wrote stays.");
    expect(room.update).not.toHaveBeenCalled();
    await act(() => { button("Ask to leave")?.click(); });
    expect(room.update).toHaveBeenCalledWith(calmPersonId("ben"), expect.objectContaining({ t: "calmp", out: true }));
  });

  it("lets the host hide a card from everyone, with a moment to show it again", async () => {
    const room = await open({ labsCalmRoom: true }, [card("c1", "Picnic", "ideas", { id: "ben", name: "Ben" })]);
    await act(() => { root.querySelector<HTMLElement>('button[aria-label^="More for"]')?.click(); });
    await act(() => { items().find((i) => i.textContent === "Hide from everyone")?.click(); });
    expect(room.update).toHaveBeenCalledWith(calmCardId("c1"), expect.objectContaining({ t: "calmc", card: "c1", writer: "ben" }));
    expect(root.textContent).toContain('Hid "Picnic" from everyone.');
    await act(() => { button("Show again")?.click(); });
    expect(room.remove).toHaveBeenCalledWith(calmCardId("c1"));
  });

  it("says which card is which in the host's list of hidden cards, so the right one is shown again", async () => {
    const at = Date.now();
    const hid = (id: string): Row => ({ id: calmCardId(id), value: { t: "calmc", card: id, writer: "ben", by: { id: "me", name: "Rico" }, at } });
    const room = await open({ labsCalmRoom: true }, [card("c1", "Picnic"), card("c2", "Something rude"), hid("c1"), hid("c2")]);
    expect(texts()).toEqual([]);
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    await act(() => { items().find((i) => i.textContent?.includes("Keep the room calm"))?.click(); });
    const rows = [...document.body.querySelectorAll<HTMLElement>(".calm-cards li")];
    expect(rows.map((r) => r.querySelector(".calm-name")?.textContent)).toEqual(["Picnic", "Something rude"]);
    await act(() => { button("Show again: Picnic")?.click(); });
    expect(room.remove).toHaveBeenCalledWith(calmCardId("c1"));
  });

  it("sends someone the host asked to leave to the calm screen, and only while the session runs", async () => {
    fx.host = "ann";
    const away = vi.fn();
    await open({}, [card("c1", "Picnic"), { id: calmPersonId("me"), value: { t: "calmp", person: by, quiet: false, out: true, by: ann, at: 2000 } }], away);
    expect(away).toHaveBeenCalledWith("out");
  });

  it("tells someone new that the session is closed when the host keeps it to the people here", async () => {
    fx.host = "ann";
    const away = vi.fn();
    await open({}, [calmRow({ join: "here", allowed: ["ann", "ben"] })], away);
    expect(away).toHaveBeenCalledWith("closed");
  });
});
