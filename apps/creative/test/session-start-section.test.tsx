// @vitest-environment happy-dom
// The start section and the time left: the minutes cross-fade quietly when they change (never on first render, and a
// screen reader is not told each minute); when a running session ends, the section with Start again eases in, and the
// recap stays where it was. Reduced motion holds both still.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { timerLast, TIMER_LAST_SAID, type Opening } from "../src/model";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      settings: {},
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: vi.fn(async () => ({ ok: true })),
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
      end: vi.fn(async () => ({ ok: true })),
      takeOver: vi.fn(async () => ({ ok: true })),
      passHost: vi.fn(async () => ({ ok: true })),
      setTimer: vi.fn(async () => ({ ok: true })),
      clearTimer: vi.fn(async () => ({ ok: true })),
      raiseHand: vi.fn(() => true),
      react: vi.fn(() => true),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (spotlight: string | null = null): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: true },
});

type Row = { id: string; value: unknown; pending?: boolean };

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 16, 15, 0);
const scheduled: Opening = { session: "x1", title: "Offsite ideas", kind: "brainstorm", starts: T0, ends: T0 + 30 * MIN };

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 + 18 * MIN, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
});

const card = { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } };
async function open(opening: Opening, entries: Row[] = []) {
  fx.room = fakeRoom(entries);
  await act(async () => { render(<Session opening={opening} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const line = () => root.querySelector<HTMLElement>(".session-time");
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

const tick = () => line()?.querySelector(".session-time-tick");
const status = () => line()?.querySelector("[role=status]")?.textContent;
const section = () => root.querySelector<HTMLElement>("section.start");
const ended = () => ({ ...idle(), phase: "ended", state: { ...(hosting().state as object), endedAt: T0 + 20 * MIN } });

it("cross-fades the minutes when they change, not on first render, and says nothing each minute", async () => {
  await open(scheduled);
  await live(hosting());
  expect(line()?.textContent).toContain("12 min left");
  expect(tick()).toBeFalsy();
  expect(status()).toBe("");
  await wait(MIN);
  expect(tick()?.textContent).toBe("11 min left");
  expect(status()).toBe("");
  await wait(MIN);
  expect(tick()?.textContent).toBe("10 min left");
  expect(line()?.querySelectorAll(".session-time-tick")).toHaveLength(1);
  expect(status()).toBe("");
});

it("eases the start section in when a running session ends, and keeps the recap", async () => {
  await open(scheduled, [card]);
  expect(section()?.classList.contains("start-in")).toBe(false);
  expect(root.querySelector("section.recap")).not.toBeNull();
  await live(hosting());
  expect(section()).toBeNull();
  await live(ended());
  expect(section()?.classList.contains("start-in")).toBe(true);
  expect(section()?.querySelector("button.start-now")?.textContent).toContain("Start again");
  expect(root.querySelector("section.recap")).not.toBeNull();
  // What next is beside it now, the one filled button, and not at the foot of the recap as well.
  const next = () => [...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "What next");
  expect(next()).toHaveLength(1);
  expect(section()?.contains(next()[0] ?? null)).toBe(true);
  expect(section()?.querySelectorAll("button.primary")).toHaveLength(1);
  // Later updates keep it as it is, and starting again clears it.
  await live({ ...ended() });
  expect(section()?.classList.contains("start-in")).toBe(true);
  await live(hosting());
  expect(section()).toBeNull();
});

it("says once that the session started and that it ended, but not on opening one already running", async () => {
  const said = () => root.querySelector("main.creative-app > .sr-only[role=status]")?.textContent;
  await open(scheduled, [card]);
  expect(said()).toBe("");
  await live(hosting());
  await wait(0);
  expect(said()).toBe("The session has started.");
  await live({ ...hosting() });
  await wait(0);
  expect(said()).toBe("The session has started.");
  await live(ended());
  await wait(0);
  expect(said()).toBe("The session has ended.");
  await live(hosting());
  await wait(0);
  expect(said()).toBe("The session has started.");
  await act(() => render(null, root));
  fx.snap = hosting();
  await open(scheduled, [card]);
  await wait(0);
  expect(said()).toBe("");
});

it("does not ease in a session that was already over when opened", async () => {
  fx.snap = ended();
  await open(scheduled, [card]);
  expect(section()?.textContent).toContain("This session has ended.");
  expect(section()?.classList.contains("start-in")).toBe(false);
});

it("says once that it has ended: below for whoever can start it again, in the bar for everybody else", async () => {
  fx.snap = ended();
  await open(scheduled, [card]);
  expect(section()?.textContent).toMatch(/This session has ended\.It ran .+\. The cards and the recap stay here\./);
  expect(root.querySelector('.live-bar[data-phase="ended"]')).toBeNull();
  await live({ ...ended(), canStart: false });
  expect(section()).toBeNull();
  expect(root.querySelector('.live-bar[data-phase="ended"]')?.textContent).toContain("Ended");
});

it("uses token timings and holds still under reduced motion", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toContain(".creative-app .start.start-in { animation: creative-in var(--dur-enter) var(--ease) both; }");
  expect(css).toContain(".creative-app .session-time-tick { animation: creative-fade var(--dur-base) var(--ease); }");
  const reduced = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  expect(reduced).toContain(".creative-app .start.start-in, .creative-app .session-time-tick { transition: none; animation: none; }");
  expect(css).toContain(':root[data-motion="reduced"] .creative-app .start.start-in, :root[data-motion="reduced"] .creative-app .session-time-tick { transition: none; animation: none; }');
});

it("is one slim line with the same button once the session holds cards, and has its explanation back when it is empty", async () => {
  await open({ session: "x1", title: "Offsite ideas", kind: "brainstorm" }, [card]);
  expect(section()?.classList.contains("slim")).toBe(true);
  expect(section()?.querySelector(":scope > div")?.textContent).toBe("This session has not started.");
  const start = section()?.querySelector<HTMLButtonElement>("button.start-now");
  expect(start?.textContent).toBe("Start session");
  expect(start?.title).toBe("Starting keeps the time and adds a timer.");
  await act(() => render(null, root));
  await open({ session: "x1", title: "Offsite ideas", kind: "brainstorm" });
  expect(section()?.classList.contains("slim")).toBe(false);
  expect(section()?.textContent).toContain("Starting keeps the time and adds a timer.");
});

it("waits to become slim until nobody is typing, so the field does not move under the first card", async () => {
  const rows: Row[] = [];
  await open({ session: "x1", title: "Offsite ideas", kind: "brainstorm" }, rows);
  const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
  field?.focus();
  await act(() => { rows.push(card); (fx.room as ReturnType<typeof fakeRoom>).change(); });
  expect(root.querySelector('[data-card="c1"]')).toBeTruthy();
  expect(section()?.classList.contains("slim")).toBe(false);
  await act(async () => { field?.blur(); });
  await wait(1);
  expect(section()?.classList.contains("slim")).toBe(true);
});

it("stays where it is while Undo is offered over the foot of the board, and gives its place to a line that says more", async () => {
  await open({ session: "x1", title: "Offsite ideas", kind: "brainstorm" }, [card, { ...card, id: "c2", value: { ...card.value, text: "Customer day" } }]);
  const screen = root.querySelector<HTMLElement>("main.session") as HTMLElement, lines = () => [...screen.children].filter((n) => n.matches(".creative-notice-slot, .start"));
  const before = section(), above = [...screen.children], remove = async (id: string) => {
    const c = root.querySelector<HTMLElement>(`[data-card="${id}"]`) as HTMLElement;
    await act(async () => { c.focus(); c.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); });
  };
  expect(lines()).toEqual([before]);
  await remove("c1");
  await vi.waitFor(() => expect(root.querySelector(".creative-undo-float .creative-undo")?.textContent).toContain("Undo"));
  // Nothing came or went among the screen's own parts, so nothing moved; it is read out as before.
  expect(section()).toBe(before);
  expect(above.every((n, i) => screen.children[i] === n) && screen.children.length === above.length).toBe(true);
  expect(root.querySelector(".creative-undo-float [aria-live=polite]")?.textContent).toContain("Card deleted");
  (fx.room as ReturnType<typeof fakeRoom>).batch.mockImplementationOnce(async () => { throw new Error("No network"); });
  await remove("c2");
  await vi.waitFor(() => expect(lines()[0]?.textContent).toContain("The card was not deleted"));
  expect([section(), lines().length, lines()[0]?.classList.contains("in-place")]).toEqual([null, 1, true]);
  // What went wrong is the one thing said then.
  expect(root.querySelector(".creative-undo")).toBeNull();
  await act(async () => { lines()[0]?.querySelector<HTMLButtonElement>(".mini-banner-dismiss button")?.click(); });
  await vi.waitFor(() => expect(section()?.classList.contains("slim")).toBe(true));
  expect(lines()).toEqual([section()]);
});

describe("the host's timer, to be read from across a room", () => {
  const withTimer = (minutes: number, ago = 0) => ({ ...hosting(), state: { ...(hosting().state as object), timer: { label: "", startedAt: Date.now() - ago, endsAt: Date.now() - ago + minutes * MIN } } });
  const last = () => root.querySelector<HTMLElement>(".live-bar + .timer-last");
  const said = () => root.querySelector("main.creative-app > .sr-only[role=status]")?.textContent;
  it("marks its last minute and says it once, and leaves the end to Time is up", async () => {
    await open({ session: "x1", title: "Offsite ideas", kind: "brainstorm" }, [card]);
    await live(withTimer(3));
    expect(last()?.hasAttribute("data-last")).toBe(false);
    await wait(2 * MIN + 10);
    expect(last()?.hasAttribute("data-last")).toBe(true);
    expect(said()).toBe(TIMER_LAST_SAID);
    await wait(MIN);
    expect(last()?.hasAttribute("data-last")).toBe(false);
    expect(root.querySelector(".live-timer")?.getAttribute("data-done")).toBe("true");
    // Another timer begins plain again.
    await live(withTimer(5));
    expect(last()?.hasAttribute("data-last")).toBe(false);
  });
  it("shows it to someone who joins in the last minute without reading it out", async () => {
    fx.snap = withTimer(3, 2.5 * MIN);
    await open({ session: "x1", title: "Offsite ideas", kind: "brainstorm" }, [card]);
    expect(last()?.hasAttribute("data-last")).toBe(true);
    expect(said()).not.toBe(TIMER_LAST_SAID);
  });
  it("has no last minute when it is a minute long", () => {
    expect(timerLast({ startedAt: 0, endsAt: MIN }, 10)).toEqual({ last: false, next: null });
    expect(timerLast({ startedAt: 0, endsAt: 3 * MIN }, MIN)).toEqual({ last: false, next: MIN });
    expect(timerLast({ startedAt: 0, endsAt: 3 * MIN }, 2 * MIN)).toEqual({ last: true, next: MIN });
    expect(timerLast(null, 0)).toEqual({ last: false, next: null });
  });
});
