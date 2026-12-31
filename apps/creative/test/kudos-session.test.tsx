// @vitest-environment happy-dom
// Kudos (Labs) on the screen: a session's header has a kudos chip, another person's card can be thanked from its menu, the
// kudos goes into the session and onto the wall, and one that comes in from someone else lands and is said in words.
// Off by default: no chip, and no row in a card's menu.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name === "kudos" ? "kudos" : "session") },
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

const rico = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, who: typeof rico): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at: 1 } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    push(row: Row) { list.push(row); for (const cb of watch) cb(); },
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
  fx.rooms.clear();
  vi.restoreAllMocks();
});
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === name);
const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => b.textContent?.trim() === text);
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map(i => i.textContent?.trim());
const row = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(i => i.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>) {
  fx.settings = settings;
  const session = fakeRoom([cardRow("c1", "Lobby as the product", ben), cardRow("c2", "Ship on Friday", rico)]);
  const wall = fakeRoom([]);
  fx.rooms.set("session", session);
  fx.rooms.set("kudos", wall);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await settle();
  return { session, wall };
}

describe("kudos in a session", () => {
  it("adds nothing while the switch is off", async () => {
    await open({});
    expect(root.querySelector(".kd-chip")).toBeNull();
    await click(named("More for Lobby as the product"));
    expect(rows()).not.toContain("Give Ben kudos");
  });

  it("thanks another person's card from its menu, into the session and onto the wall", async () => {
    const { session, wall } = await open({ labsKudos: true });
    expect(named("Kudos: thank someone")).toBeTruthy();
    await click(named("More for Ship on Friday"));
    expect(rows()).not.toContain("Give Rico kudos");
    await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await click(named("More for Lobby as the product"));
    await click(row("Give Ben kudos"));
    expect(document.body.textContent).toContain("Kudos for Ben");
    const idea = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.value === "idea");
    await act(() => { idea?.click(); });
    const line = document.querySelector<HTMLInputElement>(".kd-line input");
    await act(() => { if (line) { line.value = "Changed how we saw it"; line.dispatchEvent(new Event("input", { bubbles: true })); } });
    await click(button("Give kudos"));
    await settle();
    expect(session.update).toHaveBeenCalledTimes(1);
    const [id, value] = session.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(id.startsWith("kd:me:")).toBe(true);
    expect(value).toMatchObject({ t: "kudos", by: rico, to: ben, stamp: "idea", note: "Changed how we saw it", card: "c1", quote: "Lobby as the product" });
    expect(wall.update).toHaveBeenCalledWith(id, expect.objectContaining({ session: "x1", title: "Offsite ideas", to: ben }));
  });

  it("says in the sheet when a kudos did not go through, and keeps what was written", async () => {
    const { session } = await open({ labsKudos: true });
    session.update.mockRejectedValueOnce(new Error("offline"));
    await click(named("More for Lobby as the product"));
    await click(row("Give Ben kudos"));
    const line = document.querySelector<HTMLInputElement>(".kd-line input");
    await act(() => { if (line) { line.value = "Changed how we saw it"; line.dispatchEvent(new Event("input", { bubbles: true })); } });
    await click(button("Give kudos"));
    await settle();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe("Your kudos for Ben did not go through. Try again.");
    expect(document.querySelector<HTMLInputElement>(".kd-line input")?.value).toBe("Changed how we saw it");
    await click(button("Give kudos"));
    await settle();
    expect(session.update).toHaveBeenCalledTimes(2);
    expect(document.querySelector(".kd-line")).toBeNull();
  });

  it("lands a kudos someone gives you, and says it in words", async () => {
    const { session } = await open({ labsKudos: true });
    await act(() => { session.push({ id: "kd:ben:1", value: { t: "kudos", by: ben, to: rico, at: Date.now(), stamp: "rescue", note: "Thank you" } }); });
    await settle();
    expect(root.querySelector(".kd-said")?.textContent).toBe("Ben gave you kudos, Saved the day: “Thank you”");
    expect(document.querySelector(".kd-land")).toBeTruthy();
    expect(named("1 kudos in this session. Show them")).toBeTruthy();
  });

  it("does not replay kudos that were given before you came", async () => {
    fx.settings = { labsKudos: true };
    const session = fakeRoom([{ id: "kd:ben:0", value: { t: "kudos", by: ben, to: rico, at: 5, stamp: "thanks" } }]);
    fx.rooms.set("session", session);
    fx.rooms.set("kudos", fakeRoom([]));
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await settle();
    expect(document.querySelector(".kd-land")).toBeNull();
    await click(named("1 kudos in this session. Show them"));
    expect(document.body.textContent).toContain("Kudos in this session");
  });
});
