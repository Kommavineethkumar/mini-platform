// @vitest-environment happy-dom
// The board comes back (Trail, Labs; src/sessionBack.ts, `board` in src/feedbackLink.ts). Creative asks, with a session's id,
// what is in that session's frames on the board now. Canvas answers each sticky's words, the frame it sits in and when it was
// last written, from the newest arrival it can read: the board open here, else the shared board read once. Nothing else leaves.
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
import { feedbackNoteId, parseWorkFeedbackBoardNotes } from "@mini/sdk";
import { useServeBoardFeedback, type BoardFeedbackPane } from "../src/feedbackLink";
import type { BoxShape, Doc, ShapeId } from "../src/model";
import { arrivalNotes, readSessionBack, type SessionBackPane } from "../src/sessionBack";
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
const arrival = (board: string, id: string, ids: string[], session = "s1"): TrailEntry => ({ key: `${board}#${id}`, trail: [{ from: "creative", title: "Spring launch", at: 5, back: { ...BACK, session } }], ids });
const record = (board: string, id: string, frames: [string, string][]): SessionCardsRecord => ({ key: `${board}#${id}`, frames, cards: [] });

const frame = (text: string, x = 0): BoxShape => ({ kind: "frame", parent: { id: "root", pos: "a" }, x, y: 0, w: 400, h: 400, rot: 0, fill: "none", stroke: "none", text } as BoxShape);
const sticky = (parent: string, pos: string, text: string): BoxShape => ({ kind: "sticky", parent: { id: parent as ShapeId, pos }, x: 10, y: 10, w: 200, h: 120, rot: 0, fill: "ok", stroke: "none", text } as BoxShape);
/** Two lanes from the session: Ideas with two notes (one added on the board, votes on one), Shortlist with one moved there. */
function board(): Doc {
  return new Map<string, BoxShape>([
    ["f:1", frame("Ideas")],
    ["f:2", frame("Shortlist", 500)],
    ["s:1", sticky("f:1", "a", "Idea: Free trial for teams\n3 votes")],
    ["s:2", sticky("f:1", "b", "Ask the shop")],
    ["s:3", sticky("f:2", "a", "Pricing page")],
    ["r:1", { ...frame("Someone else's frame", 900) }],
    ["s:9", sticky("r:1", "a", "Not from the session")],
  ]) as unknown as Doc;
}
const AT: Record<string, number> = { "s:1": 100, "s:2": 300, "s:3": 200 };
const editedAt = (id: string) => AT[id];

describe("arrivalNotes: what is in the session's frames now", () => {
  it("each sticky's words as a card carries them, its frame's name, an opaque id and its last write, the newest first", () => {
    const out = arrivalNotes(SHARED, board(), { ids: ["f:1", "f:2"] }, record(SHARED, "h1", [["f:1", "Ideas"], ["f:2", "Shortlist"]]), editedAt);
    expect(out).toEqual([
      { id: feedbackNoteId(SHARED, "s:2"), text: "Ask the shop", lane: "Ideas", at: 300 },
      { id: feedbackNoteId(SHARED, "s:3"), text: "Pricing page", lane: "Shortlist", at: 200 },
      { id: feedbackNoteId(SHARED, "s:1"), text: "Free trial for teams", lane: "Ideas", at: 100 },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/Not from the session|s:1|votes/);
    expect(parseWorkFeedbackBoardNotes({ ok: true, notes: out }).state).toBe("known");
  });

  it("a lane renamed on the board comes back by its new name; without a record, the arrival's top-level frames; no times, 0", () => {
    const doc = new Map(board()) as Map<string, BoxShape>;
    doc.set("f:2", frame("Maybe later", 500));
    const out = arrivalNotes(SHARED, doc as unknown as Doc, { ids: ["f:1", "f:2", "s:1"] }, undefined);
    expect(out.map((n) => [n.text, n.lane, n.at])).toEqual([["Free trial for teams", "Ideas", 0], ["Ask the shop", "Ideas", 0], ["Pricing page", "Maybe later", 0]]);
  });

  it("a frame gone from the board brings nothing back", () => {
    const doc = new Map(board()) as Map<string, BoxShape>;
    doc.delete("f:2");
    expect(arrivalNotes(SHARED, doc as unknown as Doc, { ids: ["f:1"] }, record(SHARED, "h1", [["f:1", "Ideas"], ["f:2", "Shortlist"]])).map((n) => n.text))
      .toEqual(["Free trial for teams", "Ask the shop"]);
  });
});

function pane(o: { book: TrailEntry[]; records?: SessionCardsRecord[]; open?: ReturnType<SessionBackPane["open"]>; shared?: Doc | null }) {
  const reads: number[] = [];
  const p: SessionBackPane = {
    scope: () => TEAM, book: async () => o.book, records: async () => o.records ?? [], open: () => o.open ?? null,
    shared: async () => { reads.push(1); return o.shared ? { doc: o.shared, editedAt } : null; },
  };
  return { p, reads };
}

describe("readSessionBack: which board it reads", () => {
  it("the board open here, without reading the shared board again", async () => {
    const a = pane({ book: [arrival(SHARED, "h1", ["f:1"])], open: { board: SHARED, doc: board(), editedAt } });
    expect((await readSessionBack("s1", a.p))?.map((n) => n.text)).toEqual(["Ask the shop", "Free trial for teams"]);
    expect(a.reads).toEqual([]);
  });

  it("the shared board read once when it is not open here; a copy not open here is passed over for it", async () => {
    const a = pane({ book: [arrival(SHARED, "h1", ["f:2"]), arrival(COPY, "h2", ["f:1"])], shared: board() });
    expect((await readSessionBack("s1", a.p))?.map((n) => n.text)).toEqual(["Pricing page"]);
    expect(a.reads).toEqual([1]);
  });

  it("a copy open here is the board it reads", async () => {
    const a = pane({ book: [arrival(SHARED, "h1", ["f:2"]), arrival(COPY, "h2", ["f:1"])], open: { board: COPY, doc: board() } });
    expect((await readSessionBack("s1", a.p))?.map((n) => n.lane)).toEqual(["Ideas", "Ideas"]);
  });

  it("nothing for a session no board shows; null when no board can be read, the arrival is gone, or there is no scope", async () => {
    expect(await readSessionBack("s9", pane({ book: [arrival(SHARED, "h1", ["f:1"])] }).p)).toEqual([]);
    expect(await readSessionBack("s1", pane({ book: [arrival(SHARED, "h1", ["f:1"])], shared: null }).p)).toBeNull();
    expect(await readSessionBack("s1", pane({ book: [arrival(SHARED, "h1", ["x:1"])], shared: board() }).p)).toBeNull();
    const a = pane({ book: [arrival(SHARED, "h1", ["f:1"])], shared: board() });
    expect(await readSessionBack("s1", { ...a.p, scope: () => null })).toBeNull();
    expect(await readSessionBack("s1", { ...a.p, book: async () => { throw new Error("x"); } })).toBeNull();
  });
});

type OnCall = (name: string, args: unknown, from: { appId: string }) => unknown;
function fakeLink() {
  const served = new Map<string, { onCall?: OnCall; features?: string[] }>();
  return {
    served,
    link: {
      provide: (id: string, opts: { onCall?: OnCall; features?: string[] }) => { served.set(id, opts); return { publish() {}, signal() {}, close: () => { served.delete(id); } }; },
      consume: (id: string) => ({ status: { link: id, state: "down", reason: "no_provider" }, on: () => () => {}, call: async () => null, close() {} }),
    },
  };
}
const kvOf = (values: Record<string, unknown>) => ({ get: async (k: string) => values[k], set: async () => {}, delete: async () => {}, list: async () => [] }) as unknown as BoardFeedbackPane["kv"];

describe("served on work.feedback.canvas", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(async () => { await act(() => render(null, root)); mocks.link = undefined; });
  function Serve(p: { on: boolean; pane: () => BoardFeedbackPane }) { useServeBoardFeedback(p.on, p.pane); return null; }
  const scopeOf = (s: CollabScope) => ({ scope: () => s }) as unknown as BoardFeedbackPane["collab"];

  it("says `board` and answers the stickies of the shared board open here", async () => {
    const l = fakeLink();
    mocks.link = l.link;
    const kv = kvOf({ [TRAIL_BOOK_KEY]: [arrival(SHARED, "h1", ["f:1", "f:2"])], [SESSION_CARDS_KEY]: { v: 1, arrivals: [record(SHARED, "h1", [["f:1", "Ideas"], ["f:2", "Shortlist"]])] } });
    await act(() => render(h(Serve, { on: true, pane: () => ({ collab: scopeOf(TEAM), kv, feedbackRoom: null, doc: board(), editedAt }) }), root));
    const p = l.served.get("work.feedback.canvas");
    expect(p?.features).toContain("board");
    const out = await p?.onCall?.("board", { session: "s1" }, { appId: "dev.mini.creative" }) as { ok: boolean; notes: { text: string }[] };
    expect(out.ok).toBe(true);
    expect(out.notes.map((n) => n.text)).toEqual(["Ask the shop", "Pricing page", "Free trial for teams"]);
    expect(await p?.onCall?.("board", { session: "s1", lane: "Ideas" }, { appId: "a" })).toEqual({ ok: false });
  });

  it("a copy open here answers from the copy", async () => {
    const l = fakeLink();
    mocks.link = l.link;
    const kv = kvOf({ [TRAIL_BOOK_KEY]: [arrival(COPY, "h1", ["f:2"])] });
    await act(() => render(h(Serve, { on: true, pane: () => ({ collab: scopeOf(TEAM), kv, feedbackRoom: null, doc: null, copy: { board: "canvas.copy.abc", doc: board() } }) }), root));
    const out = await l.served.get("work.feedback.canvas")?.onCall?.("board", { session: "s1" }, { appId: "a" });
    expect(out).toEqual({ ok: true, notes: [{ id: feedbackNoteId(COPY, "s:3"), text: "Pricing page", lane: "Shortlist", at: 0 }] });
  });
});
