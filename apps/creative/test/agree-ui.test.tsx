// @vitest-environment happy-dom
// Agree together (Labs) on the screen: a card goes on the table from its menu, everyone here holds a button cut into
// one segment per person to agree, and whoever runs the session decides it. Off by default: nothing shows.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { agreeId, CALL_ID, sealedId } from "../src/agree";

const fx = vi.hoisted(() => ({ presence: [] as unknown[], room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[] }));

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
    entries: () => [...list], arrangement: () => ({}), presence: () => fx.presence, setPresence: vi.fn(), arrange: async () => {},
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
  fx.presence = [];
  vi.restoreAllMocks();
});
// Cards on the board, not the copies a leaving card draws while it goes.
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;

async function open(settings: Record<string, unknown>, list: Row[], ends?: number) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  const opening = ends === undefined ? { session: "x1", title: "Offsite ideas", kind: "brainstorm" as const } : { session: "x1", title: "Offsite ideas", kind: "brainstorm" as const, starts: ends - 60 * 60_000, ends };
  await act(async () => { render(<Session opening={opening} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const t0 = Date.now() - 200_000;
const rows = (): Row[] => [
  cardRow("c1", "Weekly demo", t0, ben),
  cardRow("c2", "Team lunch", t0 + 60_000),
  cardRow("c3", "Office plants", t0 + 120_000, ben),
];
const call = (card: string, who = by): Row => ({ id: CALL_ID, value: { t: "call", card, by: who, at: t0 + 150_000 } });
const agreed = (card: string, who = by): Row => ({ id: agreeId(card, who.id), value: { t: "agree", card, by: who, at: t0 + 160_000 } });
const named = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === name);
const button = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const bar = () => root.querySelector<HTMLElement>(".agree-bar");
const hold = () => root.querySelector<HTMLButtonElement>(".agree-hold");
const count = () => root.querySelector(".agree-count")?.textContent;
const press = (type: string) => act(async () => { hold()?.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0 })); });

describe("agree together", () => {
  it("changes nothing while the switch is off, even with a card on the table", async () => {
    await open({}, [...rows(), call("c2")]);
    expect(bar()).toBeNull();
    await click(named("More for Team lunch"));
    expect(items().some((i) => i.textContent?.includes("table"))).toBe(false);
  });

  it("puts a card on the table from its menu", async () => {
    const room = await open({ labsAgree: true }, rows());
    await click(named("More for Team lunch"));
    await click(items().find((i) => i.textContent?.trim() === "Put on the table"));
    expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: CALL_ID, value: expect.objectContaining({ t: "call", card: "c2", by }) }]);
    await act(async () => { await Promise.resolve(); });
    expect(said()).toBe("On the table: Team lunch. Everyone here can hold to agree.");
  });

  it("starts again with nobody agreeing when another card goes on the table", async () => {
    const room = await open({ labsAgree: true }, [...rows(), call("c2"), agreed("c2", ben)]);
    await click(named("More for Weekly demo"));
    await click(items().find((i) => i.textContent?.trim() === "Put on the table"));
    expect(room.batch).toHaveBeenCalledWith([
      { op: "del", id: agreeId("c2", "ben") },
      { op: "set", id: CALL_ID, value: expect.objectContaining({ card: "c1" }) },
    ]);
  });

  it("shows the card on the table, and a keyboard press agrees at once", async () => {
    const room = await open({ labsAgree: true }, [...rows(), call("c2")]);
    expect(bar()?.querySelector(".agree-card")?.textContent).toBe("Team lunch");
    expect(bar()?.querySelector(".agree-label")?.textContent).toBe("On the table · put there by Rico");
    expect(count()).toBe("Nobody has agreed yet");
    expect(root.querySelectorAll(".agree-seg")).toHaveLength(1);
    expect(button("Decide now")?.hasAttribute("disabled")).toBe(true);
    await click(hold());
    expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: agreeId("c2", "me"), value: expect.objectContaining({ t: "agree", card: "c2", by }) }]);
  });

  it("agrees with a pointer only once the button is held until it fills", async () => {
    const room = await open({ labsAgree: true }, [...rows(), call("c2")]);
    vi.useFakeTimers();
    try {
      await press("pointerdown");
      expect(hold()?.textContent).toContain("Keep holding");
      expect(root.querySelector(".agree-seg.mine.filling")).not.toBeNull();
      await act(async () => { vi.advanceTimersByTime(400); });
      await press("pointerup");
      expect(room.batch).not.toHaveBeenCalled();
      expect(root.querySelector(".agree-how")?.textContent).toBe("Hold the button until it fills to agree.");
      await press("pointerdown");
      await act(async () => { vi.advanceTimersByTime(900); });
      expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: agreeId("c2", "me"), value: expect.objectContaining({ t: "agree" }) }]);
    } finally { vi.useRealTimers(); }
  });

  it("fills a segment for each person who agrees, and lets you take yours back", async () => {
    const room = await open({ labsAgree: true }, [...rows(), call("c2"), agreed("c2", ben), agreed("c2")]);
    expect(count()).toBe("Everyone here agrees");
    expect(root.querySelectorAll(".agree-seg")).toHaveLength(2);
    expect(root.querySelectorAll(".agree-seg.yes")).toHaveLength(2);
    expect(hold()).toBeNull();
    expect(bar()?.querySelector(".agree-meter")?.textContent).toContain("You agree");
    await click(button("Take it back"));
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: agreeId("c2", "me") }]);
  });

  it("asks nobody who can only look", async () => {
    fx.presence = [{ id: "ben", name: "Ben", role: "member", hue: 1 }, { id: "vera", name: "Vera", role: "viewer", hue: 2 }];
    await open({ labsAgree: true }, [...rows(), call("c2"), agreed("c2", ben), agreed("c2")]);
    expect(count()).toBe("All 2 here agree");
    expect(root.querySelectorAll(".agree-seg")).toHaveLength(2);
  });

  it("decides the card with who agreed, and moves it to Decided", async () => {
    const room = await open({ labsAgree: true }, [...rows(), call("c2"), agreed("c2", ben), agreed("c2")]);
    expect(bar()?.classList.contains("all")).toBe(true);
    await click(button("Decide"));
    expect(room.batch).toHaveBeenCalledWith([
      { op: "set", id: sealedId("c2"), value: expect.objectContaining({ t: "sealed", card: "c2", with: [ben, by], by }) },
      { op: "del", id: CALL_ID },
      { op: "del", id: agreeId("c2", "ben") },
      { op: "del", id: agreeId("c2", "me") },
    ]);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(room.patch).toHaveBeenCalledWith("c2", { lane: "decided" }, expect.anything());
    await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
    expect(said()).toBe("Decided and moved to Decided: Team lunch. 2 people agreed.");
  });

  it("takes the card off the table with its agreements", async () => {
    const room = await open({ labsAgree: true }, [...rows(), call("c2"), agreed("c2", ben)]);
    await click(button("Take it off the table"));
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: CALL_ID }, { op: "del", id: agreeId("c2", "ben") }]);
  });

  it("marks a decided card with who agreed, and does not offer it for the table again", async () => {
    const sealed: Row = { id: sealedId("c1"), value: { t: "sealed", card: "c1", with: [ben, by], by, at: t0 + 170_000 } };
    await open({ labsAgree: true }, [...rows(), sealed]);
    const mark = root.querySelector(".seal-mark");
    expect(mark?.querySelector("[aria-hidden='true']:not(svg)")?.textContent).toBe("Agreed by Ben and Rico");
    expect(mark?.querySelector(".sr-only")?.textContent).toBe("Agreed by Ben and Rico");
    await click(named("More for Weekly demo"));
    expect(items().some((i) => i.textContent?.trim() === "Put on the table")).toBe(false);
  });

  it("shows where the room is on a board that is read only, with nothing to press", async () => {
    fx.settings = { labsAgree: true };
    const room = fakeRoom([...rows(), call("c2"), agreed("c2", ben)]);
    room.readOnly = true;
    fx.room = room;
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(bar()).not.toBeNull();
    expect(hold()).toBeNull();
    expect(button("Decide")).toBeUndefined();
    expect(button("Take it off the table")).toBeUndefined();
  });
});
