// @vitest-environment happy-dom
// Opened from the inbox or a teammate's link (lookArrive.ts): the first card that waits for this person's look is shown first, or the
// newest answer to the one who asked, once, and nobody who has started doing something is moved. And the recap says what is still open.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Entry, Item, Person } from "../src/model";
import { lookId, looksOf, type AskLook } from "../src/askLook";
import { RECAP_LOOKS, stillLooking } from "../src/recapLooks";
import { markLooked } from "../src/waitingFor";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: undefined as unknown, people: (async () => ({ people: [] })) as () => Promise<unknown>, toast: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, onActive: () => () => {}, ui: { setTitle: () => {}, toast: fx.toast },
    call: async (id: string) => { if (id === "teamboard.project.people.v1") return fx.people(); throw new Error("not here"); },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "u_ben", name: "Ben", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: () => {},
  }),
}));
const { Session } = await import("../src/Session");

const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" }, CY = { id: "u_cy", name: "Cy" };
const card = (id: string, o: object = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: ASHA, at: 10, ...o } });
const look = (on: string | null, at = 20, o: Partial<AskLook> = {}): Entry<Item> => ({ id: lookId(on, (o.to ?? BEN).id), value: { t: "asklook", ...(on ? { card: on } : {}), to: BEN, by: ASHA, at, ...o } });

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); fx.toast.mockClear(); done.mockClear(); fx.people = async () => ({ people: [ASHA, BEN, CY] }); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, 0)); } });
const done = vi.fn();
const draw = (arrived?: object) => act(async () => { render(<Session opening={{ session: "x1", title: "Boxes", kind: "brainstorm" }} onBack={() => {}} {...(arrived ? { arrivedLook: arrived } : {})} onArrivedLook={done} />, root); });
async function open(shared: ReturnType<typeof sharedRoom>, me: Person, o: { readOnly?: boolean; status?: string; arrived?: object } = {}) {
  const room = shared.as(me, o.readOnly);
  if (o.status) room.status = o.status;
  Object.assign(room.scope, { account: "team", workspaceId: "team/w" });
  fx.room = room;
  await draw(o.arrived);
  await settle();
}
const must = <T,>(x: T | null | undefined, what: string): T => { if (x === null || x === undefined) throw new Error(`Missing ${what}: ${document.body.textContent}`); return x; };
const press = async (b: HTMLElement | undefined | null) => { await act(async () => { must(b, "button to press").click(); }); await settle(); };
const moved = () => document.activeElement?.closest("[data-card]")?.getAttribute("data-card") ?? null;

describe("opened from the inbox or a link", () => {
  it("lands on the first card that waits for this person, also for someone who may only look, and only when it was opened that way", async () => {
    const shared = sharedRoom([card("a"), card("b", { lane: "decided" }), look("b", 20), look("a", 30)]);
    await open(shared, BEN);
    expect(moved()).toBeNull();
    await act(() => render(null, root));
    for (const readOnly of [false, true]) {
      done.mockClear();
      await open(shared, BEN, { arrived: {}, readOnly });
      expect(moved()).toBe("b");
      expect(done).toHaveBeenCalledOnce();
      await act(() => render(null, root));
    }
    await open(shared, CY, { arrived: {} });
    expect(moved()).toBeNull();
  });
  it("goes to the line above the board when the whole session is what waits", async () => {
    await open(sharedRoom([card("a"), look(null)]), BEN, { arrived: {} });
    expect(document.activeElement).toBe(root.querySelector("[data-look-whole]"));
  });
  it("lands the one who asked on the newest answer since they looked, and nowhere when there is none", async () => {
    const shared = sharedRoom([card("a"), card("b"), card("c"), look("a", 20, { answer: { at: 60 } }), look("b", 21, { answer: { at: 70, change: "Shorter" } }), look("c", 22, { answer: { at: 40 } })]);
    await open(shared, ASHA, { arrived: {} });
    expect(moved()).toBe("b");
    await act(() => render(null, root));
    // Opened again: that answer was seen, though this visit is the one that keeps it.
    await open(shared, ASHA, { arrived: {} });
    expect(moved()).toBeNull();
    await act(() => render(null, root));
    localStorage.clear(); markLooked("k", "x1", 65);
    await act(() => shared.write([{ op: "set", ...look("c", 22, { answer: { at: 68 } }) }]));
    await act(() => shared.write([{ op: "del", id: lookId("b", BEN.id) }]));
    await open(shared, ASHA, { arrived: {} });
    expect(moved()).toBe("c");
  });
  it("lands also when the session was open already, but not over words in a field", async () => {
    const shared = sharedRoom([card("a"), look("a")]);
    await open(shared, BEN);
    const field = must(root.querySelector<HTMLTextAreaElement>(".lane-add textarea"), "the Add field");
    await act(async () => { field.focus(); field.value = "Half a thought"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await draw({}); await settle();
    expect(document.activeElement).toBe(field);
    expect(done).toHaveBeenCalledOnce();
    await act(async () => { field.value = ""; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await draw({}); await settle();
    expect(moved()).toBe("a");
  });
  it("lands on an ask that is still on its way, unless this person has started doing something", async () => {
    const late = async (before: () => void) => {
      const shared = sharedRoom([card("a")]);
      await open(shared, BEN, { arrived: {} });
      expect(moved()).toBeNull();
      await act(async () => { before(); await shared.write([{ op: "set", ...look("a") }]); });
      await settle();
      const at = moved();
      await act(() => render(null, root));
      return at;
    };
    expect(await late(() => {})).toBe("a");
    expect(await late(() => { root.dispatchEvent(new Event("pointerdown", { bubbles: true })); })).toBeNull();
  });
});

describe("the recap", () => {
  const said = () => root.querySelector(".recap-looking")?.textContent;
  it("says whose look is still waited for, in the copied summary too, and nothing once all answered", async () => {
    const writeText = vi.fn(async (_t: string) => {}), nav = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      const shared = sharedRoom([card("a", { text: "Little Harbour is the name we keep coming back to" }), card("b"), look(null, 19, { to: CY }), look("a"), look("b", 21, { answer: { at: 30 } })]);
      await open(shared, ASHA);
      await press(root.querySelector<HTMLElement>(".recap-toggle"));
      const line = "Still waiting for a look: Ben at “Little Harbour is the name we keep comi…”, Cy at this session";
      expect(said()).toBe(line);
      await press([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Copy summary"));
      expect(writeText.mock.calls[0]?.[0]).toContain(`\n\n${line}\n\n## Ideas`);
      await act(() => shared.write([{ op: "set", ...look("a", 20, { answer: { at: 50 } }) }, { op: "del", id: lookId(null, CY.id) }]));
      await settle();
      expect(said()).toBeUndefined();
      await press([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => ["Copy summary", "Copied"].includes(b.textContent?.trim() ?? "")));
      expect(writeText.mock.calls.at(-1)?.[0]).not.toContain("Still waiting");
    } finally { if (nav) Object.defineProperty(navigator, "clipboard", nav); else Reflect.deleteProperty(navigator, "clipboard"); }
  });
  it("names people asked about one card together, this person as you on their own screen, and never more than a few things", () => {
    const text = (c: string) => `Card ${c}`;
    const both = looksOf([card("a"), look("a", 20), look("a", 21, { to: CY })], BEN.id);
    expect(stillLooking(both, text, BEN.id)).toBe("Still waiting for a look: you and Cy at “Card a”");
    expect(stillLooking(both, text)).toBe("Still waiting for a look: Ben and Cy at “Card a”");
    const ids = Array.from({ length: RECAP_LOOKS + 2 }, (_, i) => `c${i}`);
    expect(stillLooking(looksOf(ids.flatMap((c, i) => [card(c), look(c, 20 + i)]), CY.id), text)).toMatch(/“Card c5”, and 2 more$/);
    expect(stillLooking(looksOf([card("a")], BEN.id), text)).toBeNull();
  });
});
