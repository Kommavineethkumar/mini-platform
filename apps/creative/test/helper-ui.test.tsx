// @vitest-environment happy-dom
// Session helper (Labs) on the screen: invited from More, it keeps a line above the board marked as a bot, thinks for a
// moment before it answers, lights the cards a theme is about, stacks a theme with one press, and reads no cards during a
// writing round. Off by default: the menu offers no helper and none shows.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HELPER_ID } from "../src/helper";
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
const ben = { id: "ben", name: "Ben" };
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
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}

const helperRow = (mode = "along", at = 1): Row => ({ id: HELPER_ID, value: { t: "helper", mode, by, at } });
const alike = (t0: number): Row[] => [
  cardRow("a", "Shorter onboarding emails", t0),
  cardRow("b", "Onboarding emails are too long", t0 + 1, ben),
  cardRow("c", "Fix the parking lot", t0 + 2),
];
const press = async (el: Element | undefined | null) => { await act(async () => { (el as HTMLElement).click(); }); };
const strip = () => root.querySelector<HTMLElement>('section[aria-label="Session helper"]');

describe("session helper", () => {
  it("is not offered while the switch is off", async () => {
    await open({}, [...alike(1), helperRow()]);
    expect(strip()).toBeNull();
    await press(root.querySelector('button[aria-label="More"]'));
    expect(items().map((i) => i.textContent)).not.toContain("Invite the helper");
  });

  it("is invited from More", async () => {
    const room = await open({ labsHelper: true }, alike(1));
    expect(strip()).toBeNull();
    await press(root.querySelector('button[aria-label="More"]'));
    await press(items().find((i) => i.textContent === "Invite the helper"));
    expect(room.update).toHaveBeenCalledWith(HELPER_ID, expect.objectContaining({ t: "helper", mode: "along", by }));
  });

  it("shows itself as a bot, with what it does while riding along", async () => {
    await open({ labsHelper: true }, [...alike(1), helperRow()]);
    const s = strip()!;
    expect(s.querySelector(".helper-tag")?.textContent).toBe("Bot");
    expect(s.textContent).toContain("Riding along");
    expect(s.querySelector(".mini-bot")).not.toBeNull();
  });

  it("finds cards that say the same, after a moment's thought, and the note says who asked", async () => {
    const room = await open({ labsHelper: true }, [...alike(1), helperRow()]);
    await press([...strip()!.querySelectorAll("button")].find((b) => b.textContent === "Ask"));
    await press(items().find((i) => i.textContent === "Find cards that say the same"));
    expect(strip()!.classList.contains("thinking")).toBe(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    const ops = (room.batch.mock.calls.at(-1) as unknown as [unknown])[0] as { op: string; id: string; value: { t: string; kind: string; groups: { cards: string[] }[] } }[];
    expect(ops[0].id.startsWith("hn:")).toBe(true);
    expect(ops[0].value).toMatchObject({ t: "helpnote", kind: "groups", why: "asked", by });
    expect(ops[0].value.groups[0].cards.sort()).toEqual(["a", "b"]);
  });

  it("shows the newest note, and its themes light their cards", async () => {
    const note: Row = { id: "hn:x", value: { t: "helpnote", kind: "groups", why: "asked", text: "One theme stands out in Ideas: Onboarding and emails (2).", by: ben, at: Date.now(), groups: [{ name: "Onboarding and emails", lane: "ideas", cards: ["a", "b"] }] } };
    await open({ labsHelper: true, labsStacks: true }, [...alike(1), helperRow(), note]);
    expect(strip()!.textContent).toContain("Ben asked");
    const chip = strip()!.querySelector<HTMLButtonElement>(".helper-chip")!;
    expect(chip.textContent).toBe("Onboarding and emails2");
    await press(chip);
    expect(root.querySelectorAll(".card.helper-lit").length).toBe(2);
  });

  it("goes over to the cards it points at, labelled as the helper, and comes home", async () => {
    vi.useFakeTimers();
    try {
      const note: Row = { id: "hn:x", value: { t: "helpnote", kind: "groups", why: "asked", text: "One theme stands out.", by: ben, at: Date.now(), groups: [{ name: "Onboarding and emails", lane: "ideas", cards: ["a", "b"] }] } };
      await open({ labsHelper: true }, [...alike(1), helperRow(), note]);
      await press(strip()!.querySelector(".helper-chip"));
      const guide = root.querySelector<HTMLElement>(".helper-guide")!;
      expect(guide.getAttribute("aria-hidden")).toBe("true");
      expect(guide.textContent).toBe("Helper");
      expect(strip()!.querySelector(".helper-face")!.classList.contains("helper-away")).toBe(true);
      await act(async () => { vi.advanceTimersByTime(300); });
      expect(root.querySelectorAll(".card.helper-touched").length).toBe(1);
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(root.querySelector(".helper-guide")).toBeNull();
      expect(root.querySelectorAll(".card.helper-lit").length).toBe(0);
      expect(strip()!.querySelector(".helper-face")!.classList.contains("helper-away")).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("stacks a theme with one press when card stacks are on", async () => {
    const note: Row = { id: "hn:x", value: { t: "helpnote", kind: "groups", why: "asked", text: "A theme.", by: ben, at: 5, groups: [{ name: "Onboarding", lane: "ideas", cards: ["a", "b"] }] } };
    const room = await open({ labsHelper: true, labsStacks: true }, [...alike(1), helperRow(), note]);
    await press([...strip()!.querySelectorAll("button")].find((b) => b.textContent === "Stack them"));
    const ops = (room.batch.mock.calls.at(-1) as unknown as [unknown])[0] as { id: string; value: unknown }[];
    expect(ops).toEqual([
      { op: "set", id: "s:b", value: expect.objectContaining({ t: "stack", card: "b", onto: "a" }) },
      { op: "set", id: "sn:a", value: expect.objectContaining({ t: "stackname", card: "a", name: "Onboarding" }) },
    ]);
  });

  it("sums up when votes show, also when a card lands in the moment after", async () => {
    const at = Date.now() - 1000;
    const rules = (hidden: boolean, when: number): Row => ({ id: "rules", value: { t: "rules", votes: 0, hidden, by: ben, at: when } });
    const list = [...alike(1), helperRow(), rules(true, at)];
    const room = await open({ labsHelper: true }, list);
    const sent = () => (room.batch.mock.calls as unknown as [{ value?: { kind?: string; why?: string } }[]][]).flatMap((c) => c[0]).filter((o) => o.value?.why === "phase");
    await act(async () => { list.splice(-1, 1, rules(false, Date.now())); room.change(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    await act(async () => { list.push(cardRow("d", "One more thought", Date.now(), ben)); room.change(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]?.value).toMatchObject({ kind: "sum", why: "phase" });
  });

  it("reads no cards while a writing round is on", async () => {
    const now = Date.now();
    await open({ labsHelper: true, labsRound: true }, [...alike(1), helperRow(), { id: "round", value: { t: "round", starts: now - 1000, ends: now + 60_000, by, at: now - 1000 } }]);
    await press([...strip()!.querySelectorAll("button")].find((b) => b.textContent === "Ask"));
    const words = items().map((i) => i.textContent ?? "");
    expect(words.some((w) => w.startsWith("Find cards"))).toBe(false);
    expect(words.some((w) => w.startsWith("Sum up"))).toBe(false);
    expect(words).toContain("Give us a prompt");
  });

  it("keeps earlier notes as a stack under the line, and fans them out on a press", async () => {
    const n1: Row = { id: "hn:a", value: { t: "helpnote", kind: "sum", why: "asked", text: "Two cards so far.", by: ben, at: Date.now() - 120_000 } };
    const n2: Row = { id: "hn:b", value: { t: "helpnote", kind: "prompt", why: "quiet", text: "What would a newcomer notice first?", by, at: Date.now() } };
    await open({ labsHelper: true }, [...alike(1), helperRow(), n1, n2]);
    expect(strip()!.dataset.under).toBe("1");
    expect(strip()!.textContent).toContain("What would a newcomer notice first?");
    const toggle = strip()!.querySelector<HTMLButtonElement>(".helper-earlier-toggle")!;
    expect(toggle.textContent).toBe("1 earlier note");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await press(toggle);
    const list = strip()!.querySelector('ol[aria-label="Earlier notes"]')!;
    expect(list.textContent).toContain("Ben asked");
    expect(list.textContent).toContain("Two cards so far.");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(strip()!.dataset.under).toBeUndefined();
  });

  it("reads a new note out, never one that was there, and keeps the keyboard on its line", async () => {
    const note = (id: string, text: string, at: number): Row => ({ id, value: { t: "helpnote", kind: "other", why: "asked", text, asks: ["Who pays for it?"], by: ben, at } });
    const list = [...alike(1), helperRow(), note("hn:a", "Two cards so far.", Date.now() - 60_000)];
    const room = await open({ labsHelper: true }, list);
    const heard = () => strip()!.querySelector('.helper-heard[role="status"]')!.textContent;
    expect(heard()).toBe("");
    await act(async () => { list.push(note("hn:b", "It may cost more.", Date.now())); room.entries = () => [...list]; room.change(); await Promise.resolve(); });
    expect(heard()).toBe("Helper: It may cost more. Who pays for it?");

    const ask = [...strip()!.querySelectorAll("button")].find((b) => b.textContent === "Ask")!;
    const away = strip()!.querySelector<HTMLButtonElement>('[aria-label="Put this note away"]')!;
    away.focus();
    await press(away);
    expect(document.activeElement).toBe(ask);

    await press(ask);
    await press(items().find((i) => i.textContent === "Give us a prompt"));
    (document.activeElement as HTMLElement).blur(); // a browser takes the keyboard from a button that turns off
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(document.activeElement).toBe(ask);
  });

  it("says what came of a prompt, live", async () => {
    const t = Date.now() - 60_000;
    const prompt: Row = { id: "hn:p", value: { t: "helpnote", kind: "prompt", why: "quiet", text: "What would a newcomer notice first?", by, at: t } };
    await open({ labsHelper: true }, [cardRow("a", "Old card", t - 1000), helperRow(), prompt, cardRow("b", "Signs at the door", t + 1000, ben)]);
    expect(strip()!.querySelector(".helper-since")!.textContent).toBe("1 card since, from Ben");
  });

  it("leaves with its notes when sent away", async () => {
    const note: Row = { id: "hn:x", value: { t: "helpnote", kind: "sum", why: "asked", text: "Three cards.", by, at: 5 } };
    const room = await open({ labsHelper: true }, [...alike(1), helperRow(), note]);
    await press([...strip()!.querySelectorAll("button")].find((b) => b.textContent === "Ask"));
    await press(items().find((i) => i.textContent === "Send the helper away"));
    expect(room.batch).toHaveBeenLastCalledWith([{ op: "del", id: HELPER_ID }, { op: "del", id: "hn:x" }]);
  });
});
