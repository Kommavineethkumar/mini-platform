// @vitest-environment happy-dom
// Carry on from last time: a new session's empty board offers the actions the last one of its kind left, once for everyone, and
// the old session's recap says who took them up.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calmCardId, hiddenCard } from "../src/calm";
import { catchUpOf } from "../src/catchUp";
import { broughtText, earlierSessions, lastTimeText, openActions, readLastTime } from "../src/lastTime";
import { boardOf, LAST_ID, lastDay, RULES_ID, validItem, type Card, type Entry, type Item, type Kind, type Person, type SessionInfo } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), opened: [] as [string, unknown][], me: { id: "u_ana", name: "Ana" }, readOnly: false, key: "k", book: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {},
      room: async (name: string, o: { presenceMs?: number }) => {
        fx.opened.push([name, o.presenceMs]);
        const r = fx.rooms.get(name) as Shared | undefined;
        if (!r) throw new Error("This room cannot be opened.");
        return r.as(fx.me, fx.readOnly);
      },
    },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    kv: { get: async (k: string) => (k === "mini.creative.sources.v1" ? fx.book : undefined), set: async (k: string, v: unknown) => { if (k === "mini.creative.sources.v1") fx.book = v; } }, onViewParams: () => () => {}, activeInterval: () => () => {},
  },
}));
const { Session } = await import("../src/Session");
const { App } = await import("../src/App");
const { mini } = await import("@mini/sdk");

const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" }, CY = { id: "u_cy", name: "Cy" };
const DAY = 86_400_000, NOW = Date.now(), THEN = NOW - 7 * DAY;
const info = (o: Partial<SessionInfo> = {}): SessionInfo => ({ title: "Weekly sync", kind: "meeting", by: ANA, at: THEN, ...o });
const row = (id: string, o: Partial<SessionInfo> = {}) => ({ id, value: info(o) });
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "actions", by: BEN, at: THEN + 1, ...o } });
const live = (ended: boolean, at = THEN) => ({ "mini.live": { v: 1, title: "Weekly sync", kind: "meeting", host: ANA, startedAt: at, endedAt: ended ? at + 1000 : null, timer: null, spotlight: null } });
const ACTIONS = [card("a", { text: "Book the venue", at: THEN + 2 }), card("b", { text: "Ask for the budget", by: CY, at: THEN + 3 }), card("n", { text: "It rained", lane: "notes" }), card("c", { text: "Draft the invite", lane: "agenda", label: "action", at: THEN + 4 })];
const SESSIONS = [row("old"), row("new", { at: NOW })];

let roots: HTMLDivElement[] = [];
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); fx.rooms.clear(); fx.opened = []; fx.readOnly = false; fx.me = ANA; fx.book = undefined; });
afterEach(async () => { for (const r of roots) { await act(() => render(null, r)); r.remove(); } roots = []; });
// Each act draws once: opening the board, finding the old session and reading it are three.
const settle = async () => { for (let n = 0; n < 4; n++) await act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); }); };
const put = (old: Shared | null = sharedRoom(ACTIONS, "k", live(true)), board = sharedRoom()) => { if (old) fx.rooms.set("s.old", old); fx.rooms.set("s.new", board); return { old, board }; };
async function open(me: Person = ANA, o: { session?: string; sessions?: { id: string; value: SessionInfo }[]; readOnly?: boolean; kind?: Kind } = {}) {
  fx.me = me; fx.readOnly = o.readOnly ?? false;
  const root = document.body.appendChild(document.createElement("div"));
  roots.push(root);
  const show = (sessions: { id: string; value: SessionInfo }[]) => act(async () => { render(<Session opening={{ session: o.session ?? "new", title: "Weekly sync", kind: o.kind ?? "meeting" }} onBack={() => {}} sessions={sessions} />, root); });
  await show(o.sessions ?? SESSIONS);
  await settle();
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
  return {
    root, show, button, line: () => root.querySelector(".last-time")?.querySelector(".catch-text")?.textContent ?? null,
    press: async (name: string) => { await act(async () => { const b = button(name); if (!b) throw new Error(`No ${name}`); b.click(); }); await settle(); },
    said: () => root.querySelector('main > span.sr-only[role="status"]')?.textContent,
    cards: (lane: string) => [...root.querySelectorAll(`[data-lane="${lane}"] .card[data-card]`)].map((c) => c.querySelector(".card-text")?.textContent),
  };
}
const offer = `Last time, on ${lastDay(THEN)}: 3 actions`;

describe("what the host hid last time", () => {
  it("is not offered, counted or brought onto the next board", async () => {
    const { board } = put(sharedRoom([...ACTIONS, { id: calmCardId("b"), value: hiddenCard("b", { by: CY }, ANA, THEN + 9) as unknown as Item }], "k", live(true)));
    const a = await open();
    expect(a.line()).toBe(`Last time, on ${lastDay(THEN)}: 2 actions`);
    await a.press("Bring them in");
    expect(a.cards("actions")).toEqual(["Book the venue"]);
    expect(board.ids()).toHaveLength(3);
  });
});

describe("bringing them in", () => {
  it("brings where a card came from along: a page on the card, and what this device keeps of it here", async () => {
    const page = { app: "dev.mini.browser", ref: { kind: "page" as const, url: "https://example.com/a" } }, note = { app: "dev.mini.notes", title: "Plan", ref: { kind: "note" as const, id: "n1" } };
    fx.book = { v: 1, rows: [{ room: JSON.stringify(["k", ANA.id]), card: "b", source: note, at: 1 }] };
    const { board } = put(sharedRoom([card("a", { text: "Book the venue", source: page }), card("b", { text: "Ask for the budget", at: THEN + 2 })], "k", live(true)));
    const a = await open();
    await a.press("Bring them in");
    expect(board.ids().map((id) => board.value(id)).flatMap((v) => (v?.t === "card" ? [v.source] : []))).toEqual([page, undefined]);
    expect([...a.root.querySelectorAll(".card-source")].map((c) => c.textContent)).toEqual(["example.com", "Notes"]);
    expect((fx.book as { rows: unknown[] }).rows).toHaveLength(2);
  });

  it("adds the open actions in their lanes, with who wrote them and the day, says so, and marks the old ones", async () => {
    const { old, board } = put();
    const a = await open();
    expect(a.line()).toBe(offer);
    expect(a.said()).toBe(offer);
    // Read quietly: nobody is shown in the old session.
    expect(fx.opened.filter(([n]) => n === "s.old")).toEqual([["s.old", 0]]);
    a.button("Bring them in")?.focus();
    await a.press("Bring them in");
    expect(a.line()).toBeNull();
    // The button went with the line: the keyboard goes on to a card it brought.
    expect(document.activeElement?.closest(".card")?.querySelector(".from-last")).toBeTruthy();
    expect(a.cards("actions")).toEqual(["Book the venue", "Ask for the budget"]);
    expect(a.cards("agenda")).toEqual(["Draft the invite"]);
    const foot = a.root.querySelector('[data-lane="actions"] .card-foot');
    expect(foot?.querySelector(".by")?.textContent).toBe("Ben");
    expect(foot?.querySelector(".from-last")?.textContent).toBe(`From ${lastDay(THEN)}`);
    // Its day says where it is from: no "New" beside it.
    expect(a.root.querySelector(".new-mark")).toBeNull();
    expect(a.said()).toBe(`3 actions from ${lastDay(THEN)} brought in.`);
    expect(board.ids()).toHaveLength(4);
    expect(["a", "b", "c", "n"].map((id) => (old?.value(id) as Card | undefined)?.taken?.session)).toEqual(["new", "new", "new", undefined]);
  });

  it("two people press at once: the actions are there once, both see them and hear it, and nobody sees an error", async () => {
    const { board } = put();
    const a = await open(ANA), b = await open(BEN);
    let go = () => {};
    board.gate.wait = new Promise((r) => { go = r; });
    await act(async () => { a.button("Bring them in")?.click(); b.button("Bring them in")?.click(); });
    go();
    await settle();
    expect(board.ids()).toHaveLength(4);
    for (const p of [a, b]) {
      expect(p.line()).toBeNull();
      expect(p.cards("actions")).toEqual(["Book the venue", "Ask for the budget"]);
      expect(p.said()).toBe(`3 actions from ${lastDay(THEN)} brought in.`);
      expect(p.root.querySelector('.creative-notice[data-tone="danger"]')).toBeNull();
    }
    // One of them deletes a card: it is not offered or brought in again.
    await act(async () => { await board.write([{ op: "del", id: board.ids().find((i) => i.startsWith("l:")) ?? "" }]); });
    expect([a.line(), b.line()]).toEqual([null, null]);
  });

  it("a press that reaches the room late changes nothing a teammate has done to the cards since", async () => {
    const { board } = put();
    const a = await open(ANA), b = await open(BEN);
    const held = () => { let go = () => {}; board.gate.wait = new Promise((r) => { go = r; }); return () => go(); };
    const first = held();
    await act(async () => { a.button("Bring them in")?.click(); });
    const second = held();
    await act(async () => { b.button("Bring them in")?.click(); });
    first();
    await settle();
    board.gate.wait = Promise.resolve();
    const id = board.ids().find((i) => i.startsWith("l:")) ?? "";
    await act(async () => { await board.write([{ op: "set", id, value: { ...(board.value(id) as Card), text: "Book the big room" } }]); });
    second();
    await settle();
    expect((board.value(id) as Card).text).toBe("Book the big room");
    expect(b.root.querySelector('.creative-notice[data-tone="danger"]')).toBeNull();
  });

  it("stays while someone else writes the first card, and a second person sees the result without pressing", async () => {
    const { board } = put();
    const a = await open(ANA), b = await open(BEN);
    await act(async () => { await board.write([{ op: "set", ...card("x", { lane: "agenda" }) }]); });
    expect(a.line()).toBe(offer);
    await a.press("Bring them in");
    expect(b.line()).toBeNull();
    expect(b.cards("actions")).toHaveLength(2);
  });

  it("can be taken back in one step, and the old session no longer says they were taken up", async () => {
    const { old, board } = put();
    const a = await open();
    await a.press("Bring them in");
    expect(a.root.querySelector(".creative-undo")?.textContent).toContain("3 actions added");
    await a.press("Undo");
    expect(board.ids()).toEqual([]);
    expect((old?.value("a") as Card | undefined)?.taken).toBeNull();
    expect(a.line()).toBe(offer);
  });

  it("Undo leaves an action a teammate has voted on", async () => {
    const { board } = put();
    const a = await open();
    await a.press("Bring them in");
    const id = board.ids().find((i) => i.startsWith("l:")) ?? "";
    await act(async () => { await board.write([{ op: "set", id: `v:${id}:u_ben`, value: { t: "vote", card: id, by: BEN, at: NOW } }]); });
    await a.press("Undo");
    expect(board.ids()).toEqual([LAST_ID, id, `v:${id}:u_ben`]);
    expect(a.line()).toBeNull();
  });

  it("a write that fails says so, and the line is back to press again once that is read", async () => {
    const { board, old } = put();
    const a = await open();
    board.gate.fail = new Error("No answer.");
    await a.press("Bring them in");
    expect(a.root.querySelector('.creative-notice[data-tone="danger"]')?.textContent).toContain("The actions were not brought in: No answer.");
    await act(async () => { a.root.querySelector<HTMLButtonElement>(".creative-notice .mini-banner-dismiss button")?.click(); });
    expect(a.line()).toBe(offer);
    expect((old?.value("a") as Card | undefined)?.taken).toBeUndefined();
    board.gate.fail = undefined;
    await a.press("Bring them in");
    expect(a.cards("actions")).toHaveLength(2);
  });
});

describe("where people meet it", () => {
  const real = window.matchMedia;
  afterEach(() => { window.matchMedia = real; });

  it("on a phone, brings the lane they go to into sight", async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes("width"), media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
    put(sharedRoom(ACTIONS.slice(0, 2), "k", live(true)));
    const a = await open();
    const shown = () => a.root.querySelector<HTMLElement>("section.lane:not([hidden])")?.dataset.lane;
    expect(shown()).toBe("agenda");
    await a.press("Bring them in");
    expect(shown()).toBe("actions");
  });

  it("in a session opened from Creative's own list", async () => {
    put();
    const rows = SESSIONS.map((e) => ({ ...e, seq: 1 }));
    fx.rooms.set("sessions", { as: (me: Person) => ({ ...sharedRoom().as(me), entries: () => rows, get: (id: string) => rows.find((r) => r.id === id) }) });
    const root = document.body.appendChild(document.createElement("div"));
    roots.push(root);
    await act(async () => { render(<App />, root); });
    await settle();
    await act(async () => { root.querySelector<HTMLElement>(".session-open")?.click(); });
    await settle();
    expect(root.querySelector(".last-time .catch-text")?.textContent).toBe(offer);
  });
});

describe("when nothing is offered", () => {
  it("to someone who can only look, who still sees what a teammate brings in", async () => {
    put();
    const v = await open(CY, { readOnly: true });
    expect(v.line()).toBeNull();
    expect(fx.opened.map(([n]) => n)).toEqual(["s.new"]);
    const a = await open(ANA);
    await a.press("Bring them in");
    expect(v.cards("actions")).toHaveLength(2);
  });

  it("once put away, by that person only, also when they come back", async () => {
    put();
    const a = await open(ANA), b = await open(BEN);
    await a.press("Dismiss");
    expect(a.line()).toBeNull();
    expect(b.line()).toBe(offer);
    expect((await open(ANA)).line()).toBeNull();
  });

  it("on a board that already has cards, one that has ended, or with no actions left", async () => {
    put(undefined, sharedRoom([card("x")]));
    expect((await open()).line()).toBeNull();
    put(undefined, sharedRoom([], "k", live(true, NOW - 5000)));
    expect((await open()).line()).toBeNull();
    put(sharedRoom([card("n", { lane: "notes" }), card("d", { changed: { at: 1 } })], "k", live(true)));
    expect((await open()).line()).toBeNull();
  });

  it("when the old session has gone from the list, before or while the line shows, or cannot be read", async () => {
    put();
    expect((await open(ANA, { sessions: [row("new", { at: NOW })] })).line()).toBeNull();
    const b = await open(BEN);
    expect(b.line()).toBe(offer);
    await b.show([row("new", { at: NOW })]);
    expect(b.line()).toBeNull();
    fx.rooms.delete("s.old");
    const c = await open(CY);
    expect(c.line()).toBeNull();
    expect(c.root.querySelector('.creative-notice[data-tone="danger"]')).toBeNull();
  });
});

describe("hidden votes", () => {
  it("in the old session give nothing away: written order, and no vote or count comes along", async () => {
    const vote = (id: string, p: Person): Entry<Item> => ({ id: `v:${id}:${p.id}`, value: { t: "vote", card: id, by: p, at: 1 } });
    const { board } = put(sharedRoom([...ACTIONS, vote("b", ANA), vote("b", CY), { id: RULES_ID, value: { t: "rules", votes: 0, hidden: true, by: ANA, at: 1 } }], "k", live(true)));
    const a = await open();
    await a.press("Bring them in");
    expect(a.cards("actions")).toEqual(["Book the venue", "Ask for the budget"]);
    expect(board.ids().some((i) => i.startsWith("v:"))).toBe(false);
  });

  it("in the new session change nothing", async () => {
    const { board } = put(undefined, sharedRoom([{ id: RULES_ID, value: { t: "rules", votes: 0, hidden: true, by: ANA, at: 1 } }]));
    const a = await open();
    await a.press("Bring them in");
    expect(board.ids()).toHaveLength(5);
    expect(a.root.querySelector(".vote")?.getAttribute("aria-label")).toContain("votes hidden");
  });
});

describe("the old session's recap", () => {
  it("says which session took an action up, by its title now, and says nothing once that session is gone", async () => {
    put(sharedRoom([card("a", { taken: { session: "new" } }), card("b")], "k", live(true)));
    const a = await open(ANA, { session: "old", sessions: [row("old"), row("new", { at: NOW, title: "Weekly sync, 24 Dec" })] });
    const items = () => [...a.root.querySelectorAll(".recap-item")].map((i) => i.textContent);
    expect(items()).toEqual(["Card aTaken up in Weekly sync, 24 Dec", "Card b"]);
    await a.show([row("old")]);
    expect(items()).toEqual(["Card a", "Card b"]);
  });
});

describe("which session, and which cards", () => {
  const opening = { session: "new", title: "weekly  Sync", kind: "meeting" as const };
  it("the same title first, then the newest of the kind; never another kind, a later one or itself", () => {
    const rows = [row("new", { at: NOW }), row("o1", { at: NOW - 3 * DAY, title: "Budget" }), row("o2", { at: NOW - 9 * DAY }), row("o3", { at: NOW - 8 * DAY }), row("r", { kind: "review", at: NOW - DAY }), row("later", { at: NOW + DAY })];
    expect(earlierSessions(rows, opening, "meeting").map((e) => e.session)).toEqual(["o3", "o2", "o1"]);
  });

  it("goes past one still running, one never held and one never started; a planned one whose time is over counts", async () => {
    fx.rooms.set("s.r", sharedRoom(ACTIONS, "k", live(false)));
    fx.rooms.set("s.e", sharedRoom([], "k", live(true)));
    fx.rooms.set("s.i", sharedRoom(ACTIONS));
    fx.rooms.set("s.p", sharedRoom(ACTIONS));
    const at = (n: number) => ({ at: NOW - n * DAY });
    const all = [row("r", at(1)), row("e", at(2)), row("i", at(3)), row("p", { ...at(9), starts: NOW - 4 * DAY, ends: NOW - 4 * DAY + 1000 })];
    const got = await readLastTime(mini.collab, "k", earlierSessions(all, opening, "meeting"), "new", () => true);
    expect(got).toMatchObject({ session: "p", at: NOW - 4 * DAY, cards: [{ id: "c" }, { id: "a" }, { id: "b" }] });
    expect(await readLastTime(mini.collab, "other team", earlierSessions([row("p", at(1))], opening, "meeting"), "new", () => true)).toBeNull();
  });

  it("leaves out Done and what another listed session has taken up", () => {
    const list = [card("a", { lane: "todo", label: "action" }), card("d", { lane: "done", label: "action" }), card("p", { lane: "todo" }), card("t", { lane: "todo", label: "action", taken: { session: "c1" } })];
    expect(openActions(list, "build", "new", () => true).map((c) => c.id)).toEqual(["a"]);
    expect(openActions(list, "build", "new", (s) => s !== "c1").map((c) => c.id)).toEqual(["a", "t"]);
  });

  it("names a session with another title, but not one Creative named itself", () => {
    const l = { session: "o", at: THEN, cards: [{ id: "a", card: ACTIONS[0]?.value as Card }] };
    expect(lastTimeText({ ...l, title: "Budget" }, "Weekly sync")).toBe(`Last time, on ${lastDay(THEN)} (Budget): 1 action`);
    expect(lastTimeText({ ...l, title: "Meeting · Dec 17" }, "Meeting · Dec 24")).toBe(`Last time, on ${lastDay(THEN)}: 1 action`);
  });

  it("says earlier today for a session held the same day, not a date", () => {
    const now = new Date(2026, 11, 24, 15).getTime(), at = new Date(2026, 11, 24, 9).getTime();
    const l = { session: "o", at, title: "Weekly sync", cards: [{ id: "a", card: ACTIONS[0]?.value as Card }] };
    expect(lastTimeText(l, "Weekly sync", now)).toBe("Earlier today: 1 action");
    expect(lastTimeText({ ...l, title: "Budget" }, "Weekly sync", now)).toBe("Earlier today (Budget): 1 action");
    expect(broughtText({ at, cards: 2 }, now)).toBe("2 actions from earlier today brought in.");
    expect(lastTimeText(l, "Weekly sync", now + DAY)).toBe(`Last time, on ${lastDay(at, now + DAY)}: 1 action`);
  });

  it("the day names its year only when that is not this one", () => {
    const at = new Date(2026, 11, 17).getTime();
    expect(lastDay(at, new Date(2026, 11, 24).getTime(), "en-GB")).toBe("17 December");
    expect(lastDay(at, new Date(2027, 0, 7).getTime(), "en-GB")).toBe("17 December 2026");
  });

  it("refuses entries that are not in shape, and says nobody wrote a brought-in card just now", () => {
    expect(validItem(LAST_ID, { t: "last", session: "old", at: 1, cards: 2 })).toBeNull();
    for (const [id, v] of [["x", { t: "last", session: "old", at: 1, cards: 2 }], [LAST_ID, card("a").value], [LAST_ID, { t: "last", session: "old", at: 1, cards: 2, by: ANA }], [LAST_ID, { t: "last", session: "../x", at: 1, cards: 1 }],
      ["a", { ...card("a").value, last: { at: 1, by: ANA } }], ["a", { ...card("a").value, taken: { session: "no good" } }]] as const) expect(validItem(id, v)).not.toBeNull();
    const list = [card("a", { at: NOW, last: { at: THEN } })];
    const caught = catchUpOf(list, boardOf(list, "meeting", ANA.id), ANA.id, THEN, false);
    expect([caught?.cards.size, caught?.people]).toEqual([1, []]);
  });
});
