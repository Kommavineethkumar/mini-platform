// @vitest-environment happy-dom
// The board knows the session (Trail, Labs; src/sessionBoards.ts, `boards` in src/feedbackLink.ts). Creative asks, with a session's
// id, which boards on this device show that session's cards. Canvas answers from Trail's book and the card ids kept with each
// arrival: each board's name, whether it shows an older version (when it can tell, by Creative's cards now), and its way back.
// Nothing else: no card words, names or votes. The link is faked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabScope } from "@mini/types";
import type { TrailEntry } from "@mini/kit";

const mocks = vi.hoisted(() => ({ link: undefined as unknown }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "link" ? mocks.link : Reflect.get(t, k)) }) };
});
import type { LinkStatus, WorkCards, WorkCardsSource } from "@mini/sdk";
import { useServeBoardFeedback, type BoardFeedbackPane } from "../src/feedbackLink";
import type { Doc } from "../src/model";
import { boardsHere, COPY_NAME, readSessionBoards, sessionBoards, type SessionBoardsPane } from "../src/sessionBoards";
import { SESSION_CARDS_KEY, type SessionCardsRecord } from "../src/sessionInStep";
import { TRAIL_BOOK_KEY } from "../src/trail";

const TEAM: CollabScope = {
  kind: "workspace", key: collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "local:ws_1" }), account: "acc", orgId: "org", workspaceId: "local:ws_1",
  label: { workspace: "Design team" }, role: "member", capabilities: capabilitiesFor("member", "workspace"),
};
const PERSONAL = personalCollabScope("local:ws_1", { workspace: "My space" });
const SHARED = `${TEAM.key}|`;
const COPY = `${PERSONAL.key}|canvas.copy.abc`;
const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };
const stop = (back = BACK) => ({ from: "creative" as const, title: back.title, at: 5, back });
const arrival = (board: string, id: string, ids: string[], back = BACK): TrailEntry => ({ key: `${board}#${id}`, trail: [stop(back)], ids });
const record = (board: string, id: string, cards: string[]): SessionCardsRecord => ({ key: `${board}#${id}`, frames: [], cards });
const cards = (...ids: string[]): WorkCards => ({ lanes: [{ title: "Ideas", cards: ids.map((id) => ({ id, text: `Card words ${id}` })) }], at: 9 });
const here = boardsHere(TEAM);
const nowhere = () => undefined;

describe("which boards show the session", () => {
  it("names the shared board by its workspace or project, and a copy as a copy", () => {
    expect(here).toEqual({ shared: SHARED, name: "Design team", copies: `${PERSONAL.key}|canvas.copy.` });
    expect(boardsHere({ ...TEAM, label: { workspace: "Design team", project: "Launch" } }).name).toBe("Launch");
    expect(COPY_NAME).toBe("Copy of the board");
  });

  it("on one board: its name, not older when the board has every card, and the way back to the arrival's frames", () => {
    const out = sessionBoards({ book: [arrival(SHARED, "h1", ["f:1", "f:2"])], records: [record(SHARED, "h1", ["c1", "c2"])], session: "s1", here, has: nowhere, cards: cards("c1", "c2") });
    expect(out).toEqual([{ name: "Design team", older: false, back: { go: "f:1,f:2" } }]);
  });

  it("on two boards: the newest first, one board once (its newest arrival), the copy with its name in the way back", () => {
    const book = [arrival(SHARED, "h1", ["f:1"]), arrival(COPY, "h2", ["f:7"]), arrival(SHARED, "h3", ["f:3"])];
    const out = sessionBoards({ book, records: [], session: "s1", here, has: nowhere, cards: null });
    expect(out).toEqual([
      { name: "Design team", back: { go: "f:3" } },
      { name: COPY_NAME, back: { go: "f:7", board: "canvas.copy.abc" } },
    ]);
  });

  it("older: the session has a card the arrival does not", () => {
    const records = [record(SHARED, "h1", ["c1"]), record(COPY, "h2", ["c1", "c2"])];
    const out = sessionBoards({ book: [arrival(SHARED, "h1", ["f:1"]), arrival(COPY, "h2", ["f:7"])], records, session: "s1", here, has: nowhere, cards: cards("c1", "c2") });
    expect(out.map((b) => [b.name, b.older])).toEqual([[COPY_NAME, false], ["Design team", true]]);
  });

  it("none: another session, another scope's board, an arrival from Builder, or an arrival whose frames are gone from the open board", () => {
    const other = arrival(SHARED, "h1", ["f:1"], { ...BACK, session: "s2" });
    const elsewhere = arrival("w:acc/org/local:ws_9|", "h2", ["f:1"]);
    const builder: TrailEntry = { key: `${SHARED}#h3`, trail: [{ from: "builder", title: "Tally", at: 1, back: { project: "p1" } }], ids: ["f:1"] };
    expect(sessionBoards({ book: [other, elsewhere, builder], records: [], session: "s1", here, has: nowhere, cards: null })).toEqual([]);
    const gone = sessionBoards({ book: [arrival(SHARED, "h1", ["f:1", "f:2"])], records: [], session: "s1", here, has: (b) => (b === SHARED ? () => false : undefined), cards: null });
    expect(gone).toEqual([]);
    // Some of it left: only what is still there is the way back.
    const part = sessionBoards({ book: [arrival(SHARED, "h1", ["f:1", "f:2"])], records: [], session: "s1", here, has: (b) => (b === SHARED ? (id) => id === "f:2" : undefined), cards: null });
    expect(part).toEqual([{ name: "Design team", back: { go: "f:2" } }]);
  });

  it("unknown: an arrival kept before card ids were, or no cards from Creative, says only that the board shows the session", () => {
    expect(sessionBoards({ book: [arrival(SHARED, "h1", ["f:1"])], records: [], session: "s1", here, has: nowhere, cards: cards("c1") }))
      .toEqual([{ name: "Design team", back: { go: "f:1" } }]);
    expect(sessionBoards({ book: [arrival(SHARED, "h1", ["f:1"])], records: [record(SHARED, "h1", ["c1"])], session: "s1", here, has: nowhere, cards: null }))
      .toEqual([{ name: "Design team", back: { go: "f:1" } }]);
  });

  it("answers at most 8 boards", () => {
    const book = Array.from({ length: 10 }, (_, i) => arrival(`${PERSONAL.key}|canvas.copy.c${i}`, `h${i}`, ["f:1"]));
    expect(sessionBoards({ book, records: [], session: "s1", here, has: nowhere, cards: null })).toHaveLength(8);
  });
});

/** A pane over this book and these records, with Creative's cards answered by `answer`. */
function pane(o: { book: TrailEntry[]; records?: SessionCardsRecord[]; answer?: (back: Record<string, unknown>) => Promise<WorkCards | null>; open?: ReturnType<SessionBoardsPane["open"]> }) {
  const asked: Record<string, unknown>[] = [];
  const source: WorkCardsSource = { ask: async (back) => { asked.push(back); return o.answer ? o.answer(back) : null; }, rest: vi.fn() };
  const p: SessionBoardsPane = { scope: () => TEAM, book: async () => o.book, records: async () => o.records ?? [], open: () => o.open ?? null, cards: source, now: () => 0 };
  return { p, asked };
}

describe("readSessionBoards: what the provider does when asked", () => {
  it("asks Creative for the session's cards by the way back the arrival kept, once, and only when a record can be compared", async () => {
    const a = pane({ book: [arrival(SHARED, "h1", ["f:1"]), arrival(COPY, "h2", ["f:7"])], records: [record(SHARED, "h1", ["c1"])], answer: async () => cards("c1", "c2") });
    expect(await readSessionBoards("s1", a.p, 2000)).toEqual([{ name: COPY_NAME, back: { go: "f:7", board: "canvas.copy.abc" } }, { name: "Design team", older: true, back: { go: "f:1" } }]);
    expect(a.asked).toEqual([BACK]);
    const b = pane({ book: [arrival(SHARED, "h1", ["f:1"])], answer: async () => cards("c1") });
    expect(await readSessionBoards("s1", b.p, 2000)).toEqual([{ name: "Design team", back: { go: "f:1" } }]);
    expect(b.asked).toEqual([]);
  });

  it("Creative's cards that come late leave older out rather than hold the answer", async () => {
    const a = pane({ book: [arrival(SHARED, "h1", ["f:1"])], records: [record(SHARED, "h1", ["c1"])], answer: () => new Promise(() => {}) });
    expect(await readSessionBoards("s1", a.p, 150)).toEqual([{ name: "Design team", back: { go: "f:1" } }]);
  });

  it("the board open here says what is on it; nothing for an unknown session; null without a scope", async () => {
    const a = pane({ book: [arrival(SHARED, "h1", ["f:1"])], open: { board: SHARED, has: () => false } });
    expect(await readSessionBoards("s1", a.p, 2000)).toEqual([]);
    expect(await readSessionBoards("s9", pane({ book: [arrival(SHARED, "h1", ["f:1"])] }).p, 2000)).toEqual([]);
    expect(await readSessionBoards("s1", { ...a.p, scope: () => null }, 2000)).toBeNull();
  });
});

type OnCall = (name: string, args: unknown, from: { appId: string }) => unknown;
/** A link where Canvas's provider can be called and Creative's `work.cards.creative` answers `answer`. */
function fakeLink(answer: () => unknown) {
  const served = new Map<string, { onCall?: OnCall; features?: string[] }>();
  const calls: [string, string, unknown][] = [];
  const closed: string[] = [];
  return {
    served, calls, closed,
    link: {
      provide: (id: string, opts: { onCall?: OnCall; features?: string[] }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => {
        let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
        const subs = new Set<(s: LinkStatus) => void>();
        setTimeout(() => { status = { link: id, state: "up", peer: { appId: "dev.mini.creative", version: "1.0.0", features: [] } }; for (const f of subs) f(status); }, 0);
        return {
          get status() { return status; },
          on: (ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; },
          call: async (name: string, args: unknown) => { calls.push([id, name, args]); return answer(); },
          close: () => { closed.push(id); },
        };
      },
    },
  };
}
function kvOf(values: Record<string, unknown>): BoardFeedbackPane["kv"] {
  return { get: async (k: string) => values[k], set: async () => {}, delete: async () => {}, list: async () => [] } as unknown as BoardFeedbackPane["kv"];
}

describe("served on work.feedback.canvas", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(async () => { await act(() => render(null, root)); mocks.link = undefined; });
  function Serve(p: { on: boolean; pane: () => BoardFeedbackPane }) { useServeBoardFeedback(p.on, p.pane); return null; }
  const scopeOf = (s: CollabScope) => ({ scope: () => s }) as unknown as BoardFeedbackPane["collab"];

  it("says `boards` and answers names, older and ways back only; Creative's link rests after", async () => {
    const l = fakeLink(() => cards("c1", "c2"));
    mocks.link = l.link;
    const kv = kvOf({ [TRAIL_BOOK_KEY]: [arrival(SHARED, "h1", ["f:1", "f:2"])], [SESSION_CARDS_KEY]: { v: 1, arrivals: [record(SHARED, "h1", ["c1"])] } });
    const doc = new Map([["f:1", {}]]) as unknown as Doc;
    await act(() => render(h(Serve, { on: true, pane: () => ({ collab: scopeOf(TEAM), kv, feedbackRoom: null, doc }) }), root));
    const p = l.served.get("work.feedback.canvas");
    expect(p?.features).toContain("boards");
    const out = await p?.onCall?.("boards", { session: "s1" }, { appId: "dev.mini.creative" });
    expect(out).toEqual({ ok: true, boards: [{ name: "Design team", older: true, back: { go: "f:1" } }] });
    expect(l.calls).toEqual([["work.cards.creative", "cards", { back: BACK }]]);
    expect(l.closed).toEqual(["work.cards.creative"]);
    expect(JSON.stringify(out)).not.toContain("Card words");
    expect(await p?.onCall?.("boards", { session: "s1", title: "Spring launch" }, { appId: "a" })).toEqual({ ok: false });
  });

  it("a copy board open here is the board it checks", async () => {
    const l = fakeLink(() => null);
    mocks.link = l.link;
    const kv = kvOf({ [TRAIL_BOOK_KEY]: [arrival(COPY, "h1", ["f:7"])] });
    const copyDoc = new Map() as unknown as Doc;
    await act(() => render(h(Serve, { on: true, pane: () => ({ collab: scopeOf(TEAM), kv, feedbackRoom: null, doc: null, copy: { board: "canvas.copy.abc", doc: copyDoc } }) }), root));
    expect(await l.served.get("work.feedback.canvas")?.onCall?.("boards", { session: "s1" }, { appId: "a" })).toEqual({ ok: true, boards: [] });
  });

  it("with the lab off, nothing is served", async () => {
    const l = fakeLink(() => null);
    mocks.link = l.link;
    await act(() => render(h(Serve, { on: false, pane: () => ({ collab: scopeOf(TEAM), kv: kvOf({}), feedbackRoom: null, doc: null }) }), root));
    expect(l.served.size).toBe(0);
  });
});
