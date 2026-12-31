// @vitest-environment happy-dom
// Sessions over days (Labs) on the screen: off by default, the More menu offers nothing and no strip shows. On, whoever runs
// the session can start it over days from More, and the strip shows the part that is on, the day arc with everyone who has
// been here, a note for whoever's next, and the line for someone coming back.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newPlan, PLAN_ID, PLANS_KEY, rememberPlan, visitId } from "../src/overDays";
import { SessionDaysLine } from "../src/OverDaysStrip";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {},
        room: async (name: string) => fx.rooms.get(name.startsWith("d.") ? "days" : "board"),
      },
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

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  const change = () => { for (const cb of watch) cb(); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    get: (id: string) => list.find(e => e.id === id)?.value, close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => {
      const i = list.findIndex((e) => e.id === id);
      if (i >= 0) list[i] = { id, value }; else list.push({ id, value });
      change();
    }),
    remove: vi.fn(async (id: string) => {
      const i = list.findIndex((e) => e.id === id);
      if (i >= 0) list.splice(i, 1);
      change();
    }),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const d of document.querySelectorAll("dialog, [role=dialog]")) d.remove();
  fx.settings = {};
  fx.rooms.clear();
  vi.restoreAllMocks();
});
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>, days: Row[] = [], board: Row[] = []) {
  fx.settings = settings;
  fx.rooms.set("board", fakeRoom(board));
  const d = fakeRoom(days);
  fx.rooms.set("days", d);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await settle();
  return d;
}

describe("sessions over days", () => {
  it("shows nothing and offers nothing while the switch is off", async () => {
    await open({}, [{ id: PLAN_ID, value: newPlan(3, by, Date.now() - 60_000) }]);
    expect(root.querySelector(".days")).toBeNull();
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes("Run over days"))).toBe(false);
  });

  it("starts from More over the length picked, and stamps my visit", async () => {
    const days = await open({ labsOverDays: true });
    expect(root.querySelector(".days")).toBeNull();
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    const row = items().find((i) => i.textContent?.includes("Run over days"));
    expect(row).toBeDefined();
    await act(() => { row?.click(); });
    await settle();
    const week = [...document.body.querySelectorAll<HTMLElement>(".days-length")].find((b) => b.textContent === "Over a week");
    await act(() => { week?.click(); });
    const startBtn = [...document.body.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Start");
    await act(() => { startBtn?.click(); });
    await settle();
    const plan = days.update.mock.calls.find((c) => c[0] === PLAN_ID)?.[1] as { parts: { ends: number }[]; starts: number };
    expect((plan.parts[3]?.ends ?? 0) - plan.starts).toBeGreaterThanOrEqual(7 * 24 * 3_600_000);
    expect(days.update).toHaveBeenCalledWith(visitId("me"), expect.objectContaining({ t: "visit", by }));
    const strip = root.querySelector(".days");
    expect(strip?.textContent).toContain("Add cards");
    expect(strip?.querySelector('[aria-current="step"]')?.textContent).toBe("Add cards");
  });

  it("shows who has been here, who is likely next and their note, and leaves mine", async () => {
    const now = Date.now();
    const days = await open({ labsOverDays: true }, [
      { id: PLAN_ID, value: newPlan(3, by, now - 3_600_000) },
      { id: visitId("ana"), value: { t: "visit", by: { id: "ana", name: "Ana" }, at: now - 600_000, off: 0, note: { text: "Second lane needs love", at: now - 600_000 } } },
    ]);
    expect(root.querySelectorAll(".days-face")).toHaveLength(2);
    expect(root.querySelector(".days-note")?.textContent).toContain("Second lane needs love");
    expect(root.querySelector(".days-next")?.textContent).toMatch(/Ana/);
    const write = [...root.querySelectorAll<HTMLElement>(".days button")].find((b) => b.textContent?.includes("Leave a note"));
    await act(() => { write?.click(); });
    const field = root.querySelector<HTMLInputElement>(".days-write input");
    if (!field) throw new Error("no note field");
    await act(() => { field.value = "Votes after lunch"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { root.querySelector<HTMLFormElement>(".days-write")?.requestSubmit(); });
    await settle();
    expect(days.update).toHaveBeenLastCalledWith(visitId("me"), expect.objectContaining({ note: expect.objectContaining({ text: "Votes after lunch" }) }));
  });

  it("says who came by since I was last here", async () => {
    const now = Date.now();
    await open({ labsOverDays: true }, [
      { id: PLAN_ID, value: newPlan(3, by, now - 30 * 3_600_000) },
      { id: visitId("me"), value: { t: "visit", by, at: now - 26 * 3_600_000, off: 0 } },
      { id: visitId("ana"), value: { t: "visit", by: { id: "ana", name: "Ana" }, at: now - 3 * 3_600_000, off: 0 } },
    ]);
    expect(root.querySelector(".days-back")?.textContent).toMatch(/^Since you were here yesterday, Ana came by/);
  });

  it("holds voting until the Vote part opens, then hides the counts until wrapping up", async () => {
    const now = Date.now();
    const card = { id: "c1", value: { t: "card", text: "Picnic by the lake", lane: "ideas", by: { id: "ben", name: "Ben" }, at: now - 60_000 } };
    await open({ labsOverDays: true }, [{ id: PLAN_ID, value: newPlan(3, by, now - 60_000) }], [card]);
    const board = fx.rooms.get("board") as ReturnType<typeof fakeRoom>;
    const vote = root.querySelector<HTMLButtonElement>(".card button.vote");
    expect(vote?.getAttribute("title")).toMatch(/^Voting opens /);
    await act(() => { vote?.click(); });
    expect(board.update).not.toHaveBeenCalled();
    expect(board.patch).not.toHaveBeenCalled();
    expect(board.batch).not.toHaveBeenCalled();
  });

  it("holds voting for several selected cards, and for one more vote on a card, until the Vote part opens", async () => {
    const now = Date.now();
    const card = (id: string) => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: { id: "ben", name: "Ben" }, at: now - 60_000 } });
    // A vote from before the session was run over days, and a limit, so another could go on that card.
    const mine = { id: "v:c3:me", value: { t: "vote", card: "c3", by, at: now - 70_000 } };
    const rules = { id: "rules", value: { t: "rules", votes: 5, hidden: false, by, at: now - 80_000 } };
    await open({ labsOverDays: true, labsCoins: true }, [{ id: PLAN_ID, value: newPlan(3, by, now - 60_000) }], [card("c1"), card("c2"), card("c3"), mine, rules]);
    const board = fx.rooms.get("board") as ReturnType<typeof fakeRoom>;
    const el = (id: string) => root.querySelector<HTMLElement>(`.card[data-card="${id}"]`);
    const key = (id: string, k: string) => act(async () => { el(id)?.focus(); el(id)?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    await key("c1", "x");
    await key("c2", "x");
    await key("c2", "v");
    await settle();
    expect(board.batch).not.toHaveBeenCalled();
    expect(root.querySelector(".creative-notice")?.textContent).toMatch(/Voting opens /);
    const more = el("c3")?.querySelector<HTMLButtonElement>("button.vote-more");
    expect(more).toBeTruthy();
    await act(() => { more?.click(); });
    await settle();
    expect(board.update).not.toHaveBeenCalled();
  });

  it("hides the counts while the Vote part is on", async () => {
    const now = Date.now();
    const p = newPlan(3, by, now - 50 * 3_600_000); // voting opened a little before now
    const card = { id: "c1", value: { t: "card", text: "Picnic by the lake", lane: "ideas", by: { id: "ben", name: "Ben" }, at: now - 60_000 } };
    await open({ labsOverDays: true }, [{ id: PLAN_ID, value: p }], [card]);
    const vote = root.querySelector<HTMLButtonElement>(".card button.vote");
    expect(vote?.classList.contains("veiled")).toBe(true);
    expect(vote?.getAttribute("title")).toBe("Votes are hidden until they are shown");
  });

  it("says on the list of sessions what comes next, from the plan this device saw", async () => {
    const now = Date.now();
    fx.settings = { labsOverDays: true };
    rememberPlan("x1", newPlan(3, by, now - 60_000));
    await act(async () => { render(<main class="creative-app"><SessionDaysLine session="x1" now={now} /><SessionDaysLine session="x2" now={now} /></main>, root); });
    const lines = root.querySelectorAll(".days-line");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent).toMatch(/^Add cardsSorting opens /);
    localStorage.removeItem(PLANS_KEY);
  });
});
