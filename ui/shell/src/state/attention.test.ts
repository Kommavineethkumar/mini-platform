// What needs you, first (state/attention.ts): the classes, the unseen latch, the "really seen" gate and the list post-passes.
import { describe, expect, it } from "vitest";
import {
  ATTENTION_RANK, EMPTY_LEDGER, IDLE_ATTENTION, LEDGER_MAX, NO_ATTENTION, PRESENT_MS, UNSEEN_TTL_MS, WORKING_TTL_MS,
  attentionOf, canSee, holdAttention, isWorkingRow, liftGroups, liftLens, liftRows, lookupOf, needsRow, parseLedger, requestRowKeys,
  serializeLedger, stepLedger, withUnseen, type Attention, type AttentionLedger, type AttentionLookup, type AttentionRequest,
} from "./attention";
import { agentSidebarState, parseAgent } from "../../../../apps/terminal/src/agents";
import { keyOf, type SbEntry } from "./sidebarModel";

const AGENT = "dev.mini.agent", BROWSER = "dev.mini.browser";
const T0 = new Date(2026, 11, 10, 14, 0).getTime();
const MIN = 60_000;
const NONE: ReadonlySet<string> = new Set();
const e = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: `${appId} ${id}`, ...extra });
const chat = (id: string, state: SbEntry["state"] = {}, extra: Partial<SbEntry> = {}) => e(AGENT, id, { kind: "chat", state, ...extra });
const run = (id: string, state: SbEntry["state"], extra: Partial<SbEntry> = {}) => e(AGENT, `run:${id}`, { kind: "run", state, ...extra });
const request = (runId: string, o: Partial<AttentionRequest> = {}): AttentionRequest => ({
  id: `q-${runId}`, status: "pending", actor: { kind: "agent", appId: AGENT, runId }, expiresAt: T0 + 10 * MIN, ...o,
});
const keys = (...list: SbEntry[]) => new Set(list.map(keyOf));
const ledger = (o: Partial<AttentionLedger> = {}): AttentionLedger => ({ ...EMPTY_LEDGER, ...o });
const cls = (row: SbEntry, l: AttentionLedger = EMPTY_LEDGER, asked: ReadonlySet<string> = NONE) => attentionOf(row, l, asked).cls;
/** Steps the ledger through successive lists, one minute apart, nothing seen. */
const steps = (...lists: SbEntry[][]) => lists.reduce((l, list, i) => stepLedger(l, list, NONE, NONE, T0 + i * MIN), EMPTY_LEDGER);

describe("classes", () => {
  it("puts a run that waits on the person in needs", () => {
    const waiting = run("r1", { agent: true });
    expect(attentionOf(waiting, EMPTY_LEDGER, NONE)).toEqual({ cls: "needs", rank: 0, at: 0 });
    expect(attentionOf({ ...waiting, lastActiveAt: T0 }, EMPTY_LEDGER, NONE).at).toBe(T0);
    expect(needsRow(waiting, NONE)).toBe(true);
    expect(isWorkingRow(waiting)).toBe(false);
  });
  it("puts a tab whose permission card waits in needs", () => {
    expect(cls(e(BROWSER, "t1", { state: { badge: "asking" }, subtitle: "news.example is asking to use your camera" }))).toBe("needs");
    expect(cls(e(BROWSER, "t2", { state: { badge: 3 } }))).toBe("idle");
  });
  it("names the run row of a pending approval, by `run:<id>` or the bare id", () => {
    const prefixed = run("r1", { agent: true, loading: true });
    const bare = e(AGENT, "r2", { kind: "run", state: { agent: true, loading: true } });
    const asked = requestRowKeys([request("r1"), request("r2")], [prefixed, bare], T0);
    expect(asked).toEqual(keys(prefixed, bare));
    expect(cls(prefixed, EMPTY_LEDGER, asked)).toBe("needs");
    expect(cls(bare, EMPTY_LEDGER, asked)).toBe("needs");
    expect(cls(prefixed)).toBe("working");
  });
  it("names nothing for an expired, decided or non-agent request, or a run with no row", () => {
    const row = run("r1", { agent: true, loading: true });
    expect(requestRowKeys([request("r1", { expiresAt: T0 })], [row], T0).size).toBe(0);
    expect(requestRowKeys([request("r1", { status: "allowed" })], [row], T0).size).toBe(0);
    expect(requestRowKeys([request("r1", { actor: { kind: "app", appId: AGENT } })], [row], T0).size).toBe(0);
    expect(requestRowKeys([request("other")], [row], T0).size).toBe(0);
    expect(requestRowKeys([request("r1", { actor: { kind: "agent", appId: "dev.other", runId: "r1" } })], [row], T0).size).toBe(0);
  });
  it("counts an agent at work and a loading run, chat, session or task as working, a loading page as idle", () => {
    expect(cls(e(BROWSER, "t1", { state: { agent: true, loading: true } }))).toBe("working");
    expect(cls(chat("c1", { loading: true }))).toBe("working");
    expect(cls(e("dev.mini.term", "s1", { kind: "session", state: { loading: true } }))).toBe("working");
    expect(cls(e("dev.mini.tasks", "k1", { kind: "task", state: { loading: true } }))).toBe("working");
    expect(cls(e(BROWSER, "t2", { state: { loading: true } }))).toBe("idle");
    expect(cls(e("dev.mini.notes", "n1", { kind: "item", state: { loading: true } }))).toBe("idle");
    expect(cls(chat("c2"))).toBe("idle");
  });
  it("ranks a terminal session by what its agent does now, never by an agent merely being there", () => {
    const TERM = "dev.mini.terminal";
    // The rows Terminal publishes (apps/terminal/src/sessions.ts `sidebarEntries`): its own flags, not a model of them.
    const session = (id: string, status: string | null, unseen = false) => {
      const agent = status ? parseAgent({ id: "claude", status, since: 1 }) : null;
      return e(TERM, id, { kind: "session", state: { active: false, ...(agent ? agentSidebarState(agent, unseen) : {}) } });
    };
    const working = session("s1", "working"), asking = session("s1", "waiting"), plain = session("s1", null);
    expect(cls(working)).toBe("working");
    expect(isWorkingRow(working)).toBe(true);
    expect(cls(asking)).toBe("needs");
    expect(needsRow(asking, NONE)).toBe(true);
    expect(isWorkingRow(asking)).toBe(false);
    expect(cls(plain)).toBe("idle");
    // `agent` stays on the row for as long as the agent is in the session. Looked at and not at work, it is idle, never
    // "working": finished, failed, stopped, or in a state this build does not know.
    for (const status of ["done", "failed", "cancelled", "later"]) {
      const resting = session("s1", status);
      expect(resting.state).toEqual({ active: false, agent: true, asks: false });
      expect([status, cls(resting), isWorkingRow(resting)]).toEqual([status, "idle", false]);
      expect([status, cls(resting, steps([resting], [resting]))]).toEqual([status, "idle"]);
    }
    // A turn that ended with nobody looking is unread but does not ask (`asks: false`, orca-attention-session): it is unseen,
    // never "needs", and not at work.
    for (const status of ["done", "failed"]) {
      const ended = session("s1", status, true);
      expect([status, ended.state?.asks, needsRow(ended, NONE), isWorkingRow(ended)]).toEqual([status, false, false, false]);
      const marked = steps([working], [ended]);
      expect([status, cls(ended, marked)]).toEqual([status, "unseen"]);
      // Seen, the mark goes and so does the row's place: nothing is left behind, a day later either.
      const looked = stepLedger(marked, [session("s1", status)], NONE, keys(ended), T0 + 2 * MIN);
      expect(looked).toEqual(EMPTY_LEDGER);
      expect([status, cls(session("s1", status), stepLedger(looked, [session("s1", status)], NONE, NONE, T0 + 30 * 60 * MIN))]).toEqual([status, "idle"]);
    }
    // An older Terminal publishes no `asks`: its unread session keeps the old reading and waits.
    const older = e(TERM, "s2", { kind: "session", state: { agent: true, unread: true } });
    expect([cls(older), needsRow(older, NONE)]).toEqual(["needs", true]);
    expect(cls(e(TERM, "s2", { kind: "session", state: { agent: true, unread: true, asks: false } }))).toBe("idle");
    // A row that waits is not latched as unread on top of that, and a hidden one never waits.
    expect(stepLedger(EMPTY_LEDGER, [asking], NONE, NONE, T0)).toBe(EMPTY_LEDGER);
    expect(needsRow({ ...asking, private: true }, NONE)).toBe(false);
    // The agent finishes in the tab Terminal shows: the row worked, now rests, and is marked unseen until the person looks.
    const done = steps([working], [session("s1", "done")]);
    expect(cls(session("s1", "done"), done)).toBe("unseen");
    expect(Object.keys(done.working)).toEqual([]);
    // It asks, the person answers, it works again: needs, then working, with nothing left behind.
    const answered = steps([working], [asking], [working]);
    expect(Object.keys(answered.unseen)).toEqual([]);
    expect(cls(working, answered)).toBe("working");
  });
  it("ranks needs over unseen over working", () => {
    const row = run("r1", { agent: true, loading: true });
    const k = keyOf(row);
    const both = ledger({ working: { [k]: T0 - MIN }, unseen: { [k]: T0 } });
    expect(attentionOf(row, both, new Set([k]))).toEqual({ cls: "needs", rank: 0, at: 0 });
    expect(attentionOf(row, both, NONE)).toEqual({ cls: "unseen", rank: 1, at: T0 });
    expect(attentionOf(row, ledger({ working: { [k]: T0 - MIN } }), NONE)).toEqual({ cls: "working", rank: 2, at: T0 - MIN });
    expect(attentionOf({ ...row, lastActiveAt: T0 - 5 * MIN }, EMPTY_LEDGER, NONE).at).toBe(T0 - 5 * MIN);
    expect(ATTENTION_RANK).toEqual({ needs: 0, unseen: 1, working: 2, idle: 3 });
  });
  it("keeps a redacted or private row idle whatever it says", () => {
    for (const hide of [{ redacted: true }, { private: true }]) {
      const row = run("r1", { agent: true, unread: true }, hide);
      const k = keyOf(row);
      expect(attentionOf(row, ledger({ unseen: { [k]: T0 }, working: { [k]: T0 } }), new Set([k]))).toBe(IDLE_ATTENTION);
      expect(needsRow(row, new Set([k]))).toBe(false);
    }
    expect(NO_ATTENTION(run("r1", { agent: true }))).toBe(IDLE_ATTENTION);
  });
});

describe("the ledger", () => {
  it("latches a row that worked and then stopped, at the time it stopped", () => {
    const going = chat("c1", { loading: true });
    const k = keyOf(going);
    const first = stepLedger(EMPTY_LEDGER, [going], NONE, NONE, T0);
    expect(first).toEqual({ working: { [k]: T0 }, unseen: {}, read: {} });
    const done = stepLedger(first, [chat("c1")], NONE, NONE, T0 + MIN);
    expect(done).toEqual({ working: {}, unseen: { [k]: T0 + MIN }, read: {} });
    expect(cls(chat("c1"), done)).toBe("unseen");
  });
  it("does not latch a row that went from working to waiting", () => {
    const l = steps([run("r1", { agent: true, loading: true })], [run("r1", { agent: true })]);
    expect(l).toEqual(EMPTY_LEDGER);
  });
  it("does not latch a row that finishes in front of the person", () => {
    const going = chat("c1", { loading: true });
    const first = stepLedger(EMPTY_LEDGER, [going], NONE, NONE, T0);
    expect(stepLedger(first, [chat("c1")], NONE, keys(going), T0 + MIN)).toEqual(EMPTY_LEDGER);
  });
  it("latches the app's unread once, keeps it when the app clears its mark, and drops it when seen", () => {
    const unread = e(BROWSER, "t1", { state: { unread: true } });
    const plain = e(BROWSER, "t1");
    const k = keyOf(unread);
    const first = stepLedger(EMPTY_LEDGER, [unread], NONE, NONE, T0);
    expect(first.unseen).toEqual({ [k]: T0 });
    expect(stepLedger(first, [unread], NONE, NONE, T0 + MIN)).toBe(first);
    expect(stepLedger(first, [plain], NONE, NONE, T0 + 2 * MIN)).toBe(first);
    const seen = stepLedger(first, [plain], NONE, keys(plain), T0 + 3 * MIN);
    expect(seen).toEqual(EMPTY_LEDGER);
    const again = stepLedger(seen, [unread], NONE, NONE, T0 + 4 * MIN);
    expect(again.unseen).toEqual({ [k]: T0 + 4 * MIN });
  });
  it("does not latch again for a mark the person already saw, until the app clears it and sets it anew", () => {
    const unread = e(BROWSER, "t1", { state: { unread: true, active: true } });
    const k = keyOf(unread);
    const seen = stepLedger(EMPTY_LEDGER, [unread], NONE, keys(unread), T0);
    expect(seen).toEqual({ working: {}, unseen: {}, read: { [k]: T0 } });
    // The person walks away; the app still says unread. The row stays idle.
    expect(stepLedger(seen, [unread], NONE, NONE, T0 + MIN)).toBe(seen);
    expect(cls(unread, seen)).toBe("idle");
    const cleared = stepLedger(seen, [e(BROWSER, "t1")], NONE, NONE, T0 + 2 * MIN);
    expect(cleared).toEqual(EMPTY_LEDGER);
    expect(stepLedger(cleared, [unread], NONE, NONE, T0 + 3 * MIN).unseen).toEqual({ [k]: T0 + 3 * MIN });
  });
  it("keeps the key of a row the list does not hold (another workspace, a detached window's scope)", () => {
    const here = chat("c1", { unread: true });
    const elsewhere = e(BROWSER, "far");
    const held = ledger({ unseen: { [keyOf(elsewhere)]: T0 - MIN }, working: { [keyOf(elsewhere)]: T0 - MIN } });
    const next = stepLedger(held, [here], NONE, keys(here, elsewhere), T0);
    expect(next.unseen[keyOf(elsewhere)]).toBe(T0 - MIN);
    expect(next.working[keyOf(elsewhere)]).toBe(T0 - MIN);
    expect(stepLedger(held, [], NONE, keys(elsewhere), T0)).toBe(held);
  });
  it("drops keys by age only: unseen after 14 days, working after 24 hours", () => {
    const held = ledger({ unseen: { old: T0 - UNSEEN_TTL_MS - 1, kept: T0 - UNSEEN_TTL_MS }, working: { old: T0 - WORKING_TTL_MS - 1, kept: T0 - WORKING_TTL_MS }, read: { old: T0 - UNSEEN_TTL_MS - 1 } });
    expect(stepLedger(held, [], NONE, NONE, T0)).toEqual({ unseen: { kept: T0 - UNSEEN_TTL_MS }, working: { kept: T0 - WORKING_TTL_MS }, read: {} });
  });
  it("does not age the time of a row that still works, nor a seen mark its app still shows", () => {
    const long = chat("c1", { agent: true }), shown = chat("c2", { unread: true });
    const held = ledger({ working: { [keyOf(long)]: T0 - WORKING_TTL_MS - 1 }, read: { [keyOf(shown)]: T0 - UNSEEN_TTL_MS - 1 } });
    // Dropping either would write it back on the next step: the working time anew, the seen mark as a fresh latch.
    expect(stepLedger(held, [long, shown], NONE, NONE, T0)).toBe(held);
    // Once the row stops working it has finished; once the app drops its mark the seen mark goes.
    const after = stepLedger(held, [chat("c1"), chat("c2")], NONE, NONE, T0);
    expect(after).toEqual({ working: {}, unseen: { [keyOf(long)]: T0 }, read: {} });
  });
  it("returns the same object when nothing changed", () => {
    const list = [chat("c1", { loading: true }), e(BROWSER, "t1")];
    const first = stepLedger(EMPTY_LEDGER, list, NONE, NONE, T0);
    expect(stepLedger(first, list, NONE, NONE, T0 + MIN)).toBe(first);
    expect(stepLedger(EMPTY_LEDGER, [e(BROWSER, "t1")], NONE, keys(e(BROWSER, "t1")), T0)).toBe(EMPTY_LEDGER);
  });
  it("ignores stored values that are not finite times", () => {
    const row = chat("c1");
    const k = keyOf(row);
    const bad = ledger({ unseen: { [k]: Number.NaN, gone: Number.POSITIVE_INFINITY }, working: { [k]: Number.POSITIVE_INFINITY } });
    expect(cls(row, bad)).toBe("idle");
    expect(withUnseen([row], bad)[0]).toBe(row);
    // A bad "working" time is not a finished edge, and the bad values leave on the next step.
    expect(stepLedger(bad, [row], NONE, NONE, T0)).toEqual(EMPTY_LEDGER);
    const going = chat("c1", { loading: true });
    expect(attentionOf(going, bad, NONE)).toEqual({ cls: "working", rank: 2, at: 0 });
  });
  it("never writes a private or redacted row to any map", () => {
    for (const hide of [{ private: true }, { redacted: true }]) {
      const l = steps([chat("c1", { loading: true, unread: true }, hide)], [chat("c1", { unread: true }, hide)]);
      expect(l).toBe(EMPTY_LEDGER);
    }
    // A key latched before the row was hidden (a lock swaps rows for placeholders) is kept, and not cleared by being "seen".
    const hidden = chat("c1", {}, { redacted: true });
    const held = ledger({ unseen: { [keyOf(hidden)]: T0 } });
    expect(stepLedger(held, [hidden], NONE, keys(hidden), T0 + MIN)).toBe(held);
  });
});

describe("the Agent's rows", () => {
  const map = (list: SbEntry[], l: AttentionLedger, asked: ReadonlySet<string> = NONE) => lookupOf(list, l, asked);
  it("counts a chat with `agent` and no `loading` as working", () => {
    expect(cls(chat("c1", { agent: true }))).toBe("working");
    expect(isWorkingRow(chat("c1", { agent: true }))).toBe(true);
  });
  it("latches the chat when its run ends and the run row goes; the vanished run latches nothing", () => {
    const working = run("r1", { agent: true, loading: true }, { parentId: "c1" });
    const going = [chat("c1", { agent: true }), working];
    const ended = chat("c1", { agent: false });
    const done = [ended];
    const l = steps(going, done);
    const c = keyOf(ended);
    expect(l.unseen).toEqual({ [c]: T0 + MIN });
    // The run's "working" time stays until it ages out: nothing reads a key with no row.
    expect(l.working).toEqual({ [keyOf(working)]: T0 });
    expect(map(done, l).get(c)?.cls).toBe("unseen");
  });
  it("puts the chat above a waiting run in needs, with the run's time, and does not latch it for its own unread", () => {
    const waitingRun = run("r1", { agent: true }, { parentId: "c1", lastActiveAt: T0 - MIN });
    const above = chat("c1", { agent: true, unread: true }, { lastActiveAt: T0 - 9 * MIN });
    const other = chat("c2", { agent: true });
    const list = [above, waitingRun, other];
    const l = stepLedger(EMPTY_LEDGER, list, NONE, NONE, T0);
    expect(l.unseen).toEqual({});
    expect(l.working).toEqual({ [keyOf(other)]: T0 });
    const m = map(list, l);
    expect(m.get(keyOf(above))).toEqual({ cls: "needs", rank: 0, at: T0 - MIN });
    expect(m.get(keyOf(waitingRun))).toEqual({ cls: "needs", rank: 0, at: T0 - MIN });
    expect(m.get(keyOf(other))?.cls).toBe("working");
  });
  it("passes needs to the parent of a run an approval names, in the same app only", () => {
    const asking = run("r1", { agent: true, loading: true }, { parentId: "c1" });
    const sameIdElsewhere = e("dev.other", "c1", { kind: "chat" });
    const parent = chat("c1", { agent: true });
    const list = [parent, asking, sameIdElsewhere];
    const m = map(list, EMPTY_LEDGER, requestRowKeys([request("r1")], list, T0));
    expect(m.get(keyOf(parent))?.cls).toBe("needs");
    expect(m.get(keyOf(sameIdElsewhere))).toBe(IDLE_ATTENTION);
  });
  it("gives every listed row a class, and a private parent none from its child", () => {
    const list = [chat("c1", {}, { private: true }), run("r1", { agent: true }, { parentId: "c1" }), e(BROWSER, "t1")];
    const m = map(list, EMPTY_LEDGER);
    expect([...m.values()].map((a) => a.cls)).toEqual(["idle", "needs", "idle"]);
  });
});

describe("canSee", () => {
  const at = { attended: true, lastInputAt: T0, locked: false, now: T0 + 1000 };
  it("is true with the window attended, Mini unlocked and input within the presence window", () => {
    expect(canSee(at)).toBe(true);
    expect(canSee({ ...at, now: T0 })).toBe(true);
    expect(canSee({ ...at, now: T0 + PRESENT_MS })).toBe(true);
  });
  it("is false when not attended, locked, with no input yet, with old input or with input in the future", () => {
    expect(canSee({ ...at, attended: false })).toBe(false);
    expect(canSee({ ...at, locked: true })).toBe(false);
    expect(canSee({ ...at, lastInputAt: null })).toBe(false);
    expect(canSee({ ...at, now: T0 + PRESENT_MS + 1 })).toBe(false);
    expect(canSee({ ...at, lastInputAt: T0 + 2000 })).toBe(false);
  });
});

describe("lifting", () => {
  const a = (c: Attention["cls"], at = 0): Attention => ({ cls: c, rank: ATTENTION_RANK[c], at });
  const lookup = (m: Record<string, Attention>): AttentionLookup => (row) => m[row.id] ?? IDLE_ATTENTION;
  const row = (id: string) => e(BROWSER, id);
  const ids = (list: readonly SbEntry[]) => list.map((r) => r.id);
  const self = (r: SbEntry) => r;

  it("orders rows needs, unseen, working, idle; newest first inside a class; idle rows as they were", () => {
    const list = ["i1", "w1", "u1", "i2", "n1", "u2", "n2", "w2", "i3"].map(row);
    const att = lookup({ w1: a("working", 5), w2: a("working", 9), u1: a("unseen", 3), u2: a("unseen", 3), n1: a("needs", 1), n2: a("needs", 2) });
    expect(ids(liftRows(list, self, att))).toEqual(["n2", "n1", "u1", "u2", "w2", "w1", "i1", "i2", "i3"]);
  });
  it("returns the input array when every row is idle", () => {
    const list = ["a", "b"].map(row);
    expect(liftRows(list, self, NO_ATTENTION)).toBe(list);
    expect(liftGroups([list], (g) => g, NO_ATTENTION)).toEqual([list]);
  });
  it("brings a non-idle row out of Earlier and out of the sunk rows", () => {
    const wrap = (id: string) => ({ entry: row(id) });
    const m = { rows: [wrap("a"), wrap("b")], earlier: { label: "Earlier today", rows: [wrap("old"), wrap("oldNeeds")] }, sunk: [wrap("sunk"), wrap("sunkUnseen")] };
    const out = liftLens(m, lookup({ oldNeeds: a("needs", 1), sunkUnseen: a("unseen", 1), b: a("working", 1) }));
    expect(out.rows.map((r) => r.entry.id)).toEqual(["oldNeeds", "sunkUnseen", "b", "a"]);
    expect(out.earlier).toEqual({ label: "Earlier today", rows: [m.earlier.rows[0]] });
    expect(out.sunk).toEqual([m.sunk[0]]);
  });
  it("makes Earlier null when its last row is lifted, and leaves an all-idle lens as it was", () => {
    const wrap = (id: string) => ({ entry: row(id) });
    const m = { rows: [wrap("a")], earlier: { label: "Earlier", rows: [wrap("old")] } };
    const out = liftLens(m, lookup({ old: a("unseen", 1) }));
    expect(out.earlier).toBeNull();
    expect(out.rows.map((r) => r.entry.id)).toEqual(["old", "a"]);
    expect(out.sunk).toEqual([]);
    const idle = liftLens(m, NO_ATTENTION);
    expect(idle.rows).toBe(m.rows);
    expect(idle.earlier).toBe(m.earlier);
  });
  it("orders piles by their most demanding row, equal ranks by the newest, all-idle piles as they were", () => {
    const pile = (id: string, ...rows: string[]) => ({ id, entries: rows.map(row) });
    const piles = [pile("idle1", "i1"), pile("works", "i2", "w1"), pile("needsOld", "n1", "i3"), pile("idle2", "i4"), pile("needsNew", "w2", "n2"), pile("unseen", "u1")];
    const att = lookup({ w1: a("working", 9), w2: a("working", 9), n1: a("needs", 1), n2: a("needs", 2), u1: a("unseen", 50) });
    expect(liftGroups(piles, (p) => p.entries, att).map((p) => p.id)).toEqual(["needsNew", "needsOld", "unseen", "works", "idle1", "idle2"]);
    expect(liftGroups(piles, (p) => p.entries, NO_ATTENTION)).toBe(piles);
  });
});

describe("holdAttention", () => {
  const working: Attention = { cls: "working", rank: 2, at: 5 };
  it("keeps a drawn row's class, gives a new row its fresh one and forgets a row that left", () => {
    const prev = new Map<string, Attention>([["held", IDLE_ATTENTION], ["gone", working]]);
    const fresh = new Map<string, Attention>([["held", working], ["new", working]]);
    const out = holdAttention(prev, fresh);
    expect([...out]).toEqual([["held", IDLE_ATTENTION], ["new", working]]);
  });
});

describe("withUnseen", () => {
  it("sets unread on latched rows only, and keeps the rest of the row", () => {
    const latched = chat("c1", { agent: false, badge: 2 });
    const plain = e(BROWSER, "t1");
    const bare = e(BROWSER, "t2");
    const out = withUnseen([latched, plain, bare], ledger({ unseen: { [keyOf(latched)]: T0, [keyOf(bare)]: T0 } }));
    expect(out[0]).toEqual({ ...latched, state: { agent: false, badge: 2, unread: true } });
    expect(out[1]).toBe(plain);
    expect(out[2]?.state).toEqual({ unread: true });
    expect(latched.state?.unread).toBeUndefined();
  });
  it("returns the same array when no row changes", () => {
    const already = e(BROWSER, "t1", { state: { unread: true } });
    const list = [already, e(BROWSER, "t2")];
    expect(withUnseen(list, EMPTY_LEDGER)).toBe(list);
    expect(withUnseen(list, ledger({ unseen: { [keyOf(already)]: T0 } }))).toBe(list);
  });
  it("never touches a redacted or private row", () => {
    const redacted = e(BROWSER, "t1", { redacted: true }), hidden = e(BROWSER, "t2", { private: true });
    const list = [redacted, hidden];
    expect(withUnseen(list, ledger({ unseen: { [keyOf(redacted)]: T0, [keyOf(hidden)]: T0 } }))).toBe(list);
  });
});

describe("storage form", () => {
  it("round-trips a ledger", () => {
    const l = ledger({ working: { a: 1 }, unseen: { b: 2, c: 3 }, read: { d: 4 } });
    const stored = JSON.parse(JSON.stringify(serializeLedger(l))) as unknown;
    expect(stored).toEqual({ v: 1, working: { a: 1 }, unseen: { b: 2, c: 3 }, read: { d: 4 } });
    expect(parseLedger(stored)).toEqual(l);
  });
  it("reads junk as the empty ledger and drops values that are not finite numbers", () => {
    for (const junk of [null, undefined, 4, "x", [], {}, { working: [], unseen: "no" }, { unseen: { a: "1", b: null } }]) expect(parseLedger(junk)).toBe(EMPTY_LEDGER);
    expect(parseLedger({ unseen: { ok: 5, bad: "5", inf: Number.POSITIVE_INFINITY, nan: Number.NaN }, working: 3 })).toEqual({ working: {}, unseen: { ok: 5 }, read: {} });
    // A ledger stored before `read` existed still reads.
    expect(parseLedger({ v: 1, working: { a: 1 }, unseen: {} })).toEqual({ working: { a: 1 }, unseen: {}, read: {} });
  });
  it("keeps the newest keys of each map at the cap", () => {
    const many = Object.fromEntries(Array.from({ length: LEDGER_MAX + 5 }, (_, i) => [`k${i}`, T0 + i]));
    const out = serializeLedger(ledger({ unseen: many, working: { a: 1, b: 2, c: 3 } }));
    expect(Object.keys(out.unseen)).toHaveLength(LEDGER_MAX);
    expect(out.unseen.k0).toBeUndefined();
    expect(out.unseen.k4).toBeUndefined();
    expect(out.unseen.k5).toBe(T0 + 5);
    expect(out.unseen[`k${LEDGER_MAX + 4}`]).toBe(T0 + LEDGER_MAX + 4);
    expect(serializeLedger(ledger({ working: { a: 1, b: 2, c: 3 } }), 2).working).toEqual({ c: 3, b: 2 });
  });
});
