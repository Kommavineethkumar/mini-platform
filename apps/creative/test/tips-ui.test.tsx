// @vitest-environment happy-dom
// Tips while you learn Creative (Labs) in a session: one tip beside the real control, at a quiet moment, gone when the
// person does the thing, shown once, and all off with one press that More › Show tips again undoes. Off by default:
// nothing shows and nothing is kept.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { resetTipsForTest } from "../src/SessionTips";
import { TIP_DONE_MS, TIP_FIRST_MS, TIP_GAP_MS, TIP_SEEN_MS, TIP_SHOW_MS, TIPS_KEY, TIPS_OFF_SAID } from "../src/tips";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[] }));

vi.mock("@mini/sdk", async (original) => {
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
const cardRow = (id: string, text: string, at: number): Row => ({ id, value: { t: "card", text, lane: "ideas", by, at } });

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
    push(row: Row) { list.push(row); for (const cb of watch) cb(); },
    get: (id: string) => list.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  // happy-dom lays nothing out; give every element a box so a tip can find its control.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 100, top: 100, width: 120, height: 32, right: 220, bottom: 132, x: 100, y: 100, toJSON() {} } as DOMRect);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
  fx.settings = {};
  fx.heard = [];
  localStorage.clear();
  resetTipsForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function open(settings: Record<string, unknown>, list: Row[] = []) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
/** Time passes in small steps, each its own act, so what one timer sets up (a render, then the next timer) happens too. */
async function wait(ms: number) {
  for (let left = ms; left >= 0; left -= 100) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(100, Math.max(left, 0))); });
}
const tip = () => document.querySelector<HTMLElement>(".creative-tip");
const kept = () => JSON.parse(localStorage.getItem(TIPS_KEY) ?? "null") as { seen: string[]; done: string[]; off: boolean } | null;
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });

describe("tips while you learn", () => {
  it("shows nothing and keeps nothing while the switch is off", async () => {
    await open({});
    await wait(TIP_FIRST_MS + 2000);
    expect(tip()).toBeNull();
    expect(localStorage.getItem(TIPS_KEY)).toBeNull();
  });

  it("waits for the board to settle, then points at the Add box of an empty board", async () => {
    await open({ labsTips: true });
    await wait(TIP_FIRST_MS - 1000);
    expect(tip()).toBeNull();
    await wait(2000);
    expect(tip()?.dataset.tip).toBe("add");
    expect(tip()?.textContent).toContain("Write an idea here and press Enter");
    expect(root.querySelector(".lane-add textarea[data-tip-lit]")).not.toBeNull();
    expect(document.querySelector(".creative-tip-said")?.textContent).toBe("Tip: Write an idea here and press Enter. Everyone sees it as you add it.");
    await wait(TIP_SEEN_MS);
    expect(kept()?.seen).toEqual(["add"]);
  });

  it("turns into a tick and goes when the person does what it says", async () => {
    const room = await open({ labsTips: true });
    await wait(TIP_FIRST_MS + 1000);
    expect(tip()?.dataset.tip).toBe("add");
    await act(() => { room.push(cardRow("c1", "Hack week", Date.now())); });
    await wait(0);
    expect(tip()?.textContent).toContain("That's it");
    expect(root.querySelector("[data-tip-lit]")).toBeNull();
    await wait(TIP_DONE_MS * 3);
    expect(tip()).toBeNull();
    expect(kept()?.done).toContain("add");
  });

  it("waits out of sight while a menu is open: no ring without its tip, and nothing following the control", async () => {
    await open({ labsTips: true });
    await wait(TIP_FIRST_MS + 1000);
    expect(root.querySelector("[data-tip-lit]")).not.toBeNull();
    const more = () => root.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
    await click(more());
    await wait(100);
    expect(tip()?.classList.contains("resting")).toBe(true);
    expect(root.querySelector("[data-tip-lit]")).toBeNull();
    const frames = vi.spyOn(globalThis, "requestAnimationFrame");
    await wait(500);
    expect(frames).not.toHaveBeenCalled();
    await click(more());
    await wait(100);
    expect(tip()?.classList.contains("resting")).toBe(false);
    expect(root.querySelector(".lane-add textarea[data-tip-lit]")).not.toBeNull();
  });

  it("never teaches what the person already did", async () => {
    await open({ labsTips: true }, [cardRow("c1", "Hack week", 1)]);
    await wait(TIP_FIRST_MS + 1000);
    expect(tip()?.dataset.tip).not.toBe("add");
    expect(kept()?.done).toContain("add");
  });

  it("goes by itself after a while and does not come back", async () => {
    await open({ labsTips: true });
    await wait(TIP_FIRST_MS + 1000);
    expect(tip()).not.toBeNull();
    await wait(TIP_SHOW_MS + TIP_DONE_MS * 2);
    expect(tip()).toBeNull();
    await wait(60_000);
    expect(tip()).toBeNull();
  });

  it("turns every tip off with one press, and More › Show tips again brings them back", async () => {
    await open({ labsTips: true });
    await wait(TIP_FIRST_MS + 1000);
    await click(tip()?.querySelector(".tip-off"));
    expect([...root.querySelectorAll("[role=status]")].some((e) => e.textContent === TIPS_OFF_SAID)).toBe(true);
    await wait(TIP_DONE_MS * 3);
    expect(tip()).toBeNull();
    expect(kept()?.off).toBe(true);
    const more = [...root.querySelectorAll<HTMLElement>("header.bar button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === "More");
    await click(more);
    const again = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Show tips again");
    await click(again);
    expect(kept()?.off).toBe(false);
    // Shown but not done: offered again, after the pause every tip leaves before the next.
    await wait(TIP_GAP_MS + 1000);
    expect(tip()?.dataset.tip).toBe("add");
  });

  it("closes on Escape without taking the keyboard", async () => {
    await open({ labsTips: true });
    await wait(TIP_FIRST_MS + 1000);
    const before = document.activeElement;
    expect(tip()).not.toBeNull();
    await act(() => { tip()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(before);
    await wait(TIP_DONE_MS * 2);
    expect(tip()).toBeNull();
  });
});
