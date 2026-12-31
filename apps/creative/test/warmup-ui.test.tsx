// @vitest-environment happy-dom
// Warm-ups (Labs) on the screen: whoever runs the session deals a quick game from More, everyone answers in a panel above
// the board and sees the room answer as it happens, and when it is over its result goes on the board as one card. Off by
// default: the menu offers no warm-up and none shows.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerId, resultCardId, WARMUP_ID } from "../src/warmup";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[], here: [] as unknown[] }));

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
    entries: () => [...list], arrangement: () => ({}), presence: () => [...fx.here], setPresence: vi.fn(), arrange: async () => {},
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
  fx.here = [];
  vi.restoreAllMocks();
});
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>, list: Row[], planned?: { starts: number; ends: number }) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm", ...planned }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const KEY = "abc123xyz0";
const warmRow = (over: Record<string, unknown> = {}): Row => {
  const now = Date.now();
  return { id: WARMUP_ID, value: { t: "warmup", key: KEY, game: "pair", ask: "Coffee or tea?", options: ["Coffee", "Tea"], starts: now - 5000, ends: now + 25_000, by, at: now - 5000, ...over } };
};
const pickRow = (who: { id: string; name: string }, pick: number, ago = 1000): Row => ({ id: answerId(KEY, who.id), value: { t: "warm", key: KEY, pick, by: who, at: Date.now() - ago } });
const menu = async (label: string) => {
  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
  await act(() => { items().find((i) => i.textContent?.includes(label))?.click(); });
};

describe("warm-ups", () => {
  it("offers no warm-up and shows none while the switch is off", async () => {
    await open({}, [cardRow("c1", "Hack week", 10), warmRow()]);
    expect(root.querySelector(".warm")).toBeNull();
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes("Warm up"))).toBe(false);
  });

  it("deals a prompt for the session and starts it for everyone with one press", async () => {
    const room = await open({ labsWarmups: true }, [cardRow("c1", "Hack week", 10)]);
    await menu("Warm up");
    expect(items().map((i) => i.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("This or that"), expect.stringContaining("Quick poll"), expect.stringContaining("One word")]));
    await act(() => { items().find((i) => i.textContent?.includes("This or that"))?.click(); });
    const deal = root.querySelector(".warm-deal");
    expect(deal).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('input[aria-label="What the warm-up asks"]')?.value).toBe("Safe bets or wild ideas today?");
    const start = [...root.querySelectorAll<HTMLButtonElement>(".warm-deal button")].find((b) => b.textContent?.includes("Start for everyone"));
    expect(document.activeElement).toBe(start);
    await act(() => { [...root.querySelectorAll<HTMLButtonElement>(".warm-deal button")].find((b) => b.textContent?.includes("Shuffle"))?.click(); });
    expect(root.querySelector<HTMLInputElement>('input[aria-label="What the warm-up asks"]')?.value).toBe("Many ideas or a few good ones?");
    await act(() => { start?.click(); });
    const sent = room.update.mock.calls.at(-1) as unknown as [string, { t: string; game: string; ask: string; options: string[]; starts: number; ends: number }];
    expect(sent[0]).toBe(WARMUP_ID);
    expect(sent[1]).toMatchObject({ t: "warmup", game: "pair", ask: "Many ideas or a few good ones?", options: ["Many ideas", "A few good ones"] });
    expect(sent[1].ends - sent[1].starts).toBe(30_000);
    expect(root.querySelector(".warm-deal")).toBeNull();
  });

  it("shows the room's picks live, and your pick goes under your own name", async () => {
    const room = await open({ labsWarmups: true }, [warmRow(), pickRow(ben, 1)]);
    const panel = root.querySelector(".warm");
    expect(panel?.classList.contains("on")).toBe(true);
    expect(panel?.querySelector(".warm-ask")?.textContent).toBe("Coffee or tea?");
    expect(panel?.textContent).toContain("1 person has answered");
    expect(panel?.querySelector('[role="timer"]')).not.toBeNull();
    const tea = root.querySelector<HTMLButtonElement>('.warm-side[aria-label="Tea, 1 picked"]');
    expect(tea).not.toBeNull();
    await act(() => { tea?.click(); });
    expect(room.update).toHaveBeenCalledWith(answerId(KEY, "me"), expect.objectContaining({ t: "warm", key: KEY, pick: 1, by }));
  });

  it("says who picked the same, and leans the rope towards the side more picked", async () => {
    await open({ labsWarmups: true }, [warmRow(), pickRow(ben, 0), pickRow(by, 0), pickRow({ id: "asha", name: "Asha" }, 1)]);
    expect(root.querySelector(".warm-you")?.textContent).toBe("You and Ben picked Coffee.");
    const knot = root.querySelector<HTMLElement>(".warm-knot");
    expect(Number(knot?.style.getPropertyValue("--lean"))).toBeCloseTo(1 / 3, 3);
    expect(root.querySelector('.warm-side[aria-pressed="true"]')?.textContent).toContain("Coffee");
  });

  it("puts the result on the board once it is over, as one card, for whoever started it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const now = Date.now();
      const room = await open({ labsWarmups: true }, [warmRow({ starts: now - 40_000, ends: now - 10_000 }), pickRow(ben, 1, 20_000)]);
      expect(root.querySelector(".warm")?.classList.contains("over")).toBe(true);
      await act(async () => { vi.advanceTimersByTime(3500); await Promise.resolve(); });
      const call = room.batch.mock.calls.at(-1) as unknown as [{ op: string; id: string; value: { t: string; text?: string; lane?: string; landed?: boolean } }[]];
      expect(call[0][0]).toMatchObject({ op: "set", id: resultCardId(KEY), value: { t: "card", text: "Warm-up · Coffee or tea? Tea 1, Coffee 0", lane: "ideas" } });
      expect(call[0][1]).toMatchObject({ op: "set", id: WARMUP_ID, value: { t: "warmup", landed: true } });
    } finally { vi.useRealTimers(); }
  });

  it("leaves no card behind when nobody answered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const now = Date.now();
      const room = await open({ labsWarmups: true }, [warmRow({ starts: now - 40_000, ends: now - 10_000 })]);
      expect(root.querySelector(".warm")?.classList.contains("over")).toBe(true);
      await act(async () => { vi.advanceTimersByTime(12_000); await Promise.resolve(); });
      expect(room.batch).not.toHaveBeenCalled();
      expect(root.querySelector(".warm-landed")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("starts Idea sprint with one press too", async () => {
    const room = await open({ labsWarmups: true }, [cardRow("c1", "Hack week", 10)]);
    await menu("Warm up");
    await act(() => { items().find((i) => i.textContent?.includes("Idea sprint"))?.click(); });
    await act(() => { [...root.querySelectorAll<HTMLButtonElement>(".warm-deal button")].find((b) => b.textContent?.includes("Start for everyone"))?.click(); });
    expect(room.update.mock.calls.at(-1)).toMatchObject([WARMUP_ID, { t: "warmup", game: "sprint", goal: expect.any(Number) }]);
    expect(root.querySelector(".warm-deal")).toBeNull();
  });

  it("finishes early from the panel, for whoever runs the session", async () => {
    const room = await open({ labsWarmups: true }, [warmRow()]);
    const finish = [...root.querySelectorAll<HTMLButtonElement>(".warm button")].find((b) => b.textContent === "Finish now");
    await act(() => { finish?.click(); });
    const sent = room.update.mock.calls.at(-1) as unknown as [string, { ends: number }];
    expect(sent[0]).toBe(WARMUP_ID);
    expect(sent[1].ends).toBeLessThanOrEqual(Date.now());
  });

  it("says a new warm-up once when it starts", async () => {
    const list: Row[] = [cardRow("c1", "Hack week", 10)];
    const room = await open({ labsWarmups: true }, list);
    await settle();
    list.push(warmRow({ game: "word", ask: "One word for your week", options: undefined }));
    const second = list[1];
    if (second) delete (second.value as { options?: unknown }).options;
    await act(() => { room.change(); });
    await settle();
    expect(said()).toBe("A warm-up has started: One word. One word for your week");
    expect(root.querySelector('input[aria-label="Your word"]')).not.toBeNull();
  });
  it("runs an idea sprint where each idea goes straight onto the board, and the meter fills towards the goal", async () => {
    const now = Date.now();
    const room = await open({ labsWarmups: true }, [
      warmRow({ game: "sprint", ask: "Names for this project", options: undefined, goal: 10, starts: now - 5000, ends: now + 115_000 }),
      cardRow("i1", "Nimbus", now - 3000, ben), cardRow("i2", "Lantern", now - 2000),
    ].map((r) => { if (r.id === WARMUP_ID) delete (r.value as { options?: unknown }).options; return r; }));
    const meter = root.querySelector('.warm-goal[role="img"]');
    expect(meter?.getAttribute("aria-label")).toBe("2 of 10 ideas");
    expect(root.querySelectorAll(".warm-dot")).toHaveLength(2);
    expect(root.querySelector(".warm-tally")?.textContent).toContain("Ben");
    const box = root.querySelector<HTMLInputElement>('input[aria-label="An idea"]');
    expect(box).not.toBeNull();
    await act(() => { if (box) { box.value = "Quarry"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
    await act(() => { root.querySelector<HTMLFormElement>(".warm-say")?.requestSubmit(); });
    const wrote = [...room.update.mock.calls, ...room.batch.mock.calls].flat(2) as unknown[];
    expect(JSON.stringify(wrote)).toContain('"text":"Quarry"');
    expect(document.activeElement).toBe(box);
  });

  it("keeps the idea someone is still writing when the sprint's time is up, until it is added", async () => {
    const now = Date.now();
    const sprint = warmRow({ game: "sprint", ask: "Names for this project", goal: 10, starts: now - 5000, ends: now + 300 });
    delete (sprint.value as { options?: unknown }).options;
    const list = [sprint, cardRow("i1", "Nimbus", now - 3000, ben)];
    const room = await open({ labsWarmups: true }, list);
    const box = root.querySelector<HTMLInputElement>('input[aria-label="An idea"]');
    box?.focus();
    await act(() => { if (box) { box.value = "Quarr"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(root.querySelector(".warm")?.classList.contains("over")).toBe(true);
    expect(box?.isConnected).toBe(true);
    expect(document.activeElement).toBe(box);
    expect(root.querySelector(".warm")?.textContent).toContain("Time is up. You can still add this idea.");
    // The result landing does not fold the panel over the words.
    sprint.value = { ...(sprint.value as object), landed: true };
    await act(() => { room.change(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 1700)); });
    expect(root.querySelector(".warm")?.classList.contains("folded")).toBe(false);
    await act(() => { root.querySelector<HTMLFormElement>(".warm-say")?.requestSubmit(); });
    expect(JSON.stringify([...room.update.mock.calls, ...room.batch.mock.calls])).toContain('"text":"Quarr"');
    expect(root.querySelector(".warm-say")).toBeNull();
    expect(root.querySelector(".warm")?.classList.contains("folded")).toBe(true);
    expect(document.activeElement).toBe(root.querySelector("section.warm"));
  });

  it("hands the pen to whoever's turn it is, and everyone else sees them writing", async () => {
    const now = Date.now();
    const pen = (turns: { id: string; name: string }[]) => {
      const row = warmRow({ game: "pen", ask: "A rainy Tuesday", turns, starts: now - 2000, ends: now + 78_000 });
      delete (row.value as { options?: unknown }).options;
      return row;
    };
    const room = await open({ labsWarmups: true }, [pen([by, ben, by, ben])]);
    expect(root.querySelector(".warm-turns li.now")?.textContent).toContain("Rico, holds the pen");
    expect(root.querySelector(".warm-you")?.textContent).toBe("You have the pen.");
    const box = root.querySelector<HTMLInputElement>('input[aria-label="Your line"]');
    expect(document.activeElement).toBe(box);
    await act(() => { if (box) { box.value = "It was raining."; box.dispatchEvent(new Event("input", { bubbles: true })); } });
    const send = [...root.querySelectorAll<HTMLButtonElement>(".warm-say button")].find((b) => b.textContent?.includes("Pass to Ben"));
    expect(send).not.toBeUndefined();
    await act(() => { send?.click(); });
    expect(room.update).toHaveBeenCalledWith(answerId(KEY, "me", 0), expect.objectContaining({ t: "warm", key: KEY, line: "It was raining.", n: 0, by }));

    await act(() => render(null, root));
    await open({ labsWarmups: true }, [pen([ben, by, ben, by])]);
    expect(root.querySelector('input[aria-label="Your line"]')).toBeNull();
    expect(root.querySelector(".warm-line-wait")?.textContent).toContain("Ben is writing");
  });

  it("hands the keyboard from Say it to Change my word, which takes its place", async () => {
    const list = [cardRow("c1", "Hack week", 10), warmRow({ game: "word", ask: "Today in a word?" })];
    const room = await open({ labsWarmups: true }, list);
    const box = root.querySelector<HTMLInputElement>('input[aria-label="Your word"]');
    await act(() => { if (box) { box.value = "Sunny"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
    const sayIt = root.querySelector<HTMLButtonElement>(".warm-say button");
    sayIt?.focus();
    expect(document.activeElement).toBe(sayIt);
    await act(() => { sayIt?.click(); });
    list.push({ id: answerId(KEY, by.id), value: { t: "warm", key: KEY, word: "Sunny", by, at: Date.now() } });
    await act(() => { room.change(); });
    await settle();
    expect(box?.isConnected).toBe(false);
    expect(document.activeElement?.textContent).toBe("Change my word");
  });

  it("keeps the keyboard on the warm-up when time is up, never on a card where letters are shortcuts", async () => {
    const now = Date.now();
    await open({ labsWarmups: true }, [cardRow("c1", "Hack week", 10), warmRow({ game: "word", ask: "Today in a word?", starts: now - 10_000, ends: now + 300 })]);
    const box = root.querySelector<HTMLInputElement>('input[aria-label="Your word"]');
    box?.focus();
    expect(document.activeElement).toBe(box);
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(box?.isConnected).toBe(false);
    expect(document.activeElement).toBe(root.querySelector("section.warm"));
  });

  it("keeps the keyboard on the warm-up when its answers are turned off under it", async () => {
    const now = Date.now();
    await open({ labsWarmups: true }, [warmRow({ starts: now - 10_000, ends: now + 300 })]);
    const tea = root.querySelector<HTMLButtonElement>(".warm-side");
    tea?.focus();
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(tea?.disabled).toBe(true);
    expect(document.activeElement).toBe(root.querySelector("section.warm"));
  });

  it("offers Pass the pen only when someone else is here", async () => {
    await open({ labsWarmups: true }, [cardRow("c1", "Hack week", 10)]);
    await menu("Warm up");
    const pen = items().find((i) => i.textContent?.includes("Pass the pen"));
    expect(pen?.textContent).toContain("Needs someone else here");
    expect(pen?.getAttribute("aria-disabled") === "true" || pen?.hasAttribute("disabled")).toBe(true);
    expect(items().some((i) => i.textContent?.includes("Idea sprint"))).toBe(true);
  });
  it("offers a warm-up on an empty board once someone else is here, and one press deals it", async () => {
    fx.here = [{ id: "ben", name: "Ben", role: "member", hue: 2, session: "ben-1", at: Date.now() }];
    await open({ labsWarmups: true }, []);
    const offer = root.querySelector('.warm-offer[aria-label="Start with a warm-up"]');
    expect(offer?.textContent).toContain("Ben is here.");
    expect(offer?.querySelector('[data-peer-hue="2"]')).not.toBeNull();
    await act(() => { [...root.querySelectorAll<HTMLButtonElement>(".warm-offer button")].find((b) => b.textContent?.includes("Idea sprint"))?.click(); });
    expect(root.querySelector(".warm-offer")).toBeNull();
    expect(root.querySelector(".warm-deal")).not.toBeNull();
  });

  it("makes no offer when alone, on a board with cards, or after Not now", async () => {
    await open({ labsWarmups: true }, []);
    expect(root.querySelector(".warm-offer")).toBeNull();
    await act(() => render(null, root));
    fx.here = [{ id: "ben", name: "Ben", role: "member", hue: 2, session: "ben-1", at: Date.now() }];
    await open({ labsWarmups: true }, [cardRow("c1", "Hack week", 10)]);
    expect(root.querySelector(".warm-offer")).toBeNull();
    await act(() => render(null, root));
    await open({ labsWarmups: true }, []);
    await act(() => { root.querySelector<HTMLButtonElement>('.warm-offer button[aria-label="Not now"]')?.click(); });
    expect(root.querySelector(".warm-offer")).toBeNull();
  });

  it("folds the result to one line once it is on the board, and opens again from the arrow", async () => {
    const now = Date.now();
    await open({ labsWarmups: true }, [warmRow({ starts: now - 40_000, ends: now - 10_000, landed: true }), pickRow(ben, 1, 20_000)]);
    const panel = root.querySelector(".warm");
    expect(panel?.classList.contains("folded")).toBe(true);
    expect(root.querySelector(".warm-summary")?.textContent).toContain("Tea 1, Coffee 0");
    expect(root.querySelector(".warm-fold")?.getAttribute("aria-hidden")).toBe("true");
    const open_ = root.querySelector<HTMLButtonElement>('button[aria-label="Show the warm-up"]');
    expect(open_?.getAttribute("aria-expanded")).toBe("false");
    await act(() => { open_?.click(); });
    expect(panel?.classList.contains("folded")).toBe(false);
    expect(root.querySelector(".warm-summary")).toBeNull();
  });
  it("folds by itself a moment after its result lands while the panel shows", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const now = Date.now();
      const list: Row[] = [warmRow({ starts: now - 40_000, ends: now - 10_000 }), pickRow(ben, 1, 20_000)];
      const room = await open({ labsWarmups: true }, list);
      expect(root.querySelector(".warm")?.classList.contains("folded")).toBe(false);
      const first = list[0];
      if (first) first.value = { ...(first.value as object), landed: true };
      await act(() => { room.change(); });
      expect(root.querySelector(".warm-fly")).not.toBeNull();
      await act(async () => { vi.advanceTimersByTime(1700); await Promise.resolve(); });
      expect(root.querySelector(".warm")?.classList.contains("folded")).toBe(true);
      expect(root.querySelector(".warm-fly")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it("offers a warm-up while people gather for a planned session, even with cards up", async () => {
    fx.here = [{ id: "ben", name: "Ben", role: "member", hue: 2, session: "ben-1", at: Date.now() }];
    const at = Date.now() + 10 * 60_000;
    await open({ labsWarmups: true }, [cardRow("c1", "Hack week", 10)], { starts: at, ends: at + 3_600_000 });
    const offer = root.querySelector('.warm-offer[aria-label="Warm up while you wait"]');
    expect(offer?.classList.contains("waiting")).toBe(true);
    expect(offer?.textContent).toContain("Ben is here early.");
    expect(offer?.textContent).toContain("Warm up while you wait?");
  });

  it("deals the same game again with the next prompt from Play again", async () => {
    const now = Date.now();
    await open({ labsWarmups: true }, [
      warmRow({ ask: "Safe bets or wild ideas today?", options: ["Safe bets", "Wild ideas"], starts: now - 40_000, ends: now - 10_000, landed: true }),
    ]);
    const again = [...root.querySelectorAll<HTMLButtonElement>(".warm button")].find((b) => b.textContent?.includes("Play again"));
    expect(again).toBeDefined();
    await act(() => { again?.click(); });
    expect(root.querySelector<HTMLInputElement>('input[aria-label="What the warm-up asks"]')?.value).toBe("Many ideas or a few good ones?");
  });

  it("puts away the warm-up you were about to start when somebody else starts one, for good", async () => {
    const list = [cardRow("c1", "Hack week", 10)];
    const room = await open({ labsWarmups: true }, list);
    await menu("Warm up");
    await act(() => { items().find((i) => i.textContent?.includes("This or that"))?.click(); });
    expect(root.querySelector(".warm-deal")).not.toBeNull();
    const theirs = warmRow({ by: ben, ends: Date.now() + 300 });
    list.push(theirs);
    await act(() => { room.change(); });
    await settle();
    expect(root.querySelector(".warm-deal")).toBeNull();
    // Theirs is over: nothing comes up over the board and takes the keyboard.
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(root.querySelector(".warm.over")).not.toBeNull();
    expect(root.querySelector(".warm-deal")).toBeNull();
  });

  it("shows no Play again while the warm-up is still going", async () => {
    await open({ labsWarmups: true }, [warmRow()]);
    expect([...root.querySelectorAll(".warm button")].some((b) => b.textContent?.includes("Play again"))).toBe(false);
  });
});
