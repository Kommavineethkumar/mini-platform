// @vitest-environment happy-dom
// Into a session from any app (AddToSession.tsx, cardsSent.ts, SourceChip.tsx): one sheet asks which cards and which session, adds
// nothing before its button, adds them as one step to take back, and each card opens the thing it came from. What a team may not
// have stays on this device.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionCardsParams, type SessionCardsSend } from "@mini/sdk";
import { HELD_KEY, readHeld } from "../src/cardSource";
import type { Card, Entry, Item, SessionInfo } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), kind: "workspace", viewOnly: new Set<string>(), openView: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown, how?: unknown) => unknown), me: { id: "u_ana", name: "Ana" }, narrow: false,
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: fx.kind, key: "k", label: { workspace: "Team" }, self: fx.me }), onScope: () => () => {},
      room: async (name: string) => {
        const r = fx.rooms.get(name) as Shared | undefined;
        if (!r) throw new Error("This room cannot be opened.");
        const as = r.as(fx.me, fx.viewOnly.has("*") || fx.viewOnly.has(name));
        return { ...as, scope: { ...as.scope, kind: fx.kind } };
      },
    },
    settings: {}, on: () => () => {}, onActive: () => () => {}, call: async () => null, cap: async () => null,
    request: async () => { if (fx.apps instanceof Error) throw fx.apps; return fx.apps; },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, JSON.parse(JSON.stringify(v))); } },
    onViewParams: (fn: (p: unknown, how?: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; }, activeInterval: () => () => {},
  },
}));
const { App } = await import("../src/App");

const ANA = fx.me, BEN = { id: "u_ben", name: "Ben" }, NOW = Date.now(), DAY = 86_400_000;
const info = (id: string, o: Partial<SessionInfo> = {}) => ({ id, value: { title: `Session ${id}`, kind: "meeting" as const, by: ANA, at: NOW - DAY, ...o } });
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "agenda", by: BEN, at: NOW - DAY, ...o } });
const live = (endedAt: number | null, kind = "meeting") => ({ "mini.live": { v: 1, title: "x", kind, host: BEN, startedAt: NOW - 1000, endedAt, timer: null, spotlight: null } });

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  localStorage.clear(); fx.rooms.clear(); fx.kv.clear(); fx.viewOnly.clear(); fx.openView.mockReset(); fx.kind = "workspace"; fx.narrow = false;
  fx.apps = ["teamboard", "browser", "notes", "reader"].map((a) => ({ id: `dev.mini.${a}`, enabled: true }));
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((q: string) => (/max-width/.test(q) ? ({ matches: fx.narrow, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } as unknown as MediaQueryList) : real(q)));
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove(); vi.restoreAllMocks();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const settle = async () => { for (let n = 0; n < 4; n++) await act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(sessions: { id: string; value: SessionInfo }[] = [], boards: Record<string, Shared> = {}) {
  const list = sharedRoom(sessions as unknown as Entry<Item>[]);
  // The list holds sessions, not cards: its own rule is checked in model.test.ts.
  const write = async (ops: { op: "set"; id: string; value: unknown }[]) => { for (const o of ops) sessions = [...sessions.filter((s) => s.id !== o.id), { id: o.id, value: o.value as SessionInfo }]; for (const f of [...subs]) f({}); };
  const subs = new Set<(e: unknown) => void>();
  fx.rooms.set("sessions", { as: (...a: Parameters<Shared["as"]>) => ({
    ...list.as(...a), entries: () => sessions, get: (id: string) => sessions.find((s) => s.id === id),
    subscribe: (type: string, cb: (e: unknown) => void) => { if (type === "change") subs.add(cb); return () => subs.delete(cb); },
    update: (id: string, value: unknown) => write([{ op: "set", id, value }]),
  }) });
  for (const s of sessions) fx.rooms.set(`s.${s.id}`, boards[s.id] ?? sharedRoom());
  await act(async () => { render(<App />, root); });
  await settle();
  return { sessions: () => sessions };
}
const send = async (p: unknown, how?: unknown) => { await act(async () => { await fx.params?.(p, how); }); await settle(); };
const TASKS: SessionCardsSend = { from: "board", title: "In review", back: { view: "main", params: { column: "c2" } }, cards: ["Fix login", "Ship the beta", "Write the notes"].map((text, i) => ({ text, back: { view: "main", params: { task: `t${i + 1}` } } })) };
const fromBoard = (o: Partial<SessionCardsSend> = {}) => sessionCardsParams({ ...TASKS, ...o });
const sheet = () => document.body.querySelector<HTMLElement>(".creative-add");
const text = () => sheet()?.textContent ?? "";
const button = (name: string, within: ParentNode | null = sheet()) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const press = async (name: string, within?: ParentNode | null) => { const b = button(name, within === undefined ? sheet() : within); if (!b) throw new Error(`No ${name}`); await act(async () => { b.click(); }); await settle(); };
const rows = () => [...(sheet()?.querySelectorAll<HTMLElement>(".add-row") ?? [])];
const row = (title: string) => rows().find((r) => r.textContent?.includes(title));
const choose = async (title: string) => { await act(async () => { row(title)?.querySelector("input")?.click(); }); await settle(); };
const chosen = () => rows().find((r) => r.querySelector("input")?.checked)?.querySelector(".add-row-title")?.textContent;
const lane = (id: string) => [...root.querySelectorAll<HTMLElement>(`[data-lane="${id}"] .card[data-card]`)];
const wordsIn = (id: string) => lane(id).map((c) => c.querySelector(".card-text")?.textContent);
const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".card-source")];
const notice = () => root.querySelector(".creative-notice")?.textContent ?? "";
const cardsOf = (s: Shared) => s.ids().map((id) => s.value(id)).filter((v): v is Card => v?.t === "card");

describe("the sheet", () => {
  it("marks the places while a key was what came last, so the ring shows where the arrow keys are", async () => {
    await mount([info("a")], { a: sharedRoom() });
    await send(fromBoard());
    const places = sheet()?.querySelector<HTMLElement>(".add-where");
    expect(places?.hasAttribute("data-keys")).toBe(false);
    await act(async () => { rows()[0]?.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(places?.hasAttribute("data-keys")).toBe(true);
    await act(async () => { rows()[0]?.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(places?.hasAttribute("data-keys")).toBe(false);
  });
  it("starts a new session with the cards the person kept, in its first lane", async () => {
    const { sessions } = await mount();
    await send(fromBoard());
    expect(text()).toContain("From Board: In review");
    expect(text()).toContain("All 3 cards will be added.");
    // With no session here there is nothing to choose between, and the line above says where they are all from.
    expect([chosen(), sheet()?.querySelector(".add-where"), sheet()?.querySelector(".paper-from")]).toEqual([undefined, null, null]);
    expect(sheet()?.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe("In review");
    expect(sessions()).toEqual([]);
    const boxes = [...(sheet()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    await act(async () => { boxes[1]?.click(); });
    expect(text()).toContain("2 of 3 cards will be added.");
    // A new session's room is made as it opens.
    const board = sharedRoom(), get = fx.rooms.get.bind(fx.rooms);
    fx.rooms.get = (name: string) => get(name) ?? board;
    await press("Start session");
    fx.rooms.get = get;
    expect(sessions()[0]?.value).toMatchObject({ title: "In review", kind: "brainstorm" });
    expect(sheet()).toBeNull();
    expect(wordsIn("ideas")).toEqual(["Fix login", "Write the notes"]);
    expect(notice()).toContain("2 cards from Board added to Ideas.");
    // The title over it is the column's name already, so the line does not say it again.
    expect(root.querySelector("header.bar")?.textContent).toMatch(/From Board(?!:)/);
    expect(cardsOf(board).every((c) => c.by?.id === ANA.id)).toBe(true);
  });

  it("adds them to a session there is, in the lane chosen, as one step with Undo", async () => {
    const board = sharedRoom([card("a", { lane: "notes" })]);
    await mount([info("a"), info("b")], { a: board });
    await send(fromBoard());
    await choose("Session a");
    expect(button("Start session")).toBeUndefined();
    const lanes = [...(sheet()?.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]') ?? [])];
    expect(lanes.map((l) => [l.textContent, l.getAttribute("aria-checked")])).toEqual([["Agenda", "true"], ["Notes", "false"], ["Actions", "false"]]);
    await act(async () => { lanes[1]?.click(); });
    await press("Add 3 cards");
    expect(sheet()).toBeNull();
    expect(root.querySelector("main.session h1")?.textContent).toContain("Session a");
    expect(wordsIn("notes")).toEqual(["Card a", "Fix login", "Ship the beta", "Write the notes"]);
    expect(notice()).toContain("3 cards from Board added to Notes.");
    // The keyboard goes to the first of them.
    expect((document.activeElement as HTMLElement).textContent).toContain("Fix login");
    await press("Undo", root);
    expect(wordsIn("notes")).toEqual(["Card a"]);
  });

  it("opens over the session that is open and offers it first; Cancel leaves it as it was", async () => {
    const board = sharedRoom([card("a")]);
    await mount([info("a"), info("on", { at: NOW - 2 * DAY, starts: NOW - 1000, ends: NOW + DAY })], { a: board });
    await send({ session: "a", title: "Session a", kind: "meeting" });
    const main = root.querySelector("main.session");
    await send(fromBoard());
    expect(root.querySelector("main.session")).toBe(main);
    expect(rows().map((r) => r.querySelector(".add-row-title")?.textContent)).toEqual(["Session a Open now", "Session on On now", "New session"]);
    expect(chosen()).toBe("Session a Open now");
    await press("Cancel");
    expect(cardsOf(board)).toHaveLength(1);
    await send(fromBoard());
    await press("Add 3 cards");
    expect(root.querySelector("main.session")).toBe(main);
    expect(wordsIn("agenda")).toHaveLength(4);
  });

  it("does not add a card whose words and source are on the board already", async () => {
    const board = sharedRoom();
    await mount([info("a")], { a: board });
    for (const cards of [TASKS.cards.slice(0, 1), TASKS.cards]) { await send(fromBoard({ cards })); await choose("Session a"); await press(cards.length === 1 ? "Add 1 card" : "Add 3 cards"); }
    expect(wordsIn("agenda")).toEqual(["Fix login", "Ship the beta", "Write the notes"]);
    expect(notice()).toContain("2 cards from Board added to Agenda. 1 was already here.");
    await send(fromBoard()); await press("Add 3 cards");
    expect(notice()).toContain("Those cards are already on this board.");
  });

  it("shows a few sessions, the nearest in time first, and the rest behind Show more", async () => {
    await mount([...Array.from({ length: 7 }, (_, i) => info(`p${i}`, { at: NOW - (i + 1) * DAY })), info("soon", { at: NOW - 30 * DAY, starts: NOW + 3_600_000, ends: NOW + 7_200_000 })]);
    await send(fromBoard());
    expect(rows().map((r) => r.querySelector(".add-row-title")?.textContent)).toEqual(["Session soon", "Session p0", "Session p1", "Session p2", "New session"]);
    await press("Show 4 more");
    expect(rows()).toHaveLength(9);
    expect(button("Show 4 more")).toBeUndefined();
  });

  it("says when nothing can be added: a list that is view only, a session that is, and one that has ended", async () => {
    const ended = sharedRoom([], "k", live(NOW));
    await mount([info("a"), info("b")], { b: ended });
    fx.viewOnly.add("s.a");
    await send(fromBoard());
    await choose("Session a");
    expect(text()).toContain("You can only look at this session, so cards cannot be added to it.");
    expect(button("Add 3 cards")?.disabled).toBe(true);
    await choose("Session b");
    expect(text()).toContain("This session has ended. Cards can still be added to it.");
    expect(button("Add 3 cards")?.disabled).toBe(false);
    await act(() => render(null, root));
    fx.viewOnly.add("*");
    await mount([info("a")]);
    await send(fromBoard());
    expect(text()).toContain("You can only view the sessions here, so cards cannot be added. Ask for edit access.");
    expect(button("Start session")?.disabled).toBe(true);
  });

  it("says that the list could not be opened, not that it is still opening", async () => {
    await act(async () => { render(<App />, root); });
    await settle();
    await send(fromBoard());
    expect(text()).toContain("The sessions here could not be opened, so nothing can be added. Close this, then press Try again.");
    expect(text()).not.toContain("still opening");
    expect(button("Start session")?.disabled).toBe(true);
  });

  it("offers the lanes a running session has now", async () => {
    await mount([info("a")], { a: sharedRoom([], "k", live(null, "review")) });
    await send(fromBoard());
    await choose("Session a");
    expect([...(sheet()?.querySelectorAll('[role="radiogroup"] [role="radio"]') ?? [])].map((l) => l.textContent)).toEqual(["Works well", "Questions", "To change"]);
  });

  it("opens what the cards came from, and says when it cannot", async () => {
    await mount();
    await send(fromBoard());
    await press("Open");
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { column: "c2" } });
    fx.apps = [];
    await press("Open");
    expect(text()).toContain("Board is not installed here. Install it from the Library, then try again.");
  });

  it("offers a hand-off once, also after a reload, and an intent not again when a layout put back brings it", async () => {
    await mount();
    const p = fromBoard();
    await send(p);
    await press("Cancel");
    await send(p);
    expect(sheet()).toBeNull();
    await act(() => render(null, root));
    await mount();
    await send(p, { initial: true, resume: false, redelivered: false });
    expect(sheet()).toBeNull();
    const words = { intent: "share.text", data: { text: "- One\n- Two" }, from: "dev.mini.notes" };
    await send(words, { initial: true, resume: false, redelivered: false });
    expect(text()).toContain("From Notes");
    await press("Cancel");
    for (const how of [{ initial: true }, { initial: true, resume: true }, { initial: false, redelivered: true }]) { await send(words, how); expect(sheet()).toBeNull(); }
    // A fresh press asks again.
    await send(words, { initial: false, resume: false, redelivered: false });
    expect(text()).toContain("Both cards will be added.");
  });

  it("says a send it cannot use on the list, and offers nothing", async () => {
    await mount();
    await send({ intent: "share.url", data: { url: "mailto:a@example.com" }, from: "dev.mini.browser" });
    expect(sheet()).toBeNull();
    expect(root.textContent).toContain("Creative takes web pages only, so what Browser sent was not offered.");
  });
});

describe("where a card came from", () => {
  const MIXED: SessionCardsSend = { from: "notes", title: "Reading list", back: { view: "main", params: { noteId: "n1" } }, cards: [
    { text: "Latency", from: { kind: "page", url: "https://www.example.com/a", title: "On budgets" } },
    { text: "Throughput", from: { kind: "document", path: "papers/a.pdf", page: 3, title: "A paper" } },
    { text: "Plan" },
  ] };
  const add = async (board: Shared, p: unknown) => { await mount([info("a")], { a: board }); await send(p); await choose("Session a"); await press("Add 3 cards"); };

  it("lives on the card in a personal workspace", async () => {
    fx.kind = "personal";
    const board = sharedRoom();
    await add(board, sessionCardsParams(MIXED));
    expect(cardsOf(board).map((c) => c.source)).toEqual([
      { app: "dev.mini.notes", title: "On budgets", ref: { kind: "page", url: "https://www.example.com/a", title: "On budgets" } },
      { app: "dev.mini.notes", title: "A paper", ref: { kind: "document", path: "papers/a.pdf", page: 3, title: "A paper" } },
      { app: "dev.mini.notes", title: "Reading list", back: { view: "main", params: { noteId: "n1" } } },
    ]);
    expect(fx.kv.has(HELD_KEY)).toBe(false);
    expect(chips().map((c) => c.textContent)).toEqual(["example.com", "p. 3", "Notes"]);
  });

  it("goes on a team's card only when it is a page or a Board task; the rest is kept here, for this person alone", async () => {
    const board = sharedRoom();
    await add(board, sessionCardsParams(MIXED));
    expect(cardsOf(board).map((c) => c.source?.ref?.kind)).toEqual(["page", undefined, undefined]);
    expect(JSON.stringify(cardsOf(board))).not.toMatch(/papers|noteId|n1/);
    expect(readHeld(fx.kv.get(HELD_KEY)).map((r) => r.source.title)).toEqual(["A paper", "Reading list"]);
    expect(chips().map((c) => c.textContent)).toEqual(["example.com", "p. 3", "Notes"]);
    await send(fromBoard()); await press("Add 3 cards");
    expect(cardsOf(board).at(-1)?.source).toEqual({ app: "dev.mini.teamboard", title: "Write the notes", back: { view: "main", params: { task: "t3" } } });
    // The same device, another account: only what the cards themselves say.
    await act(() => render(null, root));
    fx.me = BEN;
    try {
      await mount([info("a")], { a: board });
      await send({ session: "a", title: "Session a", kind: "meeting" });
      expect(chips().map((c) => c.textContent)).toEqual(["example.com", "Board", "Board", "Board"]);
    } finally { fx.me = ANA; }
  });

  it("is never offered for what a teammate's build should not have written", async () => {
    await mount([info("a")], { a: sharedRoom([
      card("x", { source: { app: "dev.mini.reader", ref: { kind: "document", path: "home/secret.pdf" } } }),
      card("y", { source: { app: "dev.mini.notes", back: { view: "main", params: { noteId: "n9" } } } }),
      card("z", { source: "nonsense" as never }),
    ]) });
    await send({ session: "a", title: "Session a", kind: "meeting" });
    expect(wordsIn("agenda")).toEqual(["Card x", "Card y", "Card z"]);
    expect(chips()).toHaveLength(0);
  });

  it("opens from the card's foot or with O, for someone who can only look too, and a missing app is said", async () => {
    const source = { app: "dev.mini.teamboard", title: "Fix login", back: { view: "main", params: { task: "t1" } } };
    fx.viewOnly.add("s.a");
    await mount([info("a")], { a: sharedRoom([card("x", { source }), card("y")]) });
    await send({ session: "a", title: "Session a", kind: "meeting" });
    const [chip] = chips();
    expect([chip?.getAttribute("aria-label"), chip?.title]).toEqual(Array(2).fill("Open where this came from: Fix login, Board"));
    await act(async () => { chip?.click(); }); await settle();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    const key = async (el?: HTMLElement) => { await act(async () => { el?.focus(); el?.dispatchEvent(new KeyboardEvent("keydown", { key: "o", bubbles: true, cancelable: true })); }); await settle(); };
    await key(lane("agenda")[1]);
    expect(fx.openView).toHaveBeenCalledTimes(1);
    await key(lane("agenda")[0]);
    expect(fx.openView).toHaveBeenCalledTimes(2);
    fx.apps = [{ id: "dev.mini.teamboard", enabled: false }];
    await key(lane("agenda")[0]);
    expect(fx.openView).toHaveBeenCalledTimes(2);
    expect(notice()).toContain("Board is turned off. Turn it on in the Library, then try again.");
  });

  it("stays with a card that is moved, edited, or deleted and put back", async () => {
    const board = sharedRoom();
    await add(board, sessionCardsParams(MIXED));
    const first = () => root.querySelector<HTMLElement>(`[data-card="${board.ids()[1]}"]`);
    const key = async (k: string) => { await act(async () => { const c = first(); c?.focus(); c?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
    await key("2");
    expect(lane("notes")[0]?.querySelector(".card-source")?.textContent).toBe("p. 3");
    await key("Delete");
    expect(chips()).toHaveLength(2);
    await press("Undo", root);
    expect(lane("notes")[0]?.querySelector(".card-source")?.textContent).toBe("p. 3");
  });

  it("shows the chosen lane on a narrow window", async () => {
    fx.narrow = true;
    const board = sharedRoom([card("a")]);
    await mount([info("a")], { a: board });
    await send(fromBoard());
    await choose("Session a");
    await act(async () => { [...(sheet()?.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]') ?? [])][2]?.click(); });
    await press("Add 3 cards");
    expect(root.querySelector<HTMLElement>('[data-lane="actions"]')?.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>('[data-lane="agenda"]')?.hidden).toBe(true);
    expect(wordsIn("actions")).toHaveLength(3);
  });
});
