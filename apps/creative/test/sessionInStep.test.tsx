// @vitest-environment happy-dom
// Keeping the session in step (Trail, Labs): Builder's Update tells the newest review session started from that app what changed,
// in one card no person wrote ("What changed in <app>": New, Not in the app now). The card names the app, never a person; while
// nobody took it up its words are replaced, else a new one is added; people's cards are never touched; nothing new adds nothing;
// a view-only or ended session is refused; the lab off serves nothing. The rooms are real (personal scope); the link is faked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { personalCollabScope, type CollabScope, type WireOp } from "@mini/types";
import type { TrailEntry } from "@mini/kit";

const mocks = vi.hoisted(() => ({ link: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link : Reflect.get(t, k)) }) };
});
import {
  createCollabRoom, liveSession, MiniApiError, WORK_FEEDBACK_LINKS, WORK_FEEDBACK_UPDATE_CALL, type CollabHost, type CollabRoom, type CollabRoomOptions, type CollabSendResult, type MiniCollab,
  type WorkOutline, type WorkScreen,
} from "@mini/sdk";
import { useServeSessionFeedback, sessionNotes } from "../src/feedbackLink";
import {
  appOutlineId, boardOf, itemProblem, newCards, roomOf, validItem, writerOf, type AppOutline, type Card, type Item, type SessionInfo,
} from "../src/model";
import {
  appCardTimes, arrivalOutline, arrivalScreen, keepArrivalOutline, newestSessionFrom, onSessionTold, outlineChanges, refreshedAppCards, TOLD_LIMITS, toldText,
  updateSession, type Told,
} from "../src/sessionInStep";
import { keepOpenRoom, TRAIL_BOOK_KEY } from "../src/trail";
import { act } from "preact/test-utils";
import { fakeCollabHost, fakePortal, teamScope } from "../../../sdk/js/test/harness";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const opened: { name: string; opts: CollabRoomOptions<unknown> }[] = [];
  const closed: string[] = [];
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.creative" };
  const collab: MiniCollab = {
    scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(),
    room: (async (name: string, opts: CollabRoomOptions<unknown> = {}) => {
      opened.push({ name, opts });
      const r = await createCollabRoom(host, name, opts);
      const close = r.close.bind(r);
      r.close = () => { closed.push(name); close(); };
      return r;
    }) as MiniCollab["room"],
  };
  return { collab, opened, closed };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const ASHA = { id: "u_asha", name: "Asha Rao" };
const BEN = { id: "u_ben", name: "Ben Ito" };
const started = (session: string, project = "p1"): TrailEntry => ({ key: session, trail: [{ from: "builder", title: "Tally", at: 1, back: { project } }] });
const LISTED: Record<string, SessionInfo> = { s1: { title: "Review: Tally", kind: "review", by: ASHA, at: 1 } };

const OLD: WorkOutline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one", "Reset"] }] };
const NOW: WorkOutline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one", "Sign up"] }] };
/** The app's parts in page order, as Builder sends them with the outline (the screen in the session). */
const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }, { k: "button", t: "Sign up" }];
const LATER: WorkOutline = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one", "Sign up", "Export"] }] };
const PEOPLE: { id: string; value: Item }[] = [
  { id: "c1", value: { t: "card", text: "Make the list sort by date", lane: "change", by: ASHA, at: 10 } },
  { id: "c2", value: { t: "card", text: "Works well on a phone", lane: "good", by: BEN, at: 20 } },
  { id: "v:c1:u_ben", value: { t: "vote", card: "c1", by: BEN, at: 30 } },
];

async function setup(o: { baseline?: WorkOutline | null; book?: TrailEntry[]; screen?: WorkScreen } = {}) {
  const f = fakeCollab(SCOPE);
  const kv = fakeKv();
  await kv.set(TRAIL_BOOK_KEY, o.book ?? [started("s1")]);
  const seed = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
  await seed.batch(PEOPLE.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
  seed.close();
  const baseline = o.baseline === undefined ? OLD : o.baseline;
  if (baseline) await keepArrivalOutline(f.collab, "s1", baseline, 5, o.screen);
  // The session as a session screen here has it open: the provider writes through it.
  const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
  f.opened.length = 0; f.closed.length = 0;
  const pane = { collab: f.collab, kv: kv as never, listed: (s: string) => LISTED[s], openRoom: () => room };
  /** The same, with the session open nowhere here. */
  const away = { collab: f.collab, kv: kv as never, listed: (s: string) => LISTED[s] };
  const appCards = () => room.entries().filter((e) => e.value.t === "card" && (e.value as Card).fromApp) as { id: string; value: Card }[];
  const kept = () => room.get(appOutlineId("builder"))?.value as AppOutline | undefined;
  return { f, kv, room, pane, away, appCards, kept };
}
const FAR = Number.MAX_SAFE_INTEGER;

describe("what the session keeps and refuses (model.ts)", () => {
  const appCard: Card = { t: "card", text: "What changed in Tally", lane: "good", at: 1, fromApp: { app: "builder", at: 1 } };
  it("takes a card written by an app and no person, and refuses any other shape of it", () => {
    expect(itemProblem(appCard)).toBeNull();
    expect(writerOf(appCard)).toBe("Builder");
    expect(itemProblem({ ...appCard, by: ASHA })).not.toBeNull();
    expect(itemProblem({ ...appCard, fromApp: { app: "builder", at: 1, by: "u_asha" } })).not.toBeNull();
    expect(itemProblem({ ...appCard, fromApp: { app: "canvas", at: 1 } })).not.toBeNull();
    expect(itemProblem({ t: "vote", card: "c1", at: 1, fromApp: { app: "builder", at: 1 } })).not.toBeNull();
    expect(itemProblem({ t: "card", text: "x", lane: "good", at: 1 })).not.toBeNull();
  });

  it("keeps what an app said of itself under its own id only, text only, with no other keys", () => {
    const told: AppOutline = { t: "outline", app: "builder", outline: OLD, at: 1 };
    expect(validItem("o:builder", told)).toBeNull();
    expect(validItem("o:canvas", told)).not.toBeNull();
    expect(validItem("c9", told)).not.toBeNull();
    expect(validItem("o:builder", appCard)).not.toBeNull();
    expect(validItem("o:builder", { ...told, by: ASHA })).not.toBeNull();
    expect(validItem("o:builder", { ...told, outline: { ...OLD, extra: 1 } })).not.toBeNull();
    expect(validItem("o:builder", { ...told, outline: { title: "T", groups: [{ title: "B", items: ["x".repeat(121)] }] } })).not.toBeNull();
  });

  it("keeps the app's screen beside the outline, read strictly: parts of a known kind with words only, at most 40 of 60", () => {
    const told: AppOutline = { t: "outline", app: "builder", outline: OLD, at: 1 };
    expect(validItem("o:builder", { ...told, screen: SCREEN })).toBeNull();
    const bad: unknown[] = [
      [], {}, "x", [{ k: "image", t: "Logo" }], [{ k: "button", t: "Go", by: "Asha" }], [{ k: "button", t: "  " }], [{ k: "button" }],
      [{ k: "field", t: "x".repeat(61) }], [{ k: "heading", t: "Two\nlines" }], Array.from({ length: 41 }, () => ({ k: "button", t: "a" })),
    ];
    for (const screen of bad) expect(validItem("o:builder", { ...told, screen })).not.toBeNull();
  });

  it("an app card arrives on the board as new for everyone, and never goes back to Builder as a note", () => {
    const entries = [...PEOPLE, { id: "a1", value: appCard }];
    const board = boardOf(entries, "review", "u_asha");
    expect(newCards(new Set(["c1", "c2"]), board, "u_asha")).toEqual(["a1"]);
    expect(sessionNotes("s1", entries).map((n) => n.text)).toEqual(["Make the list sort by date", "Works well on a phone"]);
  });
});

describe("the words of the card", () => {
  it("lists what is new and what is no longer in the app, by group and words", () => {
    expect(outlineChanges(OLD, NOW)).toEqual({ added: ["Sign up"], gone: ["Reset"] });
    expect(outlineChanges(OLD, OLD)).toEqual({ added: [], gone: [] });
    expect(toldText("Tally", outlineChanges(OLD, NOW))).toBe("What changed in Tally\nNew: Sign up\nNot in the app now: Reset");
    expect(toldText("Tally", { added: [], gone: ["Reset"] })).toBe("What changed in Tally\nNot in the app now: Reset");
  });

  it("stays short: a few parts each, cut, then how many more, within a card's length", () => {
    const many = Array.from({ length: 30 }, (_, i) => `Part ${i} ${"x".repeat(100)}`);
    const text = toldText("A".repeat(200), { added: many, gone: many });
    expect(text.length).toBeLessThanOrEqual(500);
    expect(text).toContain(`and ${30 - TOLD_LIMITS.items} more`);
  });

  it("reads the outline a hand-off from Builder carried, and nothing else", () => {
    expect(arrivalOutline({ handoff: { from: "builder", outline: OLD } })).toEqual(OLD);
    expect(arrivalOutline({ handoff: { from: "canvas", outline: OLD } })).toBeNull();
    expect(arrivalOutline({ handoff: { from: "builder", outline: { ...OLD, by: "Asha" } } })).toBeNull();
    expect(arrivalOutline({ handoff: { from: "builder" } })).toBeNull();
  });

  it("reads the screen a hand-off from Builder carried, strictly, only for a review session", () => {
    const sent = (h: Record<string, unknown>) => ({ handoff: { from: "builder", kind: "review", outline: OLD, screen: SCREEN, ...h } });
    expect(arrivalScreen(sent({}))).toEqual(SCREEN);
    expect(arrivalScreen(sent({ from: "canvas" }))).toBeNull();
    expect(arrivalScreen(sent({ kind: "brainstorm" }))).toBeNull();
    expect(arrivalScreen(sent({ screen: undefined }))).toBeNull();
    // A part it cannot read, and the whole screen is left out (never half a screen).
    expect(arrivalScreen(sent({ screen: [...SCREEN, { k: "image", t: "Logo" }] }))).toBeNull();
    expect(arrivalScreen(sent({ screen: [{ k: "button", t: "Go", by: "Asha" }] }))).toBeNull();
    expect(arrivalScreen(sent({ screen: [] }))).toBeNull();
  });

  it("finds the newest session started from that app that is listed here", () => {
    const listed = (s: string) => (s === "s3" ? undefined : LISTED.s1);
    expect(newestSessionFrom([started("s1"), started("s2"), started("s3"), started("s4", "p2")], "p1", listed)).toBe("s2");
    expect(newestSessionFrom([started("s4", "p2")], "p1", listed)).toBeUndefined();
  });
});

describe("updateSession: telling the session what changed", () => {
  it("adds one card written by no person, keeps what was told, and leaves people's cards exactly as they were", async () => {
    const s = await setup();
    const people = copy(s.room.entries().filter((e) => PEOPLE.some((p) => p.id === e.id)));
    s.room.close();
    expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.away, () => 100)).toEqual({ added: 1, gone: 1 });
    // Read without joining: presence off, closed after.
    expect(s.f.opened).toEqual([{ name: roomOf("s1"), opts: expect.objectContaining({ presenceMs: 0 }) }]);
    expect(s.f.closed).toEqual([roomOf("s1"), roomOf("s1")]);
    const again = await s.f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    const entries = again.entries();
    const [card, ...more] = entries.filter((e) => e.value.t === "card" && (e.value as Card).fromApp) as { id: string; value: Card }[];
    expect(more).toEqual([]);
    expect(card?.value).toEqual({ t: "card", text: "What changed in Tally\nNew: Sign up\nNot in the app now: Reset", lane: "good", at: 100, fromApp: { app: "builder", at: 100 } });
    for (const leak of ["Asha", "Ben", "u_", "by"]) expect(JSON.stringify(card?.value)).not.toContain(leak);
    expect(again.get(appOutlineId("builder"))?.value).toMatchObject({ outline: NOW, base: OLD, card: card?.id, said: card?.value.text });
    expect(copy(entries.filter((e) => PEOPLE.some((p) => p.id === e.id)))).toEqual(people);
    again.close();
  });

  it("replaces the words of its own card while nobody took it up, measured from what the session saw before it", async () => {
    const s = await setup();
    await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 100);
    const first = s.appCards()[0]?.id;
    expect(await updateSession({ project: "p1", outline: LATER }, FAR, s.pane, () => 200)).toEqual({ added: 1, gone: 0 });
    expect(s.appCards().map((c) => [c.id, c.value.text])).toEqual([[first, "What changed in Tally\nNew: Sign up, Export\nNot in the app now: Reset"]]);
    // Back as it was before the card: the card nobody took up goes.
    expect(await updateSession({ project: "p1", outline: OLD }, FAR, s.pane, () => 300)).toEqual({ added: 1, gone: 2 });
    expect(s.appCards()).toEqual([]);
    expect(s.kept()).toEqual({ t: "outline", app: "builder", outline: OLD, at: 300 });
  });

  it("adds a new card once people voted on, reacted to, edited or labelled the last one; that one stays as they left it", async () => {
    const takeUp: [string, (room: CollabRoom<Item, unknown>, id: string, c: Card) => Promise<unknown>][] = [
      ["vote", (room, id) => room.update(`v:${id}:u_ben`, { t: "vote", card: id, by: BEN, at: 150 })],
      ["reaction", (room, id) => room.update(`r:${id}:u_ben:agree`, { t: "react", card: id, kind: "agree", by: BEN, at: 150 })],
      ["edit", (room, id, c) => room.update(id, { ...c, text: "We like the new Sign up" })],
      ["label", (room, id, c) => room.update(id, { ...c, label: "question" })],
    ];
    for (const [, take] of takeUp) {
      const s = await setup();
      await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 100);
      const first = s.appCards()[0];
      if (!first) throw new Error("no card");
      await take(s.room, first.id, first.value);
      const theirs = copy(s.room.get(first.id)?.value);
      expect(await updateSession({ project: "p1", outline: LATER }, FAR, s.pane, () => 200)).toEqual({ added: 1, gone: 0 });
      const cards = s.appCards();
      expect(cards).toHaveLength(2);
      expect(copy(s.room.get(first.id)?.value)).toEqual(theirs);
      expect(cards.find((c) => c.id !== first.id)?.value.text).toBe("What changed in Tally\nNew: Export");
    }
  });

  it("nothing new since the session was last told: answers 0 and 0 and writes nothing", async () => {
    const s = await setup();
    await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 100);
    const before = copy(s.room.entries());
    expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 200)).toEqual({ added: 0, gone: 0 });
    expect(copy(s.room.entries())).toEqual(before);
  });

  it("a session never told of the app is told quietly where it starts, with no card", async () => {
    const s = await setup({ baseline: null });
    expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 100)).toEqual({ added: 0, gone: 0 });
    expect(s.appCards()).toEqual([]);
    expect(s.kept()).toEqual({ t: "outline", app: "builder", outline: NOW, at: 100 });
  });

  it("refuses a view-only session, an ended one, another app's project, a late answer, and nothing listed here", async () => {
    const s = await setup();
    const viewOnly = { get: s.room.get.bind(s.room), entries: s.room.entries.bind(s.room), batch: vi.fn(), arrangement: () => ({}), status: "live", readOnly: true };
    expect(await updateSession({ project: "p1", outline: NOW }, FAR, { ...s.pane, openRoom: () => viewOnly })).toBeNull();
    expect(viewOnly.batch).not.toHaveBeenCalled();
    expect(await updateSession({ project: "p2", outline: NOW }, FAR, s.pane)).toBeNull();
    expect(await updateSession({ project: "p1", outline: NOW }, FAR, { ...s.pane, listed: () => undefined })).toBeNull();
    expect(await updateSession({ project: "p1", outline: NOW }, 50, s.pane, () => 100)).toBeNull();
    expect(s.appCards()).toEqual([]);
    const live = liveSession(s.room);
    expect(await live.start({ title: "Review: Tally", kind: "review" })).toEqual({ ok: true });
    expect(await live.end()).toEqual({ ok: true });
    live.close();
    expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.pane)).toBeNull();
    expect(s.appCards()).toEqual([]);
  });

  it("the person with the session open here hears it and can take it back in one step, until someone takes the card up", async () => {
    const s = await setup();
    const heard: Told[] = [];
    const off = onSessionTold((t) => heard.push(t));
    try {
      expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 100)).toEqual({ added: 1, gone: 1 });
      expect(heard.map((t) => [t.session, t.said, t.room === s.room])).toEqual([["s1", "Builder added what changed in Tally.", true]]);
      expect(await heard[0]?.undo()).toBe(true);
      expect(s.appCards()).toEqual([]);
      expect(s.kept()).toEqual({ t: "outline", app: "builder", outline: OLD, at: 5 });
      // Told again, then someone votes: Undo leaves it be.
      await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 200);
      const id = s.appCards()[0]?.id ?? "";
      await s.room.update(`v:${id}:u_ben`, { t: "vote", card: id, by: BEN, at: 210 });
      expect(await heard[1]?.undo()).toBe(false);
      expect(s.appCards()).toHaveLength(1);
    } finally {
      off();
    }
    // A session not open here is told without anyone hearing.
    const t = await setup();
    const quiet: Told[] = [];
    const off2 = onSessionTold((x) => quiet.push(x));
    t.room.close();
    await updateSession({ project: "p1", outline: NOW }, FAR, t.away, () => 100);
    off2();
    expect(quiet).toEqual([]);
  });

  it("can't undo a Builder update after a reviewer revises the card and restores the same words", async () => {
    const s = await setup();
    const heard: Told[] = [];
    const off = onSessionTold((t) => heard.push(t));
    try {
      expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 100)).toEqual({ added: 1, gone: 1 });
      const card = s.appCards()[0];
      if (!card) throw new Error("No Builder card");
      const first = s.room.get(card.id);
      if (!first) throw new Error("No saved Builder entry");
      const edited = await s.room.patch(card.id, { text: "Check the sign-up page" }, card.value);
      const restored = await s.room.patch(card.id, { text: card.value.text }, edited.value);
      expect(restored.value).toEqual(first.value);
      expect(restored.seq).toBeGreaterThan(first.seq);
      expect(restored.pending).not.toBe(true);
      const beforeUndo = s.room.entries();
      expect(await heard[0]?.undo()).toBe(false);
      expect(s.room.entries()).toEqual(beforeUndo);
      const reopened = await s.f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
      try {
        expect(reopened.get(card.id)).toMatchObject({ value: restored.value, seq: restored.seq });
        expect(reopened.get(appOutlineId("builder"))?.value).toMatchObject({ outline: NOW });
      } finally {
        reopened.close();
      }
    } finally {
      off();
      s.room.close();
    }
  });

  it("can undo a Builder update without touching a newer unrelated reviewer card", async () => {
    const s = await setup();
    const heard: Told[] = [];
    const off = onSessionTold((t) => heard.push(t));
    try {
      expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 100)).toEqual({ added: 1, gone: 1 });
      const other = PEOPLE[0]?.value as Card;
      const edited = await s.room.patch("c1", { text: "Sort by date or name" }, other);
      expect(await heard[0]?.undo()).toBe(true);
      expect(s.appCards()).toEqual([]);
      expect(s.room.get("c1")).toMatchObject({ value: edited.value, seq: edited.seq });
      expect(s.kept()).toEqual({ t: "outline", app: "builder", outline: OLD, at: 5 });
    } finally {
      off();
      s.room.close();
    }
  });

  it("knows a card whose words the app wrote again, so it can arrive again", () => {
    const card = (at: number): Card => ({ t: "card", text: "What changed", lane: "good", at, fromApp: { app: "builder", at } });
    const people: Card = { t: "card", text: "x", lane: "good", at: 1, by: ASHA };
    const seen = appCardTimes([{ id: "a1", card: card(1) }, { id: "c1", card: people }]);
    expect([...seen]).toEqual([["a1", 1]]);
    expect(refreshedAppCards(seen, [{ id: "a1", card: card(1) }])).toEqual([]);
    expect(refreshedAppCards(seen, [{ id: "a1", card: card(2) }, { id: "a2", card: card(2) }])).toEqual(["a1"]);
  });
});

describe("the screen in the session (1.4, feature `screen`)", () => {
  const REORDERED: WorkScreen = [{ k: "button", t: "Add one" }, { k: "heading", t: "Tally" }, { k: "button", t: "Sign up" }];

  it("a session started from the hand-off keeps the screen with the outline; one without a screen works as before", async () => {
    const f = fakeCollab(SCOPE);
    await keepArrivalOutline(f.collab, "s1", OLD, 5, SCREEN);
    await keepArrivalOutline(f.collab, "s2", OLD, 5);
    const room = await f.collab.room<Item, unknown>(roomOf("s1"), { validate: validItem, presenceMs: 0 });
    expect(room.get(appOutlineId("builder"))?.value).toEqual({ t: "outline", app: "builder", outline: OLD, at: 5, screen: SCREEN });
    room.close();
    const plain = await f.collab.room<Item, unknown>(roomOf("s2"), { validate: validItem, presenceMs: 0 });
    expect(plain.get(appOutlineId("builder"))?.value).toEqual({ t: "outline", app: "builder", outline: OLD, at: 5 });
    plain.close();
  });

  it("an update with a screen keeps the new screen beside the card it writes; the card's words are as before", async () => {
    const s = await setup();
    expect(await updateSession({ project: "p1", outline: NOW, screen: SCREEN }, FAR, s.pane, () => 100)).toEqual({ added: 1, gone: 1 });
    expect(s.appCards().map((c) => c.value.text)).toEqual(["What changed in Tally\nNew: Sign up\nNot in the app now: Reset"]);
    expect(s.kept()).toMatchObject({ outline: NOW, base: OLD, screen: SCREEN });
    for (const leak of ["Asha", "Ben", "u_"]) expect(JSON.stringify(s.kept())).not.toContain(leak);
  });

  it("a change of page order alone is kept quietly: the new screen, no card, 0 and 0; the same screen again writes nothing", async () => {
    const s = await setup();
    await updateSession({ project: "p1", outline: NOW, screen: SCREEN }, FAR, s.pane, () => 100);
    const card = s.appCards()[0];
    expect(await updateSession({ project: "p1", outline: NOW, screen: REORDERED }, FAR, s.pane, () => 200)).toEqual({ added: 0, gone: 0 });
    expect(s.kept()).toMatchObject({ outline: NOW, base: OLD, card: card?.id, said: card?.value.text, screen: REORDERED, at: 200 });
    expect(s.appCards()).toEqual(card ? [card] : []);
    const before = copy(s.room.entries());
    expect(await updateSession({ project: "p1", outline: NOW, screen: REORDERED }, FAR, s.pane, () => 300)).toEqual({ added: 0, gone: 0 });
    expect(copy(s.room.entries())).toEqual(before);
  });

  it("an update without a screen drops the one kept, so the sketch never shows an older screen than the outline", async () => {
    const s = await setup();
    await updateSession({ project: "p1", outline: NOW, screen: SCREEN }, FAR, s.pane, () => 100);
    expect(await updateSession({ project: "p1", outline: NOW }, FAR, s.pane, () => 200)).toEqual({ added: 0, gone: 0 });
    expect(s.kept()?.screen).toBeUndefined();
    expect(s.kept()).toMatchObject({ outline: NOW, base: OLD });
  });

  it("Undo of the update puts back the screen the session had", async () => {
    const s = await setup({ screen: SCREEN });
    const heard: Told[] = [];
    const off = onSessionTold((t) => heard.push(t));
    try {
      expect(await updateSession({ project: "p1", outline: NOW, screen: REORDERED }, FAR, s.pane, () => 100)).toEqual({ added: 1, gone: 1 });
      expect(s.kept()?.screen).toEqual(REORDERED);
      expect(await heard[0]?.undo()).toBe(true);
      expect(s.kept()).toEqual({ t: "outline", app: "builder", outline: OLD, at: 5, screen: SCREEN });
    } finally {
      off();
      s.room.close();
    }
  });
});

describe("team session update and undo require room receipts", () => {
  async function sharedSession() {
    const portal = fakePortal();
    const scope = teamScope();
    const key = appOutlineId("builder");
    portal.set(key, { t: "outline", app: "builder", outline: OLD, at: 5 });
    const route = vi.fn(portal.request);
    const h = fakeCollabHost(scope, { request: route });
    const room = await createCollabRoom<Item, unknown>(h.host, roomOf("s1"), { validate: validItem, presenceMs: 0 });
    await h.kv.set(TRAIL_BOOK_KEY, [started("s1")]);
    const collab: MiniCollab = { scope: h.host.scope, onScope: h.host.onScope, room: () => { throw new Error("Session is already open"); }, setMode: vi.fn() };
    const pane = { collab, kv: h.kv, listed: (id: string) => LISTED[id], openRoom: () => room };
    const heard: Told[] = [];
    const off = onSessionTold((t) => heard.push(t));
    const tell = (outline: WorkOutline, at: number) => updateSession({ project: "p1", outline }, FAR, pane, () => at);
    const offline = () => route.mockRejectedValueOnce(new MiniApiError("network_error", "No connection.", 0));
    const close = () => { off(); room.close(); };
    return { portal, key, room, heard, tell, offline, route, close };
  }

  it("does not report success for a queued update or an identical repeat of that pending outline", async () => {
    const s = await sharedSession();
    try {
      s.offline();
      expect(await s.tell(NOW, 100)).toBeNull();
      expect(s.room.get(s.key)).toMatchObject({ pending: true, value: { outline: NOW } });
      expect(s.portal.entries[s.key].value.outline).toEqual(OLD);
      expect(await s.tell(NOW, 200)).toBeNull();
      expect(s.heard).toEqual([]);
    } finally { s.close(); }
  });

  it("does not announce a removal when just the outline was acknowledged", async () => {
    const s = await sharedSession();
    try {
      expect(await s.tell(NOW, 100)).toEqual({ added: 1, gone: 1 });
      const card = s.room.get(s.key)?.value as AppOutline;
      if (!card.card) throw new Error("Missing saved card");
      const before = s.portal.entries[card.card];
      // A reply that did not account for the delete cannot support a take-back notice.
      s.route.mockImplementationOnce(async (method, path, body: { ops: WireOp[] }) => {
        const [del, outline] = body.ops;
        expect(del).toMatchObject({ op: "del", id: card.card });
        expect(outline).toMatchObject({ op: "set", id: s.key });
        const reply = await s.portal.request(method, path, { ...body, ops: [outline] }) as CollabSendResult;
        return { ...reply, applied: reply.applied.map((ack) => ({ ...ack, i: 1 })) };
      });
      expect(await s.tell(OLD, 200)).toBeNull();
      expect(s.portal.entries[s.key].value.outline).toEqual(OLD);
      expect(s.portal.entries[card.card]).toEqual(before);
      expect(s.heard).toHaveLength(1);
    } finally { s.close(); }
  });

  it("reports an Undo as unconfirmed when the reverse writes are only queued", async () => {
    const s = await sharedSession();
    try {
      expect(await s.tell(NOW, 100)).toEqual({ added: 1, gone: 1 });
      expect(s.heard).toHaveLength(1);
      s.offline();
      expect(await s.heard[0]?.undo()).toBe(false);
      expect(s.room.get(s.key)).toMatchObject({ pending: true, value: { outline: OLD } });
      expect(s.portal.entries[s.key].value.outline).toEqual(NOW);
    } finally { s.close(); }
  });

  it("confirms Undo of a stored removal and restores the exact deleted app card", async () => {
    const s = await sharedSession();
    try {
      expect(await s.tell(NOW, 100)).toEqual({ added: 1, gone: 1 });
      const outline = s.room.get(s.key)?.value as AppOutline;
      if (!outline.card) throw new Error("Missing saved card");
      const before = s.portal.entries[outline.card].value;
      expect(await s.tell(OLD, 200)).toEqual({ added: 1, gone: 1 });
      expect(s.portal.entries[outline.card]).toMatchObject({ tomb: true });
      expect(s.heard).toHaveLength(2);
      expect(await s.heard[1]?.undo()).toBe(true);
      expect(s.portal.entries[outline.card].value).toEqual(before);
      expect(s.portal.entries[s.key].value).toEqual(outline);
    } finally { s.close(); }
  });
});

describe("work.feedback.creative serves update (Labs, Trail)", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); mocks.link = undefined; });
  function fakeLink() {
    const served = new Map<string, { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }>();
    return { served, link: { provide: (id: string, opts: { features?: string[]; onCall?: (name: string, args: unknown, from: { appId: string }) => unknown }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; } } };
  }
  const Serve = ({ on, pane }: { on: boolean; pane: Parameters<typeof useServeSessionFeedback>[1] }) => { useServeSessionFeedback(on, pane); return null; };

  it("says it has update only while the lab is on, and answers with counts only", async () => {
    const s = await setup();
    // The session screen has the session open, as Session.tsx says it does.
    const shut = keepOpenRoom("s1", s.room);
    const l = fakeLink();
    mocks.link = l.link;
    await act(async () => { render(h(Serve, { on: false, pane: () => s.pane }), root); });
    expect(l.served.size).toBe(0);
    await act(async () => { render(h(Serve, { on: true, pane: () => s.pane }), root); });
    const served = l.served.get(WORK_FEEDBACK_LINKS.creative);
    expect(served?.features).toEqual(["answered", "update", "ask", "screen", "made", "talk", "talk-back", "talk-live", "review-live"]);
    const out = await served?.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: NOW }, { appId: "dev.mini.builder" });
    expect(out).toEqual({ ok: true, added: 1, gone: 1 });
    expect(s.appCards()).toHaveLength(1);
    // 1.4: the update may carry the app's parts in page order, kept with the outline; a screen it cannot read refuses the call.
    expect(await served?.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: NOW, screen: SCREEN }, { appId: "dev.mini.builder" })).toEqual({ ok: true, added: 0, gone: 0 });
    expect(s.kept()?.screen).toEqual(SCREEN);
    expect(await served?.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: NOW, screen: [{ k: "button", t: "Go", by: "Asha" }] }, { appId: "dev.mini.builder" }))
      .toEqual({ ok: false, added: 0, gone: 0 });
    expect(s.kept()?.screen).toEqual(SCREEN);
    expect(await served?.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p9", outline: NOW }, { appId: "dev.mini.builder" })).toEqual({ ok: false, added: 0, gone: 0 });
    await act(async () => { render(h(Serve, { on: false, pane: () => s.pane }), root); });
    expect(l.served.size).toBe(0);
    shut();
  });

  it.each(["disable Trail during the read", "switch workspace during the read", "disable Trail while opening a session"] as const)(
    "leaves a pending update unapplied if you %s before the batch starts", async (change) => {
      const s = await setup();
      const quiet = change === "disable Trail while opening a session";
      const shut = quiet ? () => {} : keepOpenRoom("s1", s.room);
      const heard: Told[] = [];
      const off = onSessionTold((t) => heard.push(t));
      const l = fakeLink();
      mocks.link = l.link;
      const mount = (on: boolean) => act(async () => { render(h(Serve, { on, pane: () => s.pane }), root); });
      const request = () => l.served.get(WORK_FEEDBACK_LINKS.creative)?.onCall?.(
        WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: NOW }, { appId: "dev.mini.builder" },
      );
      let started = () => {};
      let release = () => {};
      const entered = new Promise<void>((resolve) => { started = resolve; });
      const resume = new Promise<void>((resolve) => { release = resolve; });
      try {
        if (quiet) {
          const open = s.f.collab.room;
          vi.spyOn(s.f.collab, "room").mockImplementationOnce(async (...args) => {
            const room = await open(...args);
            started();
            await resume;
            return room;
          });
        } else {
          const read = s.kv.get;
          vi.spyOn(s.kv, "get").mockImplementationOnce(async (key) => {
            started();
            await resume;
            return read(key);
          });
        }
        await mount(true);
        const pending = request();
        expect(pending).toBeDefined();
        await entered;
        const before = copy(s.room.entries());
        if (change === "switch workspace during the read") {
          vi.spyOn(s.f.collab, "scope").mockReturnValue(personalCollabScope("local:ws_2", { workspace: "Other space" }));
        } else {
          await mount(false);
          expect(l.served.size).toBe(0);
          await mount(true);
        }
        release();
        expect(await pending).toEqual({ ok: false, added: 0, gone: 0 });
        expect(heard).toEqual([]);
        expect(copy(s.room.entries())).toEqual(before);
        expect(s.f.closed).toEqual(quiet ? [roomOf("s1")] : []);
        if (change !== "switch workspace during the read") {
          expect(await request()).toEqual({ ok: true, added: 1, gone: 1 });
        }
      } finally {
        release();
        off();
        shut();
        s.room.close();
      }
    },
  );

});
