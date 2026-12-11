import { describe, expect, it } from "vitest";
import type { RuleHit, RunStamp } from "../src/core/run-health";
import { ageBook, applyStamp, changeIssue, emptyBook, fingerprint } from "../src/core/run-health-issues";
import type { Issue, IssueBook } from "../src/core/run-health-issues";
import { bookOf } from "../src/core/run-health-records";
import { ringRowOf } from "../src/core/run-health-rules";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;

const bad = (id: RuleHit["id"], key?: string): RuleHit => (key === undefined ? { id, level: "bad" } : { id, level: "bad", key });
const clean: RuleHit = { id: "finished_clean", level: null };
function at<T>(items: T[], i: number): T {
  const item = items[i];
  if (item === undefined) throw new Error(`no item at ${i}`);
  return item;
}
const fetchErr = bad("repeated_tool_error", "web.fetch");

function stampOf(n: number, signals: RuleHit[], over: Partial<RunStamp> = {}): RunStamp {
  return {
    v: 1, runId: `r${n}`, conversationId: "b1", subject: "bot:b1", status: "done", startedAt: T0 + n * 1000,
    steps: 1, toolSteps: 0, toolErrors: 0, errorsByTool: {}, attempts: 0, hasFinalText: true, hasChangeSet: false,
    handoffFailed: false, fallbackUsed: false, escalated: false, guardTripped: false, origin: "worker", signals, ...over,
  };
}

/** Applies stamps one by one; the scope is every stamp so far, oldest first, the stamped run last. */
function applyAll(stamps: RunStamp[], book: IssueBook = emptyBook(), now = T0 + DAY): IssueBook {
  let b = book;
  stamps.forEach((s, i) => { b = applyStamp(b, s, stamps.slice(0, i + 1).map(ringRowOf), now); });
  return b;
}

function issue(over: Partial<Issue> = {}): Issue {
  return {
    fp: "bot:b1|repeated_tool_error|web.fetch", subject: "bot:b1", signal: "repeated_tool_error", key: "web.fetch",
    state: "open", openedAt: T0, lastSeenAt: T0, count: 2, runIds: ["r1", "r2"], cleanSince: 0, ...over,
  };
}

describe("fingerprint", () => {
  it("joins subject, signal and key", () => {
    expect(fingerprint("bot:b1", "run_failed", "rate_limit")).toBe("bot:b1|run_failed|rate_limit");
    expect(fingerprint("chats", "retry_storm")).toBe("chats|retry_storm|");
  });
});

describe("applyStamp: opening", () => {
  it("opens at the second bad hit in the last five runs", () => {
    const s = [stampOf(1, [fetchErr]), stampOf(2, [fetchErr])];
    const first = applyAll(s.slice(0, 1));
    expect(first.issues).toHaveLength(0);
    const second = applyAll(s);
    expect(second.issues).toHaveLength(1);
    expect(second.issues[0]).toMatchObject({ fp: "bot:b1|repeated_tool_error|web.fetch", state: "open", count: 2, runIds: ["r1", "r2"] });
  });

  it("does not open when the two hits are more than five runs apart", () => {
    const s = [stampOf(1, [fetchErr]), ...[2, 3, 4, 5, 6].map((n) => stampOf(n, [clean])), stampOf(7, [fetchErr])];
    expect(applyAll(s).issues).toHaveLength(0);
  });

  it("opens at once for broken_tool_across_runs", () => {
    const b = applyAll([stampOf(1, [bad("broken_tool_across_runs", "web.fetch")])]);
    expect(b.issues).toHaveLength(1);
    expect(b.issues[0]).toMatchObject({ state: "open", count: 1 });
  });

  it("opens at once for circuit_opened", () => {
    const b = applyAll([stampOf(1, [bad("circuit_opened")])]);
    expect(b.issues).toHaveLength(1);
    expect(b.issues[0]?.fp).toBe("bot:b1|circuit_opened|");
  });

  it("info signals never open an Issue", () => {
    const info: RuleHit = { id: "cost_spike", level: "info" };
    expect(applyAll([1, 2, 3].map((n) => stampOf(n, [info]))).issues).toEqual([]);
  });

  it("the fallback, escalation and guard signals never open an Issue and never resolve one", () => {
    const infos: RuleHit[] = [{ id: "used_fallback_model", level: "info" }, { id: "escalated", level: "info" }, { id: "guard_tripped", level: "info" }];
    const facts = { fallbackUsed: true, escalated: true, guardTripped: true };
    expect(applyAll([1, 2, 3].map((n) => stampOf(n, infos, facts))).issues).toEqual([]);
    const open = applyAll([stampOf(1, [fetchErr]), stampOf(2, [fetchErr])]);
    const after = applyAll([stampOf(1, [fetchErr]), stampOf(2, [fetchErr]), ...[3, 4, 5, 6, 7].map((n) => stampOf(n, infos, facts))]);
    expect(after.issues).toEqual(open.issues);
  });

  it("re-applying the same stamp does not double count", () => {
    const s = [stampOf(1, [fetchErr]), stampOf(2, [fetchErr])];
    const once = applyAll(s);
    const twice = applyStamp(once, at(s, 1), s.map(ringRowOf), T0 + DAY);
    expect(twice.issues[0]?.count).toBe(2);
    expect(twice.issues[0]?.runIds).toEqual(["r1", "r2"]);
  });

  it("keeps only the last five run ids", () => {
    const s = [1, 2, 3, 4, 5, 6, 7].map((n) => stampOf(n, [fetchErr]));
    const b = applyAll(s);
    expect(b.issues[0]?.runIds).toEqual(["r3", "r4", "r5", "r6", "r7"]);
    expect(b.issues[0]?.count).toBe(7);
  });
});

describe("applyStamp: resolving and coming back", () => {
  const opened = [stampOf(1, [fetchErr]), stampOf(2, [fetchErr])];

  it("auto-resolves after five clean runs, not after four", () => {
    const cleans = [3, 4, 5, 6, 7].map((n) => stampOf(n, [clean]));
    const four = applyAll([...opened, ...cleans.slice(0, 4)]);
    expect(four.issues[0]).toMatchObject({ state: "open", cleanSince: 4 });
    const five = applyAll([...opened, ...cleans]);
    expect(five.issues[0]).toMatchObject({ state: "resolved", resolvedReason: "clean" });
  });

  it("a recurrence reopens it marked cameBack", () => {
    const cleans = [3, 4, 5, 6, 7].map((n) => stampOf(n, [clean]));
    const resolved = applyAll([...opened, ...cleans]);
    expect(resolved.issues[0]?.state).toBe("resolved");
    const all = [...opened, ...cleans, stampOf(8, [fetchErr]), stampOf(9, [fetchErr])];
    const first = applyStamp(resolved, at(all, 7), all.slice(0, 8).map(ringRowOf), T0 + DAY);
    expect(first.issues[0]?.state).toBe("resolved");
    const second = applyStamp(first, at(all, 8), all.map(ringRowOf), T0 + DAY);
    expect(second.issues[0]).toMatchObject({ state: "open", cameBack: true });
    expect(second.issues[0]?.resolvedReason).toBeUndefined();
  });

  it("an immediate-open kind reopens on one hit", () => {
    const broken = bad("broken_tool_across_runs", "web.fetch");
    const s = [stampOf(1, [broken]), ...[2, 3, 4, 5, 6].map((n) => stampOf(n, [clean]))];
    const resolved = applyAll(s);
    expect(resolved.issues[0]?.state).toBe("resolved");
    const all = [...s, stampOf(7, [broken])];
    const back = applyStamp(resolved, at(all, 6), all.map(ringRowOf), T0 + DAY);
    expect(back.issues[0]).toMatchObject({ state: "open", cameBack: true });
  });

  it("a run with no signals changes nothing and is neither clean nor a hit", () => {
    const quiet = [3, 4, 5, 6, 7].map((n) => stampOf(n, [], { status: "waiting" }));
    const book = applyAll([...opened, ...quiet]);
    expect(book).toEqual(applyAll(opened));
    expect(book.issues[0]).toMatchObject({ state: "open", cleanSince: 0 });
  });

  it("an Issue resolved by clean runs carries resolvedAt, and a reopened one does not", () => {
    const cleans = [3, 4, 5, 6, 7].map((n) => stampOf(n, [clean]));
    const resolved = applyAll([...opened, ...cleans], emptyBook(), T0 + 5 * DAY);
    expect(resolved.issues[0]?.resolvedAt).toBe(T0 + 5 * DAY);
    const all = [...opened, ...cleans, stampOf(8, [fetchErr]), stampOf(9, [fetchErr])];
    const back = applyStamp(resolved, at(all, 8), all.map(ringRowOf), T0 + 6 * DAY);
    expect(back.issues[0]).toMatchObject({ state: "open", cameBack: true });
    expect("resolvedAt" in (back.issues[0] ?? {})).toBe(false);
  });

  it("a run with neither a clean nor a hit between clean runs does not reset the count", () => {
    const stamps = [...opened, stampOf(3, [clean]), stampOf(4, [], { status: "stopped" }), ...[5, 6, 7, 8].map((n) => stampOf(n, [clean]))];
    expect(applyAll(stamps.slice(0, 7)).issues[0]).toMatchObject({ state: "open", cleanSince: 4 });
    expect(applyAll(stamps).issues[0]).toMatchObject({ state: "resolved", resolvedReason: "clean" });
  });

  it("a different bad hit between clean runs neither counts nor resets", () => {
    const other = bad("retry_storm");
    const stamps = [...opened, stampOf(3, [clean]), stampOf(4, [other]), ...[5, 6, 7, 8].map((n) => stampOf(n, [clean]))];
    expect(applyAll(stamps.slice(0, 7)).issues[0]).toMatchObject({ state: "open", cleanSince: 4 });
    expect(applyAll(stamps).issues[0]).toMatchObject({ state: "resolved" });
  });

  it("a row carrying the Issue's own hit puts the count back to zero", () => {
    const stamps = [...opened, ...[3, 4, 5].map((n) => stampOf(n, [clean])), stampOf(6, [fetchErr])];
    expect(applyAll(stamps.slice(0, 5)).issues[0]).toMatchObject({ cleanSince: 3 });
    const book = applyAll(stamps);
    expect(book.issues[0]).toMatchObject({ state: "open", cleanSince: 0 });
    const more = [...stamps, stampOf(7, [clean]), stampOf(8, [clean])];
    expect(applyAll(more).issues[0]).toMatchObject({ cleanSince: 2 });
  });

  it("bringing an Issue back is not undone by the next clean run; five clean runs after it resolve it again", () => {
    const cleans = [3, 4, 5, 6, 7].map((n) => stampOf(n, [clean]));
    const resolved = applyAll([...opened, ...cleans]);
    const reopenAt = T0 + 7_500;
    const back = changeIssue(resolved, "bot:b1|repeated_tool_error|web.fetch", { kind: "reopen" }, reopenAt);
    expect(back.issues[0]).toMatchObject({ state: "open", cleanSince: 0 });
    const after = [8, 9, 10, 11, 12].map((n) => stampOf(n, [clean]));
    const scope = (k: number) => [...opened, ...cleans, ...after.slice(0, k)].map(ringRowOf);
    let b = back;
    after.forEach((s, i) => { b = applyStamp(b, s, scope(i + 1), T0 + DAY); });
    expect(b.issues[0]).toMatchObject({ state: "resolved", resolvedReason: "clean" });
    const one = applyStamp(back, at(after, 0), scope(1), T0 + DAY);
    expect(one.issues[0]).toMatchObject({ state: "open", cleanSince: 1 });
    const four = after.slice(0, 4).reduce((acc, s, i) => applyStamp(acc, s, scope(i + 1), T0 + DAY), back);
    expect(four.issues[0]).toMatchObject({ state: "open", cleanSince: 4 });
  });

  it("clean runs of another subject do not count", () => {
    const other = [3, 4, 5, 6, 7].map((n) => stampOf(n, [clean], { subject: "chats" }));
    const book = applyAll(opened);
    const out = other.reduce((b, s) => applyStamp(b, s, [ringRowOf(s)], T0 + DAY), book);
    expect(out.issues[0]).toMatchObject({ state: "open", cleanSince: 0 });
  });
});

describe("applyStamp: lastSeenAt never moves backwards", () => {
  it("keeps the later lastSeenAt when an older run's hit is recorded", () => {
    const older = stampOf(1, [fetchErr]);
    const out = applyStamp({ v: 1, issues: [issue({ lastSeenAt: T0 + 9000, runIds: ["r7", "r8"] })] }, older, [ringRowOf(older)], T0 + DAY);
    expect(out.issues[0]).toMatchObject({ count: 3, lastSeenAt: T0 + 9000 });
  });

  it("moves lastSeenAt forward for a newer run's hit", () => {
    const newer = stampOf(9, [fetchErr]);
    const out = applyStamp({ v: 1, issues: [issue({ lastSeenAt: T0 + 2000 })] }, newer, [ringRowOf(newer)], T0 + DAY);
    expect(out.issues[0]).toMatchObject({ lastSeenAt: newer.startedAt });
  });
});

describe("applyStamp: scope without the current row", () => {
  it("gives the same book with or without the current run's row, and leaves scope alone", () => {
    const first = stampOf(1, [fetchErr]);
    const second = stampOf(2, [fetchErr]);
    const without = [ringRowOf(first)];
    const snapshot = structuredClone(without);
    const a = applyStamp(applyAll([first]), second, without, T0 + DAY);
    const b = applyStamp(applyAll([first]), second, [ringRowOf(first), ringRowOf(second)], T0 + DAY);
    expect(a.issues).toHaveLength(1);
    expect(a).toEqual(b);
    expect(without).toEqual(snapshot);
    expect(without).toHaveLength(1);
  });
});

describe("applyStamp: muted, ignored and snoozed", () => {
  const hit = stampOf(5, [fetchErr]);
  const scope = [stampOf(4, [fetchErr]), hit].map(ringRowOf);

  it.each(["muted", "ignored"] as const)("%s stays but count and lastSeenAt update", (state) => {
    const out = applyStamp({ v: 1, issues: [issue({ state })] }, hit, scope, T0 + DAY);
    expect(out.issues[0]).toMatchObject({ state, count: 3, lastSeenAt: hit.startedAt });
  });

  it("snoozed stays snoozed while the snooze runs", () => {
    const out = applyStamp({ v: 1, issues: [issue({ state: "snoozed", snoozedUntil: T0 + 2 * DAY })] }, hit, scope, T0 + DAY);
    expect(out.issues[0]).toMatchObject({ state: "snoozed", count: 3 });
  });

  it("snoozed returns to open only after the snooze ends and a new hit arrives", () => {
    const book: IssueBook = { v: 1, issues: [issue({ state: "snoozed", snoozedUntil: T0 + DAY })] };
    const out = applyStamp(book, hit, scope, T0 + 2 * DAY);
    expect(out.issues[0]).toMatchObject({ state: "open" });
    expect(out.issues[0]?.snoozedUntil).toBeUndefined();
    expect(ageBook(book, T0 + 2 * DAY).issues[0]?.state).toBe("snoozed");
  });
});

describe("ageBook", () => {
  it("resolves an open Issue unseen for 31 days as aged_out and leaves 29 days alone", () => {
    const now = T0 + 100 * DAY;
    const out = ageBook({ v: 1, issues: [issue({ lastSeenAt: now - 31 * DAY }), issue({ fp: "x", lastSeenAt: now - 29 * DAY })] }, now);
    expect(out.issues[0]).toMatchObject({ state: "resolved", resolvedReason: "aged_out" });
    expect(out.issues[1]?.state).toBe("open");
  });

  it("keeps an aged-out Issue through later sweeps until it is 30 days old again", () => {
    const aged = ageBook({ v: 1, issues: [issue({ lastSeenAt: T0 - 40 * DAY })] }, T0);
    expect(aged.issues[0]).toMatchObject({ state: "resolved", resolvedReason: "aged_out", resolvedAt: T0 });
    expect(ageBook(aged, T0).issues[0]).toMatchObject({ state: "resolved", resolvedReason: "aged_out" });
    expect(ageBook(aged, T0 + 29 * DAY).issues[0]).toMatchObject({ state: "resolved", resolvedReason: "aged_out" });
    expect(ageBook(aged, T0 + 31 * DAY).issues).toHaveLength(0);
  });

  it("drops resolved, muted, snoozed and ignored Issues 31 days old", () => {
    const now = T0 + 100 * DAY;
    const states = ["resolved", "muted", "snoozed", "ignored"] as const;
    const old = states.map((state) => issue({ fp: state, state, lastSeenAt: now - 31 * DAY }));
    const fresh = issue({ fp: "fresh", state: "muted", lastSeenAt: now - 29 * DAY });
    expect(ageBook({ v: 1, issues: [...old, fresh] }, now).issues.map((i) => i.fp)).toEqual(["fresh"]);
  });

  it("does not change its input", () => {
    const book: IssueBook = { v: 1, issues: [issue({ lastSeenAt: T0 })] };
    ageBook(book, T0 + 40 * DAY);
    expect(book.issues[0]?.state).toBe("open");
  });
});

describe("cap", () => {
  it("caps the book at 200 Issues, dropping non-open by oldest lastSeenAt first and open last", () => {
    const existing: Issue[] = Array.from({ length: 200 }, (_, i) => issue({
      fp: `bot:b1|broken_tool_across_runs|t${i}`, signal: "broken_tool_across_runs", key: `t${i}`,
      state: i < 5 ? "open" : "resolved", lastSeenAt: T0 + i,
    }));
    const s = stampOf(1, [bad("broken_tool_across_runs", "new")], { startedAt: T0 + 10_000 });
    const out = applyStamp({ v: 1, issues: existing }, s, [ringRowOf(s)], T0 + DAY);
    expect(out.issues).toHaveLength(200);
    expect(out.issues.some((i) => i.key === "new")).toBe(true);
    expect(out.issues.some((i) => i.key === "t5")).toBe(false); // oldest non-open
    expect(out.issues.filter((i) => i.state === "open")).toHaveLength(6);
  });

  it("drops open Issues only when nothing else is left", () => {
    const existing: Issue[] = Array.from({ length: 200 }, (_, i) => issue({ fp: `f${i}`, key: `t${i}`, lastSeenAt: T0 + 100 + i }));
    const s = stampOf(1, [bad("circuit_opened")], { startedAt: T0 + 10_000 });
    const out = applyStamp({ v: 1, issues: existing }, s, [ringRowOf(s)], T0 + DAY);
    expect(out.issues).toHaveLength(200);
    expect(out.issues.some((i) => i.fp === "f0")).toBe(false);
  });
});

const bookOfOne = (over: Partial<Issue> = {}): IssueBook => ({ v: 1, issues: [issue(over)] });
const FP = "bot:b1|repeated_tool_error|web.fetch";

describe("changeIssue", () => {
  it("resolve closes an open or snoozed Issue as the person's doing", () => {
    const book = bookOfOne();
    const out = changeIssue(book, FP, { kind: "resolve" }, T0 + DAY);
    expect(at(out.issues, 0)).toMatchObject({ state: "resolved", resolvedReason: "person", resolvedAt: T0 + DAY });
    expect(at(out.issues, 0).snoozedUntil).toBeUndefined();
    expect(at(book.issues, 0).state).toBe("open"); // the input book is not changed
    const snoozed = bookOfOne({ state: "snoozed", snoozedUntil: T0 + 9 * DAY });
    expect(at(changeIssue(snoozed, FP, { kind: "resolve" }, T0).issues, 0).snoozedUntil).toBeUndefined();
  });
  it("snooze waits THRESHOLDS.snoozeDays, from open or from a snooze that has run out, and from nothing else", () => {
    const out = changeIssue(bookOfOne(), FP, { kind: "snooze" }, T0 + DAY);
    expect(at(out.issues, 0)).toMatchObject({ state: "snoozed", snoozedUntil: T0 + DAY + 7 * DAY });
    const muted = bookOfOne({ state: "muted" });
    expect(changeIssue(muted, FP, { kind: "snooze" }, T0)).toBe(muted);
    // a snooze that has run out is shown as Open, so Snooze must work on it again
    const elapsed = bookOfOne({ state: "snoozed", snoozedUntil: T0 + DAY });
    expect(at(changeIssue(elapsed, FP, { kind: "snooze" }, T0 + 2 * DAY).issues, 0)).toMatchObject({ state: "snoozed", snoozedUntil: T0 + 2 * DAY + 7 * DAY });
    const running = bookOfOne({ state: "snoozed", snoozedUntil: T0 + 9 * DAY });
    expect(changeIssue(running, FP, { kind: "snooze" }, T0 + DAY)).toBe(running); // still snoozed: nothing to do
  });
  it("mute and ignore keep the record and drop snooze and resolve stamps", () => {
    const resolved = bookOfOne({ state: "resolved", resolvedAt: T0, resolvedReason: "clean" });
    const muted = changeIssue(resolved, FP, { kind: "mute" }, T0 + DAY);
    expect(at(muted.issues, 0)).toMatchObject({ state: "muted", count: 2 });
    expect(at(muted.issues, 0).resolvedAt).toBeUndefined();
    expect(changeIssue(muted, FP, { kind: "mute" }, T0)).toBe(muted); // already muted: the same book
    const ignored = changeIssue(muted, FP, { kind: "ignore" }, T0);
    expect(at(ignored.issues, 0).state).toBe("ignored");
  });
  it("reopen brings back any closed Issue, clean and not snoozed", () => {
    const snoozed = bookOfOne({ state: "snoozed", snoozedUntil: T0 + 9 * DAY, cleanSince: 3 });
    const out = changeIssue(snoozed, FP, { kind: "reopen" }, T0);
    expect(at(out.issues, 0)).toMatchObject({ state: "open", cleanSince: 0 });
    expect(at(out.issues, 0).snoozedUntil).toBeUndefined();
    const open = bookOfOne();
    expect(changeIssue(open, FP, { kind: "reopen" }, T0)).toBe(open);
  });
  it("a brought-back Issue is not aged out the next day", () => {
    // last hit 28 days ago, resolved 5 days ago, brought back now: ageBook must leave it open
    const old = bookOfOne({ state: "resolved", resolvedAt: T0 + 23 * DAY, resolvedReason: "person", lastSeenAt: T0 });
    const back = changeIssue(old, FP, { kind: "reopen" }, T0 + 28 * DAY);
    expect(at(back.issues, 0)).toMatchObject({ state: "open", reopenedAt: T0 + 28 * DAY });
    expect(at(ageBook(back, T0 + 31 * DAY).issues, 0).state).toBe("open");
    expect(at(ageBook(back, T0 + 59 * DAY).issues, 0)).toMatchObject({ state: "resolved", resolvedReason: "aged_out" }); // and it still ages out after a quiet month
  });
  it("an unknown fingerprint changes nothing", () => {
    const book = bookOfOne();
    expect(changeIssue(book, "bot:b1|run_failed|", { kind: "resolve" }, T0)).toBe(book);
  });
  it("an Issue the person resolved comes back marked when it recurs", () => {
    const resolved = bookOfOne({ state: "resolved", resolvedAt: T0, resolvedReason: "person" });
    const out = applyAll([stampOf(3, [fetchErr]), stampOf(4, [fetchErr])], resolved);
    expect(at(out.issues, 0)).toMatchObject({ state: "open", cameBack: true });
    expect(at(out.issues, 0).resolvedAt).toBeUndefined();
    expect(at(out.issues, 0).resolvedReason).toBeUndefined();
  });
});

describe("snooze clean-up", () => {
  it("an auto-resolve drops a snoozedUntil left on the Issue", () => {
    const book = bookOfOne({ snoozedUntil: T0 + 10 * DAY });
    const out = applyAll([3, 4, 5, 6, 7].map((n) => stampOf(n, [clean])), book);
    expect(at(out.issues, 0)).toMatchObject({ state: "resolved", resolvedReason: "clean" });
    expect(at(out.issues, 0).snoozedUntil).toBeUndefined();
  });
  it("an Issue whose snooze has run out auto-resolves after clean runs like an open one, and a running snooze stays", () => {
    const clean5 = [3, 4, 5, 6, 7].map((n) => stampOf(n, [clean]));
    const lapsed = applyAll(clean5, bookOfOne({ state: "snoozed", snoozedUntil: 0 }));
    expect(at(lapsed.issues, 0)).toMatchObject({ state: "resolved", resolvedReason: "clean" });
    expect(at(lapsed.issues, 0).snoozedUntil).toBeUndefined();
    const running = applyAll(clean5, bookOfOne({ state: "snoozed", snoozedUntil: 9e15 }));
    expect(at(running.issues, 0)).toMatchObject({ state: "snoozed", snoozedUntil: 9e15 });
  });
  it("ageBook drops it too when an open Issue ages out", () => {
    const out = ageBook(bookOfOne({ snoozedUntil: T0 + 99 * DAY }), T0 + 31 * DAY);
    expect(at(out.issues, 0)).toMatchObject({ state: "resolved", resolvedReason: "aged_out" });
    expect(at(out.issues, 0).snoozedUntil).toBeUndefined();
  });
});

describe("applyStamp: a restamp is not counted again", () => {
  it("a run that fell out of the Issue's last five ids is not added twice when it is stamped again", () => {
    const first = stampOf(1, [fetchErr]);
    const book = bookOfOne({ count: 7, runIds: ["r3", "r4", "r5", "r6", "r7"], lastSeenAt: first.startedAt + 1 }); // the Issue has seen a run as late as this one
    const scope = [ringRowOf(first)];
    expect(at(applyStamp(book, first, scope, T0 + DAY).issues, 0).count).toBe(8); // before: counted again
    expect(at(applyStamp(book, first, scope, T0 + DAY, ringRowOf(first)).issues, 0).count).toBe(7);
  });
  it("a hit the ring has but the book never counted is counted when the run is stamped again", () => {
    // the ring write landed and the book write failed: the Issue has not seen this run (its lastSeenAt is older)
    const first = stampOf(1, [fetchErr]);
    const book = bookOfOne({ count: 7, runIds: ["r3", "r4", "r5", "r6", "r7"], lastSeenAt: first.startedAt - 1 });
    expect(at(applyStamp(book, first, [ringRowOf(first)], T0 + DAY, ringRowOf(first)).issues, 0).count).toBe(8);
  });
});

describe("bookOf", () => {
  it("drops an Issue whose numbers, state or ids are the wrong type", () => {
    const good = issue();
    const wrong = [
      { ...issue({ fp: "a" }), count: "9" }, { ...issue({ fp: "b" }), lastSeenAt: Number.NaN },
      { ...issue({ fp: "c" }), state: "bogus" }, { ...issue({ fp: "d" }), runIds: [1] }, { ...issue({ fp: "e" }), cleanSince: Infinity },
    ];
    expect(bookOf({ v: 1, issues: [good, ...wrong] }).issues.map((i) => i.fp)).toEqual([good.fp]);
  });
  it("keeps the optional fields when they are the right type", () => {
    const withAll = issue({ snoozedUntil: T0, resolvedAt: T0, cameBack: true, resolvedReason: "person", state: "snoozed", reopenedAt: T0 });
    expect(bookOf({ v: 1, issues: [withAll] }).issues).toEqual([withAll]);
  });
});
