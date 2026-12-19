// `work.feedback` v1 (docs/design/trail.md "Feedback comes home"): the parsers, the provider helper and the consumer source. The
// link itself is faked here; ui/shell/src/state/workFeedbackMixed.test.ts runs the real broker.
import { describe, expect, it, vi } from "vitest";
import type { LinkConsumer, LinkStatus, MiniLink, ProvideOptions } from "../src/link";
import { satisfies } from "../src/semver";
import {
  feedbackNoteId, fitFeedback, parseWorkFeedback, parseWorkFeedbackAnswer, parseWorkFeedbackAnswered, parseWorkFeedbackAsk, serveWorkFeedback,
  WORK_FEEDBACK_ANSWER_CALL, WORK_FEEDBACK_ANSWER_FEATURE, WORK_FEEDBACK_CALL, WORK_FEEDBACK_LIMITS, WORK_FEEDBACK_LINKS, WORK_FEEDBACK_RANGE,
  WORK_FEEDBACK_UPDATE_CALL, WORK_FEEDBACK_UPDATE_FEATURE, WORK_FEEDBACK_VERSION, WORK_OUTLINE_LIMITS, fitWorkOutline, parseWorkFeedbackUpdate,
  parseWorkFeedbackUpdated, parseWorkOutline, sameWorkOutline, workFeedbackSource, WORK_FEEDBACK_ASK_CALL, WORK_FEEDBACK_ASK_FEATURE, WORK_QUESTION_MAX,
  parseWorkFeedbackAsked, parseWorkFeedbackQuestion, parseWorkQuestion,
  fitWorkUpdate, parseWorkScreenStrict, readWorkScreen, WORK_FEEDBACK_SCREEN_FEATURE, WORK_SCREEN_LIMITS, type WorkScreen,
  parseWorkFeedbackMade, parseWorkFeedbackMadeAnswer, WORK_FEEDBACK_MADE_CALL, WORK_FEEDBACK_MADE_FEATURE, WORK_MADE_LIMITS,
  fitWorkReviewMade, parseWorkFeedbackReviewMade, parseWorkSketchKey, WORK_REVIEW_MADE_LIMITS, type WorkReviewMade,
  parseWorkFeedbackTalk, parseWorkFeedbackTalkAsk, WORK_FEEDBACK_TALK_CALL, WORK_FEEDBACK_TALK_FEATURE, WORK_TALK_LIMITS,
  parseWorkFeedbackBoards, parseWorkFeedbackBoardsAsk, WORK_BOARDS_LIMITS, WORK_FEEDBACK_BOARDS_CALL, WORK_FEEDBACK_BOARDS_FEATURE,
  parseWorkFeedbackTalkArgs, parseWorkFeedbackTalkKey, parseWorkFeedbackTalkKeyAsk, WORK_FEEDBACK_TALK_BACK_FEATURE, WORK_FEEDBACK_TALK_KEY_CALL,
  WORK_FEEDBACK_TALK_KEY_FEATURE, parseWorkFeedbackTalkBoard, parseWorkFeedbackTalkBoardAsk, WORK_FEEDBACK_TALK_BOARD_CALL, WORK_FEEDBACK_TALK_BOARD_FEATURE,
  parseWorkFeedbackTalkLive, parseWorkFeedbackTalkLiveAsk, workTalkLiveCount, workTalkLiveHere, WORK_FEEDBACK_TALK_LIVE_CALL, WORK_FEEDBACK_TALK_LIVE_FEATURE,
  WORK_TALK_LIVE_LIMITS, parseWorkFeedbackReviewLiveAsk, WORK_FEEDBACK_REVIEW_LIVE_CALL, WORK_FEEDBACK_REVIEW_LIVE_FEATURE,
  parseWorkFeedbackBoardAsk, parseWorkFeedbackBoardNotes, WORK_BOARD_NOTES_LIMITS, WORK_FEEDBACK_BOARD_CALL, WORK_FEEDBACK_BOARD_FEATURE,
} from "../src/workFeedback";

const PLACE = { title: "Launch tracker", back: { go: "a:1,a:2" } };
const note = (i: number, o: Record<string, unknown> = {}) => ({ id: `n${i}`, text: `Note ${i}`, at: 1000 + i, ...o });

describe("parseWorkFeedbackAsk: what a provider reads", () => {
  it("takes a Builder project id and nothing else", () => {
    expect(parseWorkFeedbackAsk({ project: "1b9d6bcd-bbfd" })).toBe("1b9d6bcd-bbfd");
    for (const bad of [null, {}, { project: "" }, { project: "../x" }, { project: 3 }, { project: "x".repeat(90) }]) expect(parseWorkFeedbackAsk(bad)).toBeNull();
  });
});

describe("parseWorkFeedback: what Builder trusts", () => {
  it("keeps text, part, time and resolved; drops names, ids of people, votes and anything else", () => {
    const out = parseWorkFeedback({
      notes: [{ id: "t1", text: "  Make it\nsay Join free ", part: "Sign up", at: 5.4, resolved: true, author: "Asha", by: { id: "u1" }, votes: 4 }],
      place: { title: "Launch board", back: { go: "a:1" }, people: ["Asha"] },
      secret: 1,
    });
    expect(out).toEqual({ notes: [{ id: "t1", text: "Make it say Join free", part: "Sign up", at: 5, resolved: true }], place: { title: "Launch board", back: { go: "a:1" } } });
  });
  it("cuts words to size, drops bad notes and keeps the newest fifty", () => {
    const out = parseWorkFeedback({ notes: [note(1, { text: "x".repeat(900), part: "p".repeat(200) }), { id: "bad id", text: "x", at: 1 }, { id: "n2", text: " ", at: 1 }, { id: "n3", text: "ok", at: -1 }], place: PLACE });
    expect(out?.notes).toHaveLength(1);
    expect(out?.notes[0]?.text).toHaveLength(WORK_FEEDBACK_LIMITS.text);
    expect(out?.notes[0]?.part).toHaveLength(WORK_FEEDBACK_LIMITS.part);
    const many = parseWorkFeedback({ notes: Array.from({ length: 80 }, (_, i) => note(i)), place: PLACE });
    expect(many?.notes).toHaveLength(50);
    expect(many?.notes[0]?.id).toBe("n79");
  });
  it("is nothing without a place to go back to, or when it is bigger than the link carries", () => {
    for (const bad of [null, [], { notes: [] }, { notes: [], place: { title: "", back: {} } }, { notes: [], place: { title: "x" } }, { notes: {}, place: PLACE }]) expect(parseWorkFeedback(bad)).toBeNull();
    expect(parseWorkFeedback({ notes: [note(1, { text: "x".repeat(9000) })], place: PLACE })).toBeNull();
  });
});

describe("1.1, closing the loop: the `answered` call", () => {
  it("is a minor version a 1.0 consumer still takes", () => {
    expect(satisfies(WORK_FEEDBACK_VERSION, "^1.0.0")).toBe(true);
  });
  it("a provider reads exactly a project, a note id and done; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackAnswer({ project: "p1", id: "n0123abcd", done: true })).toEqual({ project: "p1", id: "n0123abcd", done: true });
    expect(parseWorkFeedbackAnswer({ project: "p1", id: "n1", done: false })).toEqual({ project: "p1", id: "n1", done: false });
    const bad: unknown[] = [
      null, undefined, "x", [], {}, { project: "p1", id: "n1" }, { project: "p1", id: "n1", done: "yes" }, { project: "p1", id: "n1", done: 1 },
      { project: "../p1", id: "n1", done: true }, { project: "p1", id: "bad id", done: true }, { project: "p1", id: "x".repeat(65), done: true },
      { project: "p1", id: "n1", done: true, by: "Asha" }, { project: 1, id: "n1", done: true },
    ];
    for (const b of bad) expect(parseWorkFeedbackAnswer(b)).toBeNull();
    const hostile = { get project() { throw new Error("x"); } };
    expect(() => parseWorkFeedbackAnswer(hostile)).not.toThrow();
  });
  it("a consumer reads only { ok: true } as marked", () => {
    expect(parseWorkFeedbackAnswered({ ok: true })).toBe(true);
    for (const b of [null, undefined, { ok: "true" }, { ok: false }, true, [], { done: true }]) expect(parseWorkFeedbackAnswered(b)).toBe(false);
  });
  it("a note that carries the mark says so; anything but true is left off", () => {
    const out = parseWorkFeedback({ notes: [note(1, { answered: true }), note(2, { answered: "yes" })], place: PLACE });
    expect(out?.notes).toEqual([note(2), note(1, { answered: true })]);
  });
});

describe("fitFeedback: an answer within the link's size", () => {
  it("keeps the newest notes that fit, each id once", () => {
    const big = Array.from({ length: 50 }, (_, i) => note(i, { text: "y".repeat(480) }));
    const out = fitFeedback([...big, note(49, { text: "again" })], PLACE);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(WORK_FEEDBACK_LIMITS.answerChars);
    expect(out.notes.length).toBeGreaterThan(10);
    expect(out.notes[0]?.id).toBe("n49");
    expect(new Set(out.notes.map((n) => n.id)).size).toBe(out.notes.length);
  });
});

describe("feedbackNoteId: opaque, stable", () => {
  it("is the same for the same note and says nothing of the ids it came from", () => {
    const a = feedbackNoteId("s1", "card_7");
    expect(a).toBe(feedbackNoteId("s1", "card_7"));
    expect(a).not.toBe(feedbackNoteId("s1", "card_8"));
    expect(a).not.toBe(feedbackNoteId("s1c", "ard_7"));
    expect(a).toMatch(/^n[0-9a-f]{16}$/);
    expect(a).not.toContain("card");
  });
});

function fakeProvide() {
  const served: { link: string; opts: ProvideOptions }[] = [];
  const link: Pick<MiniLink, "provide"> = { provide: (id, opts) => { served.push({ link: id, opts }); return { publish() {}, signal() {}, close() {} }; } };
  return { link, served };
}

describe("serveWorkFeedback: the provider side", () => {
  it("serves its own link at v1 and answers `notes` with what the app found, read strictly", async () => {
    const { link, served } = fakeProvide();
    const answer = vi.fn(async () => ({ notes: [note(1, { author: "Asha" })], place: PLACE }));
    serveWorkFeedback(link, "canvas", answer as never);
    expect(served[0]?.link).toBe("work.feedback.canvas");
    expect(served[0]?.opts.version).toBe(WORK_FEEDBACK_VERSION);
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_CALL, { project: "p1" }, { appId: "dev.mini.builder" })).toEqual({ notes: [note(1)], place: PLACE });
    expect(answer).toHaveBeenCalledWith("p1");
  });
  it("answers nothing to another call, a bad project, nothing recorded or a failing app", async () => {
    const { link, served } = fakeProvide();
    let out: unknown = null;
    serveWorkFeedback(link, "creative", () => { if (out === "throw") throw new Error("x"); return out as never; }, { freshMs: 0 });
    const call = (name: string, args: unknown) => served[0]?.opts.onCall?.(name, args, { appId: "a" });
    expect(await call("other", { project: "p1" })).toBeNull();
    expect(await call(WORK_FEEDBACK_CALL, { project: "../p" })).toBeNull();
    expect(await call(WORK_FEEDBACK_CALL, { project: "p1" })).toBeNull();
    out = "throw";
    expect(await call(WORK_FEEDBACK_CALL, { project: "p1" })).toBeNull();
  });
  it("with a mark handler, says it has the feature and answers `answered` with { ok } and nothing else", async () => {
    const { link, served } = fakeProvide();
    const marks: unknown[] = [];
    let n = 0;
    serveWorkFeedback(link, "canvas", {
      notes: () => ({ notes: [note(++n)], place: PLACE }),
      answered: (a) => { marks.push(a); if (a.id === "throws") throw new Error("x"); return a.id === "n1" ? true : ("leak" as never); },
    });
    const opts = served[0]?.opts;
    expect(opts?.features).toEqual([WORK_FEEDBACK_ANSWER_FEATURE]);
    const call = (name: string, args: unknown) => opts?.onCall?.(name, args, { appId: "dev.mini.builder" });
    expect(await call(WORK_FEEDBACK_CALL, { project: "p1" })).toMatchObject({ notes: [{ id: "n1" }] });
    // Kept for a few seconds…
    expect(await call(WORK_FEEDBACK_CALL, { project: "p1" })).toMatchObject({ notes: [{ id: "n1" }] });
    expect(await call(WORK_FEEDBACK_ANSWER_CALL, { project: "p1", id: "n1", done: true })).toEqual({ ok: true });
    // …but a mark that went through is read again at the next ask.
    expect(await call(WORK_FEEDBACK_CALL, { project: "p1" })).toMatchObject({ notes: [{ id: "n2" }] });
    expect(await call(WORK_FEEDBACK_ANSWER_CALL, { project: "p1", id: "n9", done: false })).toEqual({ ok: false });
    expect(await call(WORK_FEEDBACK_ANSWER_CALL, { project: "p1", id: "throws", done: true })).toEqual({ ok: false });
    expect(await call(WORK_FEEDBACK_ANSWER_CALL, { project: "../p1", id: "n1", done: true })).toEqual({ ok: false });
    expect(marks).toEqual([{ project: "p1", id: "n1", done: true }, { project: "p1", id: "n9", done: false }, { project: "p1", id: "throws", done: true }]);
  });
  it("without a mark handler answers `answered` with ok: false and claims no feature", async () => {
    const { link, served } = fakeProvide();
    serveWorkFeedback(link, "creative", () => null);
    expect(served[0]?.opts.features).toBeUndefined();
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_ANSWER_CALL, { project: "p1", id: "n1", done: true }, { appId: "a" })).toEqual({ ok: false });
  });
  it("a mark that takes too long is not marked", async () => {
    const { link, served } = fakeProvide();
    serveWorkFeedback(link, "creative", { notes: () => null, answered: () => new Promise<boolean>(() => {}) }, { deadlineMs: 5 });
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_ANSWER_CALL, { project: "p1", id: "n1", done: true }, { appId: "a" })).toEqual({ ok: false });
  });
  it.each([true, false])("only a confirmed late mark (%s) invalidates that project's kept notes", async (confirmed) => {
    vi.useFakeTimers();
    try {
      const { link, served } = fakeProvide();
      let done = false;
      let finish = () => {};
      const notes = vi.fn((project: string) => ({
        notes: [project === "p1" && done ? note(1, { answered: true }) : note(1)],
        place: PLACE,
      }));
      serveWorkFeedback(link, "creative", {
        notes,
        answered: () => new Promise<boolean>((resolve) => { finish = () => { done = confirmed; resolve(confirmed); }; }),
      }, { deadlineMs: 5 });
      const call = (name: string, args: unknown) => served[0]?.opts.onCall?.(name, args, { appId: "a" });
      const ask = (project: string) => call(WORK_FEEDBACK_CALL, { project });
      await ask("p1");
      await ask("p2");
      const reply = call(WORK_FEEDBACK_ANSWER_CALL, { project: "p1", id: "n1", done: true });
      await vi.advanceTimersByTimeAsync(5);
      expect(await reply).toEqual({ ok: false });
      expect(await ask("p1")).toMatchObject({ notes: [note(1)] });
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(await ask("p1")).toEqual({ notes: [confirmed ? note(1, { answered: true }) : note(1)], place: PLACE });
      expect(await ask("p2")).toEqual({ notes: [note(1)], place: PLACE });
      expect(notes.mock.calls).toEqual(confirmed ? [["p1"], ["p2"], ["p1"]] : [["p1"], ["p2"]]);
    } finally { vi.useRealTimers(); }
  });
  it("does not reuse or cache an older in-flight read after a confirmed mark", async () => {
    vi.useFakeTimers();
    try {
      const { link, served } = fakeProvide();
      let releaseOld = () => {};
      const old = { notes: [note(1)], place: PLACE };
      const fresh = { notes: [note(1, { answered: true })], place: PLACE };
      const notes = vi.fn(() => Promise.resolve(fresh))
        .mockImplementationOnce(() => new Promise((resolve) => { releaseOld = () => resolve(old); }));
      serveWorkFeedback(link, "canvas", { notes, answered: () => true }, { deadlineMs: 5 });
      const call = (name: string, args: unknown) => served[0]?.opts.onCall?.(name, args, { appId: "a" });
      const ask = () => call(WORK_FEEDBACK_CALL, { project: "p1" });
      const before = ask();
      await vi.advanceTimersByTimeAsync(5);
      expect(await before).toBeNull();
      expect(await call(WORK_FEEDBACK_ANSWER_CALL, { project: "p1", id: "n1", done: true })).toEqual({ ok: true });
      const after = ask();
      await vi.advanceTimersByTimeAsync(5);
      releaseOld();
      await vi.advanceTimersByTimeAsync(0);
      expect(await after).toEqual(fresh);
      expect(await ask()).toEqual(fresh);
      expect(notes).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it("a slow read answers with the last answer now and keeps the new one for the next call", async () => {
    const { link, served } = fakeProvide();
    let release: (v: unknown) => void = () => {};
    let n = 0;
    serveWorkFeedback(link, "creative", () => (++n === 1 ? { notes: [note(1)], place: PLACE } : new Promise((r) => { release = r; })) as never, { deadlineMs: 5, freshMs: 0 });
    const call = () => served[0]?.opts.onCall?.(WORK_FEEDBACK_CALL, { project: "p1" }, { appId: "a" });
    expect((await call()) as { notes: unknown[] }).toMatchObject({ notes: [note(1)] });
    expect((await call()) as { notes: unknown[] }).toMatchObject({ notes: [note(1)] });
    release({ notes: [note(2), note(1)], place: PLACE });
    await new Promise((r) => setTimeout(r, 0));
    expect((await call()) as { notes: { id: string }[] }).toMatchObject({ notes: [{ id: "n2" }, { id: "n1" }] });
  });
});

function fakeConsume(o: { status?: LinkStatus["state"]; answer?: (id: string, args: unknown) => unknown; silent?: boolean; peer?: LinkStatus["peer"] } = {}) {
  const opened: string[] = [], closed: string[] = [], calls: [string, unknown][] = [];
  const link: Pick<MiniLink, "consume"> = {
    consume: (id, opts) => {
      opened.push(`${id} ${opts.range}`);
      let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
      const subs = new Set<(s: LinkStatus) => void>();
      if (!o.silent) setTimeout(() => { status = { link: id, state: o.status ?? "up", ...(o.peer ? { peer: o.peer } : {}) }; for (const f of subs) f(status); }, 0);
      return {
        get status() { return status; },
        on: ((ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; }) as unknown as LinkConsumer["on"],
        call: async (name: string, args: unknown) => { calls.push([`${id} ${name}`, args]); return o.answer ? o.answer(id, args) : null; },
        close: () => { closed.push(id); },
      } as LinkConsumer;
    },
  };
  return { link, opened, closed, calls };
}

describe("workFeedbackSource: the consumer side", () => {
  it("asks Canvas and Creative each on their own link with the project, and reads each answer strictly", async () => {
    const f = fakeConsume({ answer: (id) => (id === WORK_FEEDBACK_LINKS.canvas ? { notes: [note(1, { by: "Asha" })], place: PLACE } : { nope: 1 }) });
    const s = workFeedbackSource(f.link);
    expect(await s.ask("p1")).toEqual({ canvas: { notes: [note(1)], place: PLACE }, creative: null });
    expect(f.opened.sort()).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`, `${WORK_FEEDBACK_LINKS.creative} ${WORK_FEEDBACK_RANGE}`]);
    expect(f.calls).toContainEqual([`${WORK_FEEDBACK_LINKS.creative} notes`, { project: "p1" }]);
    await s.ask("p1");
    expect(f.opened).toHaveLength(2);
    s.rest();
    expect(f.closed.sort()).toEqual([WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]);
  });
  it("no provider, an error, a timeout, a bad project or a host without links is nothing, quietly", async () => {
    const none = { canvas: null, creative: null };
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).ask("p1")).toEqual(none);
    expect(await workFeedbackSource(fakeConsume({ answer: () => { throw new Error("gone"); } }).link).ask("p1")).toEqual(none);
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).ask("p1")).toEqual(none);
    expect(await workFeedbackSource(null).ask("p1")).toEqual(none);
    const f = fakeConsume();
    expect(await workFeedbackSource(f.link).ask("../x")).toEqual(none);
    expect(f.opened).toEqual([]);
  });
});

describe("workFeedbackSource.answer: Done travels back", () => {
  it("calls `answered` on that app's link only, and is true only for { ok: true }", async () => {
    const f = fakeConsume({ answer: (id, args) => (id === WORK_FEEDBACK_LINKS.canvas && (args as { id?: string }).id === "n1" ? { ok: true, extra: "x" } : { ok: false }) });
    const s = workFeedbackSource(f.link);
    expect(await s.answer("p1", "canvas", "n1", true)).toBe(true);
    expect(await s.answer("p1", "canvas", "n2", false)).toBe(false);
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} answered`, { project: "p1", id: "n1", done: true }], [`${WORK_FEEDBACK_LINKS.canvas} answered`, { project: "p1", id: "n2", done: false }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
  });
  it("an older provider that does not know the call, no provider, an error, a timeout or bad args: false, quietly", async () => {
    expect(await workFeedbackSource(fakeConsume({ answer: (_id, args) => ((args as { project?: string }).project ? null : null) }).link).answer("p1", "canvas", "n1", true)).toBe(false);
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).answer("p1", "creative", "n1", true)).toBe(false);
    expect(await workFeedbackSource(fakeConsume({ answer: () => { throw new Error("gone"); } }).link).answer("p1", "canvas", "n1", true)).toBe(false);
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).answer("p1", "canvas", "n1", true)).toBe(false);
    expect(await workFeedbackSource(null).answer("p1", "canvas", "n1", true)).toBe(false);
    const f = fakeConsume({ answer: () => ({ ok: true }) });
    const s = workFeedbackSource(f.link);
    expect(await s.answer("../p", "canvas", "n1", true)).toBe(false);
    expect(await s.answer("p1", "canvas", "bad id", true)).toBe(false);
    expect(await s.answer("p1", "nope" as never, "n1", true)).toBe(false);
    expect(f.calls).toEqual([]);
  });
});

const OUTLINE = { title: "Launch tracker", groups: [{ title: "Headings", items: ["Launches"] }, { title: "Buttons", items: ["Sign up", "Log in"] }] };

describe("1.2, keeping the board in step: the `update` call", () => {
  it("is a minor version a 1.0 consumer still takes", () => {
    expect(satisfies(WORK_FEEDBACK_VERSION, "^1.0.0")).toBe(true);
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
  });
  it("a provider reads exactly a project and an outline, words on one line and cut", () => {
    expect(parseWorkFeedbackUpdate({ project: "p1", outline: OUTLINE })).toEqual({ project: "p1", outline: OUTLINE });
    const out = parseWorkFeedbackUpdate({ project: "p1", outline: { title: "  Launch\n tracker ", groups: [{ title: "Buttons", items: ["  Sign\tup ", " ", "x".repeat(300)] }] } });
    expect(out?.outline).toEqual({ title: "Launch tracker", groups: [{ title: "Buttons", items: ["Sign up", `${"x".repeat(WORK_OUTLINE_LIMITS.item - 1)}…`] }] });
    expect(parseWorkFeedbackUpdate({ project: "p1", outline: { title: "x".repeat(200), groups: [] } })?.outline.title).toHaveLength(WORK_OUTLINE_LIMITS.title);
  });
  it("refuses anything else, and never throws", () => {
    const bad: unknown[] = [
      null, "x", [], {}, { project: "p1" }, { outline: OUTLINE }, { project: "../p1", outline: OUTLINE }, { project: "p1", outline: OUTLINE, by: "Asha" },
      { project: "p1", outline: { ...OUTLINE, people: ["Asha"] } }, { project: "p1", outline: { title: "", groups: [] } }, { project: "p1", outline: { title: "x", groups: {} } },
      { project: "p1", outline: { title: "x", groups: [{ title: "Buttons", items: ["a"], author: "Asha" }] } },
      { project: "p1", outline: { title: "x", groups: [{ title: "Buttons", items: [1] }] } },
      { project: "p1", outline: { title: "x", groups: [{ title: "Buttons", items: [] }, { title: "Buttons", items: [] }] } },
      { project: "p1", outline: { title: "x", groups: [{ title: "Buttons", items: Array.from({ length: 41 }, () => "a") }] } },
      { project: "p1", outline: { title: "x", groups: Array.from({ length: 9 }, (_, i) => ({ title: `G${i}`, items: [] })) } },
      { project: "p1", outline: { title: "x", groups: [{ title: "Buttons", items: ["y".repeat(5000)] }] } },
    ];
    for (const b of bad) expect(parseWorkFeedbackUpdate(b)).toBeNull();
    expect(() => parseWorkOutline({ get title() { throw new Error("x"); }, groups: [] })).not.toThrow();
  });
  it("fitWorkOutline keeps every item it can within the call size, cutting words before leaving any out", () => {
    const groups = ["Headings", "Buttons", "Fields"].map((title) => ({ title, items: Array.from({ length: 40 }, (_, i) => `${title} item ${i} ${"w".repeat(60)}`) }));
    const fit = fitWorkOutline({ title: "Big app", groups });
    expect(JSON.stringify({ project: "p".repeat(80), outline: fit }).length).toBeLessThanOrEqual(WORK_OUTLINE_LIMITS.argsChars);
    expect(fit.groups.map((g) => g.items.length)).toEqual([40, 40, 40]);
    expect(parseWorkFeedbackUpdate({ project: "p1", outline: fit })?.outline).toEqual(fit);
    // Small outlines go as they are, and the same app always gives the same outline.
    expect(fitWorkOutline(OUTLINE)).toEqual(OUTLINE);
    expect(sameWorkOutline(fitWorkOutline({ title: "Big app", groups }), fit)).toBe(true);
    expect(sameWorkOutline(OUTLINE, { ...OUTLINE, title: "Other" })).toBe(false);
    expect(sameWorkOutline(OUTLINE, null)).toBe(false);
  });
  it("a consumer reads counts only: done, refused, or no answer", () => {
    expect(parseWorkFeedbackUpdated({ ok: true, added: 3, gone: 1, secret: "x" })).toEqual({ state: "updated", added: 3, gone: 1 });
    expect(parseWorkFeedbackUpdated({ ok: false, added: 0, gone: 0 })).toEqual({ state: "refused" });
    for (const b of [null, undefined, {}, { ok: "yes" }, { ok: true }, { ok: true, added: -1, gone: 0 }, { ok: true, added: 1.5, gone: 0 }, { ok: true, added: 1, gone: 1e9 }]) {
      expect(parseWorkFeedbackUpdated(b)).toEqual({ state: "absent" });
    }
  });
  it("a provider with an update handler says it has the feature, and answers { ok, added, gone } only", async () => {
    const { link, served } = fakeProvide();
    const seen: unknown[] = [];
    let n = 0;
    serveWorkFeedback(link, "canvas", {
      notes: () => ({ notes: [note(++n)], place: PLACE }),
      answered: () => true,
      update: (u) => { seen.push(u); return u.outline.title === "No" ? null : ({ added: 2, gone: 1, people: ["Asha"] } as never); },
    });
    const opts = served[0]?.opts;
    expect(opts?.features).toEqual([WORK_FEEDBACK_ANSWER_FEATURE, WORK_FEEDBACK_UPDATE_FEATURE]);
    const call = (name: string, args: unknown) => opts?.onCall?.(name, args, { appId: "dev.mini.builder" });
    expect(await call(WORK_FEEDBACK_CALL, { project: "p1" })).toMatchObject({ notes: [{ id: "n1" }] });
    expect(await call(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: OUTLINE })).toEqual({ ok: true, added: 2, gone: 1 });
    // The board changed: what was kept is read again.
    expect(await call(WORK_FEEDBACK_CALL, { project: "p1" })).toMatchObject({ notes: [{ id: "n2" }] });
    expect(await call(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: { ...OUTLINE, title: "No" } })).toEqual({ ok: false, added: 0, gone: 0 });
    expect(await call(WORK_FEEDBACK_UPDATE_CALL, { project: "../p1", outline: OUTLINE })).toEqual({ ok: false, added: 0, gone: 0 });
    expect(seen).toEqual([{ project: "p1", outline: OUTLINE }, { project: "p1", outline: { ...OUTLINE, title: "No" } }]);
  });
  it.each([true, false])("only a confirmed late update (%s) invalidates its project's notes", async (confirmed) => {
    vi.useFakeTimers();
    try {
      const { link, served } = fakeProvide();
      let changed = false;
      let finish = () => {};
      const notes = vi.fn((project: string) => ({ notes: [note(project === "p1" && changed ? 2 : 1)], place: PLACE }));
      serveWorkFeedback(link, "creative", {
        notes,
        update: () => new Promise<{ added: number; gone: number } | null>((resolve) => {
          finish = () => { changed = confirmed; resolve(confirmed ? { added: 1, gone: 0 } : null); };
        }),
      }, { deadlineMs: 5 });
      const call = (name: string, args: unknown) => served[0]?.opts.onCall?.(name, args, { appId: "a" });
      const ask = (project: string) => call(WORK_FEEDBACK_CALL, { project });
      await ask("p1");
      await ask("p2");
      const reply = call(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: OUTLINE });
      await vi.advanceTimersByTimeAsync(5);
      expect(await reply).toEqual({ ok: false, added: 0, gone: 0 });
      expect(await ask("p1")).toEqual({ notes: [note(1)], place: PLACE });
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(await ask("p1")).toEqual({ notes: [note(confirmed ? 2 : 1)], place: PLACE });
      expect(await ask("p2")).toEqual({ notes: [note(1)], place: PLACE });
      expect(notes.mock.calls).toEqual(confirmed ? [["p1"], ["p2"], ["p1"]] : [["p1"], ["p2"]]);
    } finally { vi.useRealTimers(); }
  });
  it("does not reuse or cache an older in-flight read after a confirmed update", async () => {
    vi.useFakeTimers();
    try {
      const { link, served } = fakeProvide();
      let releaseOld = () => {};
      const old = { notes: [note(1)], place: PLACE };
      const fresh = { notes: [note(2)], place: PLACE };
      const notes = vi.fn(() => Promise.resolve(fresh))
        .mockImplementationOnce(() => new Promise((resolve) => { releaseOld = () => resolve(old); }));
      serveWorkFeedback(link, "canvas", { notes, update: () => ({ added: 1, gone: 0 }) }, { deadlineMs: 5 });
      const call = (name: string, args: unknown) => served[0]?.opts.onCall?.(name, args, { appId: "a" });
      const ask = () => call(WORK_FEEDBACK_CALL, { project: "p1" });
      const before = ask();
      await vi.advanceTimersByTimeAsync(5);
      expect(await before).toBeNull();
      expect(await call(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: OUTLINE })).toEqual({ ok: true, added: 1, gone: 0 });
      const after = ask();
      await vi.advanceTimersByTimeAsync(5);
      releaseOld();
      await vi.advanceTimersByTimeAsync(0);
      expect(await after).toEqual(fresh);
      expect(await ask()).toEqual(fresh);
      expect(notes).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it("without an update handler claims no such feature and answers the call with nothing, as 1.1 did", async () => {
    const { link, served } = fakeProvide();
    serveWorkFeedback(link, "creative", { notes: () => null, answered: () => true });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_ANSWER_FEATURE]);
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: OUTLINE }, { appId: "a" })).toBeNull();
  });
  it("an update that takes too long, or throws, is not done; one that finishes late is told it is too late", async () => {
    const { link, served } = fakeProvide();
    let until = 0;
    serveWorkFeedback(link, "canvas", { notes: () => null, update: (u, by) => { until = by; return u.outline.title === "Throw" ? Promise.reject(new Error("x")) : new Promise(() => {}); } }, { deadlineMs: 5, now: () => 100 });
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: OUTLINE }, { appId: "a" })).toEqual({ ok: false, added: 0, gone: 0 });
    expect(until).toBe(105);
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: { ...OUTLINE, title: "Throw" } }, { appId: "a" })).toEqual({ ok: false, added: 0, gone: 0 });
  });
  it("the consumer asks Canvas only, with the outline fitted, and reads the answer", async () => {
    const f = fakeConsume({ answer: (id) => (id === WORK_FEEDBACK_LINKS.canvas ? { ok: true, added: 1, gone: 0 } : null) });
    const s = workFeedbackSource(f.link);
    expect(await s.update("p1", OUTLINE)).toEqual({ state: "updated", added: 1, gone: 0 });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} update`, { project: "p1", outline: OUTLINE }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
    expect(await workFeedbackSource(fakeConsume({ answer: () => ({ ok: false, added: 0, gone: 0 }) }).link).update("p1", OUTLINE)).toEqual({ state: "refused" });
  });
  it("no provider, an older Canvas, an error, a timeout or a bad project: no answer, quietly", async () => {
    const absent = { state: "absent" };
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).update("p1", OUTLINE)).toEqual(absent);
    // A 1.1 Canvas says it has no `update` (not even asked), or answers the call it does not know with nothing.
    const old = fakeConsume({ peer: { appId: "dev.mini.canvas", version: "1.1.0", features: ["answered"] }, answer: () => ({ ok: true, added: 1, gone: 0 }) });
    expect(await workFeedbackSource(old.link).update("p1", OUTLINE)).toEqual(absent);
    expect(old.calls).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ answer: () => null }).link).update("p1", OUTLINE)).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ answer: () => { throw new Error("gone"); } }).link).update("p1", OUTLINE)).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).update("p1", OUTLINE)).toEqual(absent);
    expect(await workFeedbackSource(null).update("p1", OUTLINE)).toEqual(absent);
    const f = fakeConsume({ answer: () => ({ ok: true, added: 0, gone: 0 }) });
    expect(await workFeedbackSource(f.link).update("../p", OUTLINE)).toEqual(absent);
    expect(f.calls).toEqual([]);
  });
  it("asks Creative on its own link when told to: the same args and the same answer, and an older Creative is not open", async () => {
    const f = fakeConsume({ answer: (id) => (id === WORK_FEEDBACK_LINKS.creative ? { ok: true, added: 2, gone: 1 } : null) });
    const s = workFeedbackSource(f.link);
    expect(await s.update("p1", OUTLINE, "creative")).toEqual({ state: "updated", added: 2, gone: 1 });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} update`, { project: "p1", outline: OUTLINE }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.creative} ${WORK_FEEDBACK_RANGE}`]);
    const old = fakeConsume({ peer: { appId: "dev.mini.creative", version: "1.2.0", features: ["answered"] }, answer: () => ({ ok: true, added: 1, gone: 0 }) });
    expect(await workFeedbackSource(old.link).update("p1", OUTLINE, "creative")).toEqual({ state: "absent" });
    expect(old.calls).toEqual([]);
    expect(await workFeedbackSource(f.link).update("p1", OUTLINE, "elsewhere" as never)).toEqual({ state: "absent" });
  });
  it("Creative serves it the same way: the feature, the strict args and counts only", async () => {
    const { link, served } = fakeProvide();
    serveWorkFeedback(link, "creative", { notes: () => null, answered: () => true, update: () => ({ added: 1, gone: 0 }) });
    expect(served[0]?.link).toBe(WORK_FEEDBACK_LINKS.creative);
    expect(served[0]?.opts.features).toEqual(["answered", "update"]);
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: OUTLINE }, { appId: "a" })).toEqual({ ok: true, added: 1, gone: 0 });
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_UPDATE_CALL, { project: "p1", outline: OUTLINE, by: "Asha" }, { appId: "a" })).toEqual({ ok: false, added: 0, gone: 0 });
  });
});

const Q = "Should sign-up come before the tour?";
const ASKS = { appId: "dev.mini.creative", version: "1.3.0", features: ["answered", "update", "ask"] };

describe("1.3, ask the session: the `ask` call", () => {
  it("is 1.3 or later, a minor version a 1.0 consumer still takes", () => {
    expect(satisfies(WORK_FEEDBACK_VERSION, "^1.3.0")).toBe(true);
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
  });
  it("a question is one line, not empty, at most 140 characters, with the spaces at its ends dropped", () => {
    expect(parseWorkQuestion(`  ${Q} `)).toBe(Q);
    expect(parseWorkQuestion("x".repeat(WORK_QUESTION_MAX))).toHaveLength(140);
    for (const bad of [null, 3, "", "   ", "x".repeat(141), "Two\nlines", "a\tb", "a\u2028b", "bell\u0007", ["Q"], { q: Q }]) expect(parseWorkQuestion(bad)).toBeNull();
  });
  it("a provider reads exactly a project and a question; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackQuestion({ project: "p1", question: ` ${Q}` })).toEqual({ project: "p1", question: Q });
    const bad: unknown[] = [
      null, "x", [], {}, { project: "p1" }, { question: Q }, { project: "../p1", question: Q }, { project: "p1", question: "" },
      { project: "p1", question: "a\nb" }, { project: "p1", question: "x".repeat(141) }, { project: "p1", question: Q, by: "Asha" }, { project: 1, question: Q },
    ];
    for (const b of bad) expect(parseWorkFeedbackQuestion(b)).toBeNull();
    const hostile = { get project() { throw new Error("x"); }, get question() { throw new Error("y"); } };
    expect(() => parseWorkFeedbackQuestion(hostile)).not.toThrow();
    expect(parseWorkFeedbackQuestion(hostile)).toBeNull();
  });
  it("a consumer reads asked with a well-formed id, refused, or nothing", () => {
    expect(parseWorkFeedbackAsked({ ok: true, id: "n0123abcd" })).toEqual({ state: "asked", id: "n0123abcd" });
    expect(parseWorkFeedbackAsked({ ok: false })).toEqual({ state: "refused" });
    for (const b of [null, undefined, { ok: true }, { ok: true, id: "bad id" }, { ok: "true", id: "n1" }, [], "ok"]) expect(parseWorkFeedbackAsked(b)).toEqual({ state: "absent" });
  });
  it("a note that answers a question says which, by an id of the same shape; anything else is left off", () => {
    const out = parseWorkFeedback({ notes: [note(1, { answers: "n00ff" }), note(2, { answers: "not an id" }), note(3, { answers: 4 })], place: PLACE });
    expect(out?.notes).toEqual([note(3), note(2), note(1, { answers: "n00ff" })]);
  });
  it("a provider with an ask handler says it has the feature, and answers { ok, id } only", async () => {
    const { link, served } = fakeProvide();
    const put = vi.fn((q: { project: string; question: string }) => (q.project === "p1" ? "nq1" : null));
    serveWorkFeedback(link, "creative", { notes: () => null, answered: () => true, update: () => ({ added: 0, gone: 0 }), ask: put });
    expect(served[0]?.opts.features).toEqual(["answered", "update", WORK_FEEDBACK_ASK_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_ASK_CALL, args, { appId: "a" });
    expect(await call({ project: "p1", question: Q })).toEqual({ ok: true, id: "nq1" });
    expect(put).toHaveBeenCalledWith({ project: "p1", question: Q }, expect.any(Number));
    expect(await call({ project: "p2", question: Q })).toEqual({ ok: false });
    expect(await call({ project: "p1", question: "a\nb" })).toEqual({ ok: false });
    expect(await call({ project: "p1", question: Q, by: "Asha" })).toEqual({ ok: false });
    expect(put).toHaveBeenCalledTimes(2);
    // A handler that answers something that is not an id, throws, or is too slow: not asked.
    const bad = fakeProvide();
    serveWorkFeedback(bad.link, "creative", { notes: () => null, ask: () => "bad id" });
    expect(await bad.served[0]?.opts.onCall?.(WORK_FEEDBACK_ASK_CALL, { project: "p1", question: Q }, { appId: "a" })).toEqual({ ok: false });
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "creative", { notes: () => null, ask: () => new Promise<string>((r) => setTimeout(() => r("nq1"), 50)) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_ASK_CALL, { project: "p1", question: Q }, { appId: "a" })).toEqual({ ok: false });
  });
  it("without an ask handler claims no such feature and answers the call with nothing, as 1.2 did", async () => {
    const { link, served } = fakeProvide();
    serveWorkFeedback(link, "canvas", { notes: () => null, answered: () => true, update: () => ({ added: 0, gone: 0 }) });
    expect(served[0]?.opts.features).toEqual(["answered", "update"]);
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_ASK_CALL, { project: "p1", question: Q }, { appId: "a" })).toBeNull();
  });
  it("the consumer asks only a Creative that says it takes questions, with the question read strictly", async () => {
    const f = fakeConsume({ peer: ASKS, answer: (id) => (id === WORK_FEEDBACK_LINKS.creative ? { ok: true, id: "nq1" } : null) });
    const s = workFeedbackSource(f.link);
    expect(await s.asks()).toBe(true);
    expect(await s.question("p1", ` ${Q} `)).toEqual({ state: "asked", id: "nq1" });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} ask`, { project: "p1", question: Q }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.creative} ${WORK_FEEDBACK_RANGE}`]);
    expect(await workFeedbackSource(fakeConsume({ peer: ASKS, answer: () => ({ ok: false }) }).link).question("p1", Q)).toEqual({ state: "refused" });
  });
  it("an older Creative, no provider, an error, a timeout, a bad project or question: no field and no answer, quietly", async () => {
    const absent = { state: "absent" };
    const old = fakeConsume({ peer: { ...ASKS, version: "1.2.0", features: ["answered", "update"] }, answer: () => ({ ok: true, id: "nq1" }) });
    expect(await workFeedbackSource(old.link).asks()).toBe(false);
    expect(await workFeedbackSource(old.link).question("p1", Q)).toEqual(absent);
    expect(old.calls).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).asks()).toBe(false);
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).asks()).toBe(false);
    expect(await workFeedbackSource(null).asks()).toBe(false);
    expect(await workFeedbackSource(null).question("p1", Q)).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ peer: ASKS, answer: () => { throw new Error("gone"); } }).link).question("p1", Q)).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ peer: ASKS, answer: () => null }).link).question("p1", Q)).toEqual(absent);
    const f = fakeConsume({ peer: ASKS, answer: () => ({ ok: true, id: "nq1" }) });
    const s = workFeedbackSource(f.link);
    expect(await s.question("../p", Q)).toEqual(absent);
    expect(await s.question("p1", "Two\nlines")).toEqual(absent);
    expect(await s.question("p1", "x".repeat(141))).toEqual(absent);
    expect(await s.question("p1", "  ")).toEqual(absent);
    expect(f.calls).toEqual([]);
  });
});

describe("1.3, ask the board: `ask` on work.feedback.canvas", () => {
  const BOARD = { appId: "dev.mini.canvas", version: "1.3.0", features: ["answered", "update", "ask"] };
  it("a Canvas provider with an ask handler says so on its own link and answers { ok, id } only", async () => {
    const { link, served } = fakeProvide();
    serveWorkFeedback(link, "canvas", { notes: () => null, answered: () => true, update: () => ({ added: 0, gone: 0 }), ask: (q) => (q.project === "p1" ? "nqb" : null) });
    expect(served[0]?.link).toBe(WORK_FEEDBACK_LINKS.canvas);
    expect(served[0]?.opts.version).toBe(WORK_FEEDBACK_VERSION);
    expect(served[0]?.opts.features).toEqual(["answered", "update", WORK_FEEDBACK_ASK_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_ASK_CALL, args, { appId: "a" });
    expect(await call({ project: "p1", question: Q })).toEqual({ ok: true, id: "nqb" });
    expect(await call({ project: "p2", question: Q })).toEqual({ ok: false });
    expect(await call({ project: "p1", question: Q, by: "Asha" })).toEqual({ ok: false });
  });
  it("the consumer asks the board on the Canvas link when told to, and only a Canvas that says it takes questions", async () => {
    const f = fakeConsume({ peer: BOARD, answer: (id) => (id === WORK_FEEDBACK_LINKS.canvas ? { ok: true, id: "nqb" } : null) });
    const s = workFeedbackSource(f.link);
    expect(await s.asks("canvas")).toBe(true);
    expect(await s.question("p1", Q, "canvas")).toEqual({ state: "asked", id: "nqb" });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} ask`, { project: "p1", question: Q }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
    // A 1.2 Canvas (no `ask`): never asked, and Builder offers only the session.
    const old = fakeConsume({ peer: { ...BOARD, version: "1.2.0", features: ["answered", "update"] }, answer: () => ({ ok: true, id: "nqb" }) });
    expect(await workFeedbackSource(old.link).asks("canvas")).toBe(false);
    expect(await workFeedbackSource(old.link).question("p1", Q, "canvas")).toEqual({ state: "absent" });
    expect(old.calls).toEqual([]);
    // An app that is neither: nothing opened, nothing asked.
    const none = fakeConsume({ peer: BOARD });
    expect(await workFeedbackSource(none.link).asks("agent" as never)).toBe(false);
    expect(await workFeedbackSource(none.link).question("p1", Q, "agent" as never)).toEqual({ state: "absent" });
    expect(none.opened).toEqual([]);
  });
  it("Canvas's manifest and the catalog announce 1.11.0 with answered, update, ask, screen, made, boards, talk-key, talk-board and board", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync(new URL("../../../apps/canvas/manifest.json", import.meta.url), "utf8"));
    const catalog = JSON.parse(readFileSync(new URL("../../../packages/catalog.json", import.meta.url), "utf8")) as { packageId: string; manifest: unknown }[];
    const entry = catalog.find((a) => a.packageId === manifest.id)?.manifest as typeof manifest;
    for (const m of [manifest, entry]) {
      const p = m.provides.find((x: { id: string }) => x.id === WORK_FEEDBACK_LINKS.canvas);
      expect(p).toEqual({ id: WORK_FEEDBACK_LINKS.canvas, version: "1.11.0", features: ["answered", "update", "ask", "screen", "made", "boards", "talk-key", "talk-board", "board"] });
    }
  });
});

describe("1.4, a sketch of the screen: `screen` on `update`", () => {
  const SCREEN: WorkScreen = [{ k: "heading", t: "Launches" }, { k: "field", t: "Name" }, { k: "button", t: "Sign up" }, { k: "button", t: "Log in" }];
  const BOARD = { appId: "dev.mini.canvas", version: "1.4.0", features: ["answered", "update", "ask", "screen"] };

  it("is 1.4 or later, a minor version a 1.0 consumer still takes", () => {
    expect(satisfies(WORK_FEEDBACK_VERSION, "^1.4.0")).toBe(true);
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect(WORK_FEEDBACK_SCREEN_FEATURE).toBe("screen");
  });
  it("a hand-off's screen is read gently: bad parts left out, words cut, at most 40, nothing left is no screen", () => {
    expect(readWorkScreen([{ k: "heading", t: " Launches\n" }, { k: "image", t: "x" }, { k: "button", t: "Go", id: "b1" }, { k: "field", t: "  " }, "x", null, { k: "button", t: "y".repeat(90) }]))
      .toEqual([{ k: "heading", t: "Launches" }, { k: "button", t: `${"y".repeat(WORK_SCREEN_LIMITS.text - 1)}…` }]);
    expect(readWorkScreen(Array.from({ length: 60 }, (_, i) => ({ k: "button", t: `B${i}` })))).toHaveLength(WORK_SCREEN_LIMITS.parts);
    for (const none of [null, {}, "x", [], [{ k: "image", t: "x" }]]) expect(readWorkScreen(none)).toBeNull();
  });
  it("update takes exactly { project, outline } or { project, outline, screen }; a screen it cannot read refuses the call", () => {
    expect(parseWorkFeedbackUpdate({ project: "p1", outline: OUTLINE, screen: SCREEN })).toEqual({ project: "p1", outline: OUTLINE, screen: SCREEN });
    expect(parseWorkFeedbackUpdate({ project: "p1", outline: OUTLINE })).toEqual({ project: "p1", outline: OUTLINE });
    const bad: unknown[] = [
      { project: "p1", outline: OUTLINE, screen: [] }, { project: "p1", outline: OUTLINE, screen: {} }, { project: "p1", outline: OUTLINE, screen: null },
      { project: "p1", outline: OUTLINE, screen: [{ k: "image", t: "x" }] }, { project: "p1", outline: OUTLINE, screen: [{ k: "button", t: "x", by: "Asha" }] },
      { project: "p1", outline: OUTLINE, screen: [{ k: "button", t: " " }] }, { project: "p1", outline: OUTLINE, screen: Array.from({ length: 41 }, () => ({ k: "button", t: "a" })) },
      { project: "p1", outline: OUTLINE, screen: SCREEN, by: "Asha" }, { project: "p1", screen: SCREEN },
    ];
    for (const b of bad) expect(parseWorkFeedbackUpdate(b)).toBeNull();
    expect(parseWorkScreenStrict([{ k: "field", t: "x".repeat(80) }])?.[0]?.t).toHaveLength(WORK_SCREEN_LIMITS.text);
  });
  it("fitWorkUpdate keeps every part within the call size, cutting words (the screen's, then the outline's), else sends no screen", () => {
    const groups = ["Headings", "Buttons", "Fields"].map((title) => ({ title, items: Array.from({ length: 40 }, (_, i) => `${title} item ${i} ${"w".repeat(60)}`) }));
    const many: WorkScreen = Array.from({ length: 40 }, (_, i) => ({ k: "button", t: `Button ${i} ${"w".repeat(60)}` }));
    const size = (x: object) => JSON.stringify({ project: "p".repeat(80), ...x }).length;
    // A small app goes as it is.
    expect(fitWorkUpdate(OUTLINE, SCREEN)).toEqual({ outline: OUTLINE, screen: SCREEN });
    // A big one: every part goes, words cut, within the call.
    for (const outline of [{ title: "Mid", groups: [{ title: "Buttons", items: many.map((p) => p.t) }] }, { title: "Big app", groups }]) {
      const fit = fitWorkUpdate(outline, many);
      expect(fit.screen).toHaveLength(40);
      expect(fit.outline.groups.map((g) => g.items.length)).toEqual(outline.groups.map((g) => g.items.length));
      expect(size(fit)).toBeLessThanOrEqual(WORK_OUTLINE_LIMITS.argsChars);
      expect(parseWorkFeedbackUpdate({ project: "p".repeat(80), ...fit })).not.toBeNull();
    }
    // No screen, or an empty one: the outline alone, as `fitWorkOutline` makes it.
    expect(fitWorkUpdate(OUTLINE, [])).toEqual({ outline: OUTLINE });
    expect(fitWorkUpdate({ title: "Big app", groups }, null)).toEqual({ outline: fitWorkOutline({ title: "Big app", groups }) });
  });
  it("a provider says `screen` only when its update takes it; one that does not refuses a call that carries one", async () => {
    const { link, served } = fakeProvide();
    const seen: unknown[] = [];
    serveWorkFeedback(link, "canvas", { notes: () => null, answered: () => true, update: (u) => { seen.push(u); return { added: 1, gone: 0 }; }, ask: () => "nq", screen: true });
    expect(served[0]?.opts.features).toEqual(["answered", "update", "ask", WORK_FEEDBACK_SCREEN_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_UPDATE_CALL, args, { appId: "a" });
    expect(await call({ project: "p1", outline: OUTLINE, screen: SCREEN })).toEqual({ ok: true, added: 1, gone: 0 });
    expect(await call({ project: "p1", outline: OUTLINE, screen: SCREEN, extra: 1 })).toEqual({ ok: false, added: 0, gone: 0 });
    expect(seen).toEqual([{ project: "p1", outline: OUTLINE, screen: SCREEN }]);
    const older = fakeProvide();
    serveWorkFeedback(older.link, "creative", { notes: () => null, update: () => ({ added: 1, gone: 0 }) });
    expect(older.served[0]?.opts.features).toEqual(["update"]);
    const old = (args: unknown) => older.served[0]?.opts.onCall?.(WORK_FEEDBACK_UPDATE_CALL, args, { appId: "a" });
    expect(await old({ project: "p1", outline: OUTLINE, screen: SCREEN })).toEqual({ ok: false, added: 0, gone: 0 });
    expect(await old({ project: "p1", outline: OUTLINE })).toEqual({ ok: true, added: 1, gone: 0 });
    // `screen` without `update` claims nothing.
    const bare = fakeProvide();
    serveWorkFeedback(bare.link, "canvas", { notes: () => null, screen: true });
    expect(bare.served[0]?.opts.features).toBeUndefined();
  });
  it("the consumer sends the screen only to a Canvas that says `screen`; an older one gets the outline alone", async () => {
    const f = fakeConsume({ peer: BOARD, answer: () => ({ ok: true, added: 1, gone: 0 }) });
    expect(await workFeedbackSource(f.link).update("p1", OUTLINE, "canvas", SCREEN)).toEqual({ state: "updated", added: 1, gone: 0 });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} update`, { project: "p1", outline: OUTLINE, screen: SCREEN }]]);
    const old = fakeConsume({ peer: { ...BOARD, version: "1.3.0", features: ["answered", "update", "ask"] }, answer: () => ({ ok: true, added: 1, gone: 0 }) });
    expect(await workFeedbackSource(old.link).update("p1", OUTLINE, "canvas", SCREEN)).toEqual({ state: "updated", added: 1, gone: 0 });
    expect(old.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} update`, { project: "p1", outline: OUTLINE }]]);
    // No screen, an empty one, or one that would not fit: the outline alone.
    const plain = fakeConsume({ peer: BOARD, answer: () => ({ ok: true, added: 0, gone: 0 }) });
    await workFeedbackSource(plain.link).update("p1", OUTLINE, "canvas");
    await workFeedbackSource(plain.link).update("p1", OUTLINE, "canvas", []);
    expect(plain.calls.map((c) => Object.keys(c[1] as object))).toEqual([["project", "outline"], ["project", "outline"]]);
  });
  it("the screen in the session: the screen goes to a Creative that says `screen`, and not to an older one", async () => {
    const SESSION = { appId: "dev.mini.creative", version: "1.4.0", features: ["answered", "update", "ask", "screen"] };
    const f = fakeConsume({ peer: SESSION, answer: () => ({ ok: true, added: 0, gone: 0 }) });
    const source = workFeedbackSource(f.link);
    expect(await source.screens("creative")).toBe(true);
    expect(await source.update("p1", OUTLINE, "creative", SCREEN)).toEqual({ state: "updated", added: 0, gone: 0 });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} update`, { project: "p1", outline: OUTLINE, screen: SCREEN }]]);
    const old = fakeConsume({ peer: { ...SESSION, version: "1.3.0", features: ["answered", "update", "ask"] }, answer: () => ({ ok: true, added: 0, gone: 0 }) });
    expect(await workFeedbackSource(old.link).screens("creative")).toBe(false);
    await workFeedbackSource(old.link).update("p1", OUTLINE, "creative", SCREEN);
    expect(old.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} update`, { project: "p1", outline: OUTLINE }]]);
  });
  it("Creative's manifest and the catalog announce 1.11.0 with answered, update, ask, screen, made, talk, talk-back, talk-live and review-live", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync(new URL("../../../apps/creative/manifest.json", import.meta.url), "utf8"));
    const catalog = JSON.parse(readFileSync(new URL("../../../packages/catalog.json", import.meta.url), "utf8")) as { packageId: string; manifest: unknown }[];
    const entry = catalog.find((a) => a.packageId === manifest.id)?.manifest as typeof manifest;
    for (const m of [manifest, entry]) {
      const p = m.provides.find((x: { id: string }) => x.id === WORK_FEEDBACK_LINKS.creative);
      expect(p).toEqual({ id: WORK_FEEDBACK_LINKS.creative, version: "1.11.0", features: ["answered", "update", "ask", "screen", "made", "talk", "talk-back", "talk-live", "review-live"] });
    }
  });
  it("says whether the board's Canvas takes the page order, without calling anything; an older, absent or silent one does not", async () => {
    const f = fakeConsume({ peer: BOARD });
    expect(await workFeedbackSource(f.link).screens()).toBe(true);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
    expect(f.calls).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ peer: { ...BOARD, version: "1.3.0", features: ["answered", "update", "ask"] } }).link).screens("canvas")).toBe(false);
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).screens()).toBe(false);
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).screens()).toBe(false);
    expect(await workFeedbackSource(null).screens()).toBe(false);
    expect(await workFeedbackSource(f.link).screens("agent" as never)).toBe(false);
  });
});

describe("1.5, the sketch knows its app: the `made` call", () => {
  const MADE = { frame: "ab12:7", project: "p1", name: "Launch tracker" };
  const BOARD = { appId: "dev.mini.canvas", version: "1.5.0", features: ["answered", "update", "ask", "screen", "made"] };

  it("is 1.5 or later, a minor version a 1.0 consumer still takes", () => {
    expect(satisfies(WORK_FEEDBACK_VERSION, "^1.5.0")).toBe(true);
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect([WORK_FEEDBACK_MADE_CALL, WORK_FEEDBACK_MADE_FEATURE]).toEqual(["made", "made"]);
  });
  it("a provider reads exactly { frame, project, name } or with a copy board; the name is one line, trimmed, at most 120", () => {
    expect(parseWorkFeedbackMade(MADE)).toEqual(MADE);
    expect(parseWorkFeedbackMade({ ...MADE, board: "copy-1" })).toEqual({ ...MADE, board: "copy-1" });
    expect(parseWorkFeedbackMade({ ...MADE, name: "  Tally  " })?.name).toBe("Tally");
    expect(parseWorkFeedbackMade({ ...MADE, name: "n".repeat(WORK_MADE_LIMITS.name) })?.name).toHaveLength(WORK_MADE_LIMITS.name);
  });
  it("refuses an unknown key, a bad frame, board or project, a name with a line break, empty or too long; never throws", () => {
    const bad: unknown[] = [
      null, [], "x", {}, { ...MADE, by: "Asha" }, { ...MADE, votes: 3 }, { frame: "ab12:7", project: "p1" }, { ...MADE, frame: "frame-1" },
      { ...MADE, frame: "AB:1" }, { ...MADE, frame: Array.from({ length: 25 }, (_, i) => `a:${i}`).join(",") }, { ...MADE, frame: 7 },
      { ...MADE, board: "../x" }, { ...MADE, board: null }, { ...MADE, board: "" }, { ...MADE, project: "../p" }, { ...MADE, project: 1 },
      { ...MADE, name: "Two\nlines" }, { ...MADE, name: "Tab\there" }, { ...MADE, name: "   " }, { ...MADE, name: "n".repeat(WORK_MADE_LIMITS.name + 1) },
      { ...MADE, name: { t: "x" } },
    ];
    for (const b of bad) expect(parseWorkFeedbackMade(b)).toBeNull();
    const hostile = { get frame() { throw new Error("x"); }, project: "p1", name: "x" };
    expect(() => parseWorkFeedbackMade(hostile)).not.toThrow();
    expect(parseWorkFeedbackMade(hostile)).toBeNull();
  });
  it("a consumer reads made, refused or nothing", () => {
    expect(parseWorkFeedbackMadeAnswer({ ok: true })).toBe("made");
    expect(parseWorkFeedbackMadeAnswer({ ok: false })).toBe("refused");
    for (const b of [null, undefined, { ok: "true" }, true, [], {}]) expect(parseWorkFeedbackMadeAnswer(b)).toBe("absent");
  });
  it("a provider with a made handler says it has the feature and answers { ok } only, from args read strictly", async () => {
    const { link, served } = fakeProvide();
    const seen: unknown[] = [];
    serveWorkFeedback(link, "canvas", { notes: () => null, update: () => ({ added: 0, gone: 0 }), screen: true, made: (m) => { seen.push(m); return m.project === "p1"; } });
    expect(served[0]?.opts.features).toEqual(["update", "screen", WORK_FEEDBACK_MADE_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_MADE_CALL, args, { appId: "a" });
    expect(await call(MADE)).toEqual({ ok: true });
    expect(await call({ ...MADE, project: "p2" })).toEqual({ ok: false });
    expect(await call({ ...MADE, by: "Asha" })).toEqual({ ok: false });
    expect(seen).toEqual([MADE, { ...MADE, project: "p2" }]);
  });
  it("a made that throws or takes too long is not kept; without a handler, no feature and nothing answered, as 1.4 did", async () => {
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "canvas", { notes: () => null, made: () => new Promise<boolean>(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_MADE_CALL, MADE, { appId: "a" })).toEqual({ ok: false });
    const throws = fakeProvide();
    serveWorkFeedback(throws.link, "canvas", { notes: () => null, made: () => { throw new Error("x"); } });
    expect(await throws.served[0]?.opts.onCall?.(WORK_FEEDBACK_MADE_CALL, MADE, { appId: "a" })).toEqual({ ok: false });
    const older = fakeProvide();
    serveWorkFeedback(older.link, "canvas", { notes: () => null, update: () => ({ added: 0, gone: 0 }) });
    expect(older.served[0]?.opts.features).toEqual(["update"]);
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_MADE_CALL, MADE, { appId: "a" })).toBeNull();
  });
  it("the consumer tells only a Canvas that lists `made`, with the args read again; else nothing is called, quietly", async () => {
    const f = fakeConsume({ peer: BOARD, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(f.link).made(MADE)).toBe("made");
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} made`, MADE]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
    const no = fakeConsume({ peer: BOARD, answer: () => ({ ok: false }) });
    expect(await workFeedbackSource(no.link).made({ ...MADE, board: "copy-1" })).toBe("refused");
    expect(no.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} made`, { ...MADE, board: "copy-1" }]]);
    const old = fakeConsume({ peer: { ...BOARD, version: "1.4.0", features: ["answered", "update", "ask", "screen"] }, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(old.link).made(MADE)).toBe("absent");
    expect(old.calls).toEqual([]);
    const bad = fakeConsume({ peer: BOARD, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(bad.link).made({ ...MADE, name: "a\nb" })).toBe("absent");
    expect(bad.opened).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).made(MADE)).toBe("absent");
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).made(MADE)).toBe("absent");
    expect(await workFeedbackSource(null).made(MADE)).toBe("absent");
  });
});

describe("1.5 on Creative, the review follows the sketch into the app: Creative's `made`", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
  const MADE: WorkReviewMade = { sketchKey: KEY, project: "p1", name: "Tally", screen: SCREEN };
  const SESSION = { appId: "dev.mini.creative", version: "1.5.0", features: ["answered", "update", "ask", "screen", "made"] };

  it("a sketch's key is exactly 16 letters and digits", () => {
    expect(parseWorkSketchKey(KEY)).toBe(KEY);
    expect(parseWorkSketchKey("ABCDEFGH12345678")).toBe("ABCDEFGH12345678");
    for (const b of ["", "a1b2c3d4e5f6g7h", "a1b2c3d4e5f6g7h8i", "a1b2c3d4-5f6g7h8", " a1b2c3d4e5f6g7h", 7, null, {}]) expect(parseWorkSketchKey(b)).toBeNull();
  });
  it("a provider reads exactly { sketchKey, project, name } or with a screen, read strictly", () => {
    expect(parseWorkFeedbackReviewMade(MADE)).toEqual(MADE);
    const { screen: _s, ...bare } = MADE;
    expect(parseWorkFeedbackReviewMade(bare)).toEqual(bare);
    expect(parseWorkFeedbackReviewMade({ ...MADE, name: "  Tally  " })?.name).toBe("Tally");
  });
  it("refuses an unknown key, a bad key, project, name or screen, Canvas's args, or args over the call size; never throws", () => {
    const bad: unknown[] = [
      null, [], "x", {}, { ...MADE, by: "Asha" }, { ...MADE, votes: 2 }, { ...MADE, session: "s1" }, { ...MADE, sketchKey: "short" }, { ...MADE, sketchKey: 7 },
      { ...MADE, project: "../p" }, { ...MADE, name: "Two\nlines" }, { ...MADE, name: "" }, { ...MADE, name: "n".repeat(121) },
      { ...MADE, screen: [] }, { ...MADE, screen: [{ k: "image", t: "x" }] }, { ...MADE, screen: [{ k: "button", t: "Add", id: 3 }] }, { ...MADE, screen: "Add" },
      { frame: "ab12:7", project: "p1", name: "Tally" }, { sketchKey: KEY, project: "p1" },
      { ...MADE, screen: Array.from({ length: 40 }, () => ({ k: "button", t: "\"".repeat(60) })) },
    ];
    for (const b of bad) expect(parseWorkFeedbackReviewMade(b)).toBeNull();
    const hostile = { get sketchKey() { throw new Error("x"); }, project: "p1", name: "x" };
    expect(() => parseWorkFeedbackReviewMade(hostile)).not.toThrow();
    expect(parseWorkFeedbackReviewMade(hostile)).toBeNull();
    expect(WORK_REVIEW_MADE_LIMITS.argsChars).toBe(4096);
  });
  it("a consumer fits a long screen into the call, cutting words before it would leave the screen out", () => {
    const long: WorkScreen = Array.from({ length: 40 }, (_, i) => ({ k: "button", t: `${"\"".repeat(50)}${i}` }));
    const fitted = fitWorkReviewMade({ ...MADE, screen: long });
    expect(fitted?.screen?.length).toBe(40);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(4096);
    expect(fitWorkReviewMade({ ...MADE, screen: [] })).toEqual({ sketchKey: KEY, project: "p1", name: "Tally" });
    expect(fitWorkReviewMade({ ...MADE, sketchKey: "bad" })).toBeNull();
  });
  it("a provider with a reviewMade handler says `made`, answers { ok } only, and reads Creative's args, not Canvas's", async () => {
    const { link, served } = fakeProvide();
    const seen: unknown[] = [];
    serveWorkFeedback(link, "creative", { notes: () => null, update: () => ({ added: 0, gone: 0 }), screen: true, reviewMade: (m) => { seen.push(m); return m.project === "p1"; } });
    expect(served[0]?.opts.features).toEqual(["update", "screen", WORK_FEEDBACK_MADE_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_MADE_CALL, args, { appId: "a" });
    expect(await call(MADE)).toEqual({ ok: true });
    expect(await call({ ...MADE, project: "p2" })).toEqual({ ok: false });
    expect(await call({ ...MADE, by: "Asha" })).toEqual({ ok: false });
    expect(await call({ frame: "ab12:7", project: "p1", name: "Tally" })).toEqual({ ok: false });
    expect(seen).toEqual([MADE, { ...MADE, project: "p2" }]);
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "creative", { notes: () => null, reviewMade: () => new Promise<boolean>(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_MADE_CALL, MADE, { appId: "a" })).toEqual({ ok: false });
  });
  it("the consumer tells only a Creative that lists `made`, with the args read again; else nothing is called, quietly", async () => {
    const f = fakeConsume({ peer: SESSION, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(f.link).reviewMade(MADE)).toBe("made");
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} made`, MADE]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.creative} ${WORK_FEEDBACK_RANGE}`]);
    const no = fakeConsume({ peer: SESSION, answer: () => ({ ok: false }) });
    expect(await workFeedbackSource(no.link).reviewMade(MADE)).toBe("refused");
    const old = fakeConsume({ peer: { ...SESSION, version: "1.4.0", features: ["answered", "update", "ask", "screen"] }, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(old.link).reviewMade(MADE)).toBe("absent");
    expect(old.calls).toEqual([]);
    const bad = fakeConsume({ peer: SESSION, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(bad.link).reviewMade({ ...MADE, name: "a\nb" })).toBe("absent");
    expect(bad.opened).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).reviewMade(MADE)).toBe("absent");
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).reviewMade(MADE)).toBe("absent");
    expect(await workFeedbackSource(null).reviewMade(MADE)).toBe("absent");
  });
});

describe("1.6 on Creative, how the talk is going: the `talk` call", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  const SESSION = { appId: "dev.mini.creative", version: "1.6.0", features: ["answered", "update", "ask", "screen", "made", "talk"] };

  it("is 1.6 or later, a minor version a 1.0 consumer still takes", () => {
    expect(satisfies(WORK_FEEDBACK_VERSION, "^1.6.0")).toBe(true);
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect([WORK_FEEDBACK_TALK_CALL, WORK_FEEDBACK_TALK_FEATURE]).toEqual(["talk", "talk"]);
  });
  it("a provider reads exactly { key }, a talk's key; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackTalkAsk({ key: KEY })).toBe(KEY);
    const bad: unknown[] = [
      null, undefined, [], "x", KEY, {}, { key: "short" }, { key: `${KEY}9` }, { key: "a1b2c3d4-5f6g7h8" }, { key: 7 }, { key: KEY, board: "b" },
      { key: KEY, frame: "f:1" }, { key: KEY, project: "p1" }, { talk: KEY },
    ];
    for (const b of bad) expect(parseWorkFeedbackTalkAsk(b)).toBeNull();
    const hostile = { get key() { throw new Error("x"); } };
    expect(() => parseWorkFeedbackTalkAsk(hostile)).not.toThrow();
    expect(parseWorkFeedbackTalkAsk(hostile)).toBeNull();
  });
  it("a consumer reads none, started, or started with whole counts, exactly; anything else is no answer", () => {
    expect(parseWorkFeedbackTalk({ ok: true, started: false })).toEqual({ state: "none" });
    expect(parseWorkFeedbackTalk({ ok: true, started: true })).toEqual({ state: "started" });
    expect(parseWorkFeedbackTalk({ ok: true, started: true, cards: 5, done: 3 })).toEqual({ state: "started", cards: 5, done: 3 });
    expect(parseWorkFeedbackTalk({ ok: true, started: true, cards: 0, done: 0 })).toEqual({ state: "started", cards: 0, done: 0 });
    const bad: unknown[] = [
      null, undefined, true, [], {}, { ok: false }, { ok: "true", started: true }, { ok: true }, { ok: true, started: "yes" },
      { ok: true, started: false, cards: 1, done: 0 }, { ok: true, started: true, cards: 5 }, { ok: true, started: true, done: 1 },
      { ok: true, started: true, cards: 5, done: 6 }, { ok: true, started: true, cards: -1, done: 0 }, { ok: true, started: true, cards: 2.5, done: 1 },
      { ok: true, started: true, cards: WORK_TALK_LIMITS.cards + 1, done: 0 }, { ok: true, started: true, cards: "5", done: "3" },
      { ok: true, started: true, cards: 5, done: 3, text: "Due date" }, { ok: true, started: true, cards: 5, done: 3, people: ["Asha"] },
      { ok: true, started: true, session: "s1" },
    ];
    for (const b of bad) expect(parseWorkFeedbackTalk(b)).toEqual({ state: "absent" });
  });
  it("a provider with a talk handler says `talk` and answers counts only, from a key read strictly", async () => {
    const { link, served } = fakeProvide();
    const seen: string[] = [];
    serveWorkFeedback(link, "creative", {
      notes: () => null,
      talk: (key) => { seen.push(key); return key === KEY ? { started: true, cards: 5, done: 3, text: "leak" } as never : { started: false }; },
    });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, args, { appId: "a" });
    expect(await call({ key: KEY })).toEqual({ ok: true, started: true, cards: 5, done: 3 });
    expect(await call({ key: "ZZZZZZZZZZZZZZZZ" })).toEqual({ ok: true, started: false });
    expect(await call({ key: KEY, project: "p1" })).toEqual({ ok: false });
    expect(seen).toEqual([KEY, "ZZZZZZZZZZZZZZZZ"]);
  });
  it("counts it cannot trust go without counts; a handler that cannot tell, throws or is late answers { ok: false }", async () => {
    const answers: unknown[] = [{ started: true, cards: 2, done: 3 }, { started: true, cards: -1, done: 0 }, { started: true }, null, { started: "yes" }];
    const out: unknown[] = [];
    for (const a of answers) {
      const p = fakeProvide();
      serveWorkFeedback(p.link, "creative", { notes: () => null, talk: () => a as never });
      out.push(await p.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, { key: KEY }, { appId: "a" }));
    }
    expect(out).toEqual([{ ok: true, started: true }, { ok: true, started: true }, { ok: true, started: true }, { ok: false }, { ok: false }]);
    const throws = fakeProvide();
    serveWorkFeedback(throws.link, "creative", { notes: () => null, talk: () => { throw new Error("x"); } });
    expect(await throws.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, { key: KEY }, { appId: "a" })).toEqual({ ok: false });
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "creative", { notes: () => null, talk: () => new Promise(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, { key: KEY }, { appId: "a" })).toEqual({ ok: false });
    const older = fakeProvide();
    serveWorkFeedback(older.link, "creative", { notes: () => null, reviewMade: () => true });
    expect(older.served[0]?.opts.features).toEqual(["made"]);
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, { key: KEY }, { appId: "a" })).toBeNull();
  });
  it("the consumer asks only a Creative that lists `talk`, on Creative's link alone, with the key read again", async () => {
    const f = fakeConsume({ peer: SESSION, answer: () => ({ ok: true, started: true, cards: 4, done: 4 }) });
    expect(await workFeedbackSource(f.link).talk(KEY)).toEqual({ state: "started", cards: 4, done: 4 });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} talk`, { key: KEY }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.creative} ${WORK_FEEDBACK_RANGE}`]);
    const none = fakeConsume({ peer: SESSION, answer: () => ({ ok: true, started: false }) });
    expect(await workFeedbackSource(none.link).talk(KEY)).toEqual({ state: "none" });
    const no = fakeConsume({ peer: SESSION, answer: () => ({ ok: false }) });
    expect(await workFeedbackSource(no.link).talk(KEY)).toEqual({ state: "absent" });
  });
  it("an older Creative, no provider, an error, a timeout, a bad key or no link: no answer, quietly, and nothing called", async () => {
    const absent = { state: "absent" };
    const old = fakeConsume({ peer: { ...SESSION, version: "1.5.0", features: ["answered", "update", "ask", "screen", "made"] }, answer: () => ({ ok: true, started: false }) });
    expect(await workFeedbackSource(old.link).talk(KEY)).toEqual(absent);
    expect(old.calls).toEqual([]);
    const bad = fakeConsume({ peer: SESSION, answer: () => ({ ok: true, started: false }) });
    expect(await workFeedbackSource(bad.link).talk("short")).toEqual(absent);
    expect(bad.opened).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).talk(KEY)).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ peer: SESSION, answer: () => { throw new Error("gone"); } }).link).talk(KEY)).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).talk(KEY)).toEqual(absent);
    expect(await workFeedbackSource(null).talk(KEY)).toEqual(absent);
  });
  it("Canvas's manifest and the catalog say Canvas asks Creative's link, optionally, within ^1.0.0", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync(new URL("../../../apps/canvas/manifest.json", import.meta.url), "utf8"));
    const catalog = JSON.parse(readFileSync(new URL("../../../packages/catalog.json", import.meta.url), "utf8")) as { packageId: string; manifest: unknown }[];
    const entry = catalog.find((a) => a.packageId === manifest.id)?.manifest as typeof manifest;
    for (const m of [manifest, entry]) {
      expect(m.consumes.find((x: { id: string }) => x.id === WORK_FEEDBACK_LINKS.creative)).toEqual({ id: WORK_FEEDBACK_LINKS.creative, range: WORK_FEEDBACK_RANGE, optional: true });
    }
  });
});

describe("1.7 on Canvas, the board knows the session: the `boards` call", () => {
  const BOARD = { appId: "dev.mini.canvas", version: "1.7.0", features: ["answered", "update", "ask", "screen", "made", "boards"] };
  const ONE = { name: "Design team", older: true, back: { go: "f:1,f:2" } };
  const TWO = { name: "Copy of the board", back: { go: "f:9", board: "canvas.copy.abc" } };

  it("is 1.7 or later, a minor version a 1.0 consumer still takes", () => {
    expect(satisfies(WORK_FEEDBACK_VERSION, "^1.8.0")).toBe(true);
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect([WORK_FEEDBACK_BOARDS_CALL, WORK_FEEDBACK_BOARDS_FEATURE]).toEqual(["boards", "boards"]);
  });
  it("a provider reads exactly { session }, a session's id; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackBoardsAsk({ session: "s1" })).toBe("s1");
    expect(parseWorkFeedbackBoardsAsk({ session: "spring-launch.2" })).toBe("spring-launch.2");
    const bad: unknown[] = [
      null, undefined, [], "s1", {}, { session: "" }, { session: "S1" }, { session: "../s1" }, { session: "s".repeat(62) }, { session: 7 },
      { session: "s1", title: "Spring launch" }, { session: "s1", kind: "review" }, { back: { session: "s1" } }, { project: "p1" },
    ];
    for (const b of bad) expect(parseWorkFeedbackBoardsAsk(b)).toBeNull();
    const hostile = { get session() { throw new Error("x"); } };
    expect(() => parseWorkFeedbackBoardsAsk(hostile)).not.toThrow();
    expect(parseWorkFeedbackBoardsAsk(hostile)).toBeNull();
  });
  it("a consumer reads the boards exactly: a name, older when known, a way back in words; anything else is no answer", () => {
    expect(parseWorkFeedbackBoards({ ok: true, boards: [ONE, TWO] })).toEqual({ state: "known", boards: [ONE, TWO] });
    expect(parseWorkFeedbackBoards({ ok: true, boards: [] })).toEqual({ state: "known", boards: [] });
    expect(parseWorkFeedbackBoards({ ok: true, boards: [{ ...ONE, older: false }] })).toEqual({ state: "known", boards: [{ ...ONE, older: false }] });
    const nine = Array.from({ length: WORK_BOARDS_LIMITS.boards + 1 }, () => TWO);
    const bad: unknown[] = [
      null, undefined, true, [], {}, { ok: false }, { ok: true }, { ok: "true", boards: [] }, { ok: true, boards: {} }, { ok: true, boards: nine },
      { ok: true, boards: [ONE], session: "s1" }, { ok: true, boards: [{ ...ONE, people: ["Asha"] }] }, { ok: true, boards: [{ ...ONE, cards: ["Idea"] }] },
      { ok: true, boards: [{ ...ONE, votes: 3 }] }, { ok: true, boards: [{ ...ONE, older: "yes" }] }, { ok: true, boards: [{ ...ONE, name: "" }] },
      { ok: true, boards: [{ ...ONE, name: "Two\nlines" }] }, { ok: true, boards: [{ ...ONE, name: " Padded " }] },
      { ok: true, boards: [{ ...ONE, name: "x".repeat(WORK_BOARDS_LIMITS.name + 1) }] }, { ok: true, boards: [{ name: "Design team" }] },
      { ok: true, boards: [{ ...ONE, back: {} }] }, { ok: true, boards: [{ ...ONE, back: { go: 7 } }] }, { ok: true, boards: [{ ...ONE, back: "f:1" }] },
      { ok: true, boards: [{ ...ONE, back: { go: "x".repeat(WORK_BOARDS_LIMITS.backChars) } }] }, { ok: true, boards: [ONE, null] },
    ];
    for (const b of bad) expect(parseWorkFeedbackBoards(b)).toEqual({ state: "absent" });
    const hostile = { ok: true, get boards() { throw new Error("x"); } };
    expect(parseWorkFeedbackBoards(hostile)).toEqual({ state: "absent" });
  });
  it("a provider with a boards handler says `boards` and answers names, older and ways back only, from a session read strictly", async () => {
    const { link, served } = fakeProvide();
    const seen: [string, number][] = [];
    serveWorkFeedback(link, "canvas", {
      notes: () => null,
      boards: (session, until) => {
        seen.push([session, until]);
        return session === "s1"
          ? [{ ...ONE, cards: ["Idea"], people: ["Asha"] } as never, { name: "  Copy  of\nthe board ", older: "yes" as never, back: TWO.back }, { name: "", back: TWO.back }, { name: "No way back", back: {} }]
          : [];
      },
    }, { now: () => 1000 });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_BOARDS_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARDS_CALL, args, { appId: "dev.mini.creative" });
    expect(await call({ session: "s1" })).toEqual({ ok: true, boards: [ONE, TWO] });
    expect(await call({ session: "s2" })).toEqual({ ok: true, boards: [] });
    expect(await call({ session: "s1", title: "Spring launch" })).toEqual({ ok: false });
    expect(seen).toEqual([["s1", 3000], ["s2", 3000]]);
  });
  it("at most 8 boards go; a handler that cannot tell, throws or is late answers { ok: false }; one without the handler, nothing", async () => {
    const many = fakeProvide();
    serveWorkFeedback(many.link, "canvas", { notes: () => null, boards: () => Array.from({ length: 12 }, (_, i) => ({ name: `Board ${i}`, back: { go: "f:1" } })) });
    const out = await many.served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARDS_CALL, { session: "s1" }, { appId: "a" }) as { boards: unknown[] };
    expect(out.boards).toHaveLength(WORK_BOARDS_LIMITS.boards);
    for (const h of [() => null, () => { throw new Error("x"); }, () => "leak" as never]) {
      const p = fakeProvide();
      serveWorkFeedback(p.link, "canvas", { notes: () => null, boards: h });
      expect(await p.served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARDS_CALL, { session: "s1" }, { appId: "a" })).toEqual({ ok: false });
    }
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "canvas", { notes: () => null, boards: () => new Promise(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARDS_CALL, { session: "s1" }, { appId: "a" })).toEqual({ ok: false });
    const older = fakeProvide();
    serveWorkFeedback(older.link, "canvas", { notes: () => null, made: () => true });
    expect(older.served[0]?.opts.features).toEqual(["made"]);
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARDS_CALL, { session: "s1" }, { appId: "a" })).toBeNull();
  });
  it("the consumer asks only a Canvas that lists `boards`, on Canvas's link alone, with the session id and nothing else", async () => {
    const f = fakeConsume({ peer: BOARD, answer: () => ({ ok: true, boards: [ONE] }) });
    expect(await workFeedbackSource(f.link).boards("s1")).toEqual({ state: "known", boards: [ONE] });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} boards`, { session: "s1" }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
    const none = fakeConsume({ peer: BOARD, answer: () => ({ ok: true, boards: [] }) });
    expect(await workFeedbackSource(none.link).boards("s1")).toEqual({ state: "known", boards: [] });
    const no = fakeConsume({ peer: BOARD, answer: () => ({ ok: false }) });
    expect(await workFeedbackSource(no.link).boards("s1")).toEqual({ state: "absent" });
  });
  it("an older Canvas, no provider, an error, a timeout, a bad session id or no link: no answer, quietly, and nothing called", async () => {
    const absent = { state: "absent" };
    const old = fakeConsume({ peer: { ...BOARD, version: "1.5.0", features: ["answered", "update", "ask", "screen", "made"] }, answer: () => ({ ok: true, boards: [ONE] }) });
    expect(await workFeedbackSource(old.link).boards("s1")).toEqual(absent);
    expect(old.calls).toEqual([]);
    const bad = fakeConsume({ peer: BOARD, answer: () => ({ ok: true, boards: [] }) });
    expect(await workFeedbackSource(bad.link).boards("../s1")).toEqual(absent);
    expect(bad.opened).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ status: "down" }).link).boards("s1")).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ peer: BOARD, answer: () => { throw new Error("gone"); } }).link).boards("s1")).toEqual(absent);
    expect(await workFeedbackSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).boards("s1")).toEqual(absent);
    expect(await workFeedbackSource(null).boards("s1")).toEqual(absent);
  });
  it("Creative's manifest and the catalog say Creative asks Canvas's link, optionally, within ^1.0.0", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync(new URL("../../../apps/creative/manifest.json", import.meta.url), "utf8"));
    const catalog = JSON.parse(readFileSync(new URL("../../../packages/catalog.json", import.meta.url), "utf8")) as { packageId: string; manifest: unknown }[];
    const entry = catalog.find((a) => a.packageId === manifest.id)?.manifest as typeof manifest;
    for (const m of [manifest, entry]) {
      expect(m.consumes.find((x: { id: string }) => x.id === WORK_FEEDBACK_LINKS.canvas)).toEqual({ id: WORK_FEEDBACK_LINKS.canvas, range: WORK_FEEDBACK_RANGE, optional: true });
    }
  });
});

describe("1.8, the talk in Where this app is: `talk-key` on Canvas, `talk` with `back` on Creative", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  const BACK = { session: "s1", title: "Talk: Tally", kind: "review" };
  const BOARD = { appId: "dev.mini.canvas", version: "1.8.0", features: ["answered", "update", "ask", "screen", "made", "boards", "talk-key"] };
  const SESSION = { appId: "dev.mini.creative", version: "1.8.0", features: ["answered", "update", "ask", "screen", "made", "talk", "talk-back"] };

  it("is 1.8 or later, a minor version a 1.0 consumer still takes", () => {
    expect(WORK_FEEDBACK_VERSION).toBe("1.11.0");
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect([WORK_FEEDBACK_TALK_KEY_CALL, WORK_FEEDBACK_TALK_KEY_FEATURE, WORK_FEEDBACK_TALK_BACK_FEATURE]).toEqual(["talk-key", "talk-key", "talk-back"]);
  });
  it("Canvas reads exactly { project }; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackTalkKeyAsk({ project: "prj_tally" })).toBe("prj_tally");
    const bad: unknown[] = [null, undefined, [], "p1", {}, { project: "" }, { project: "../p" }, { project: 7 }, { project: "p1", frame: "f:1" }, { project: "p1", key: KEY }];
    for (const b of bad) expect(parseWorkFeedbackTalkKeyAsk(b)).toBeNull();
    const hostile = { get project() { throw new Error("x"); } };
    expect(() => parseWorkFeedbackTalkKeyAsk(hostile)).not.toThrow();
    expect(parseWorkFeedbackTalkKeyAsk(hostile)).toBeNull();
  });
  it("a consumer reads exactly { ok, key } or { ok } for none; anything else is no answer", () => {
    expect(parseWorkFeedbackTalkKey({ ok: true, key: KEY })).toEqual({ state: "known", key: KEY });
    expect(parseWorkFeedbackTalkKey({ ok: true })).toEqual({ state: "none" });
    const bad: unknown[] = [
      null, undefined, true, [], {}, { ok: false }, { ok: "true" }, { ok: true, key: "short" }, { ok: true, key: 7 }, { ok: true, key: KEY, frame: "f:1" },
      { ok: true, key: KEY, board: "b" }, { ok: true, key: KEY, session: "s1" }, { ok: true, keys: [KEY] },
    ];
    for (const b of bad) expect(parseWorkFeedbackTalkKey(b)).toEqual({ state: "absent" });
  });
  it("Canvas with a talkKey handler says `talk-key` and answers the key alone, or none; a handler that cannot tell or fails answers { ok: false }", async () => {
    const { link, served } = fakeProvide();
    const seen: string[] = [];
    serveWorkFeedback(link, "canvas", { notes: () => null, talkKey: (p) => { seen.push(p); return p === "p1" ? ({ key: KEY, frame: "f:1" } as never) : p === "p2" ? {} : null; } });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_KEY_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_KEY_CALL, args, { appId: "dev.mini.builder" });
    // The handler gave more than a key: refused, never passed on.
    expect(await call({ project: "p1" })).toEqual({ ok: false });
    expect(await call({ project: "p2" })).toEqual({ ok: true });
    expect(await call({ project: "p3" })).toEqual({ ok: false });
    expect(await call({ project: "p1", frame: "f:1" })).toEqual({ ok: false });
    expect(seen).toEqual(["p1", "p2", "p3"]);
    const good = fakeProvide();
    serveWorkFeedback(good.link, "canvas", { notes: () => null, talkKey: () => ({ key: KEY }) });
    expect(await good.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_KEY_CALL, { project: "p1" }, { appId: "a" })).toEqual({ ok: true, key: KEY });
    const badKey = fakeProvide();
    serveWorkFeedback(badKey.link, "canvas", { notes: () => null, talkKey: () => ({ key: "nope" }) });
    expect(await badKey.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_KEY_CALL, { project: "p1" }, { appId: "a" })).toEqual({ ok: false });
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "canvas", { notes: () => null, talkKey: () => new Promise(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_KEY_CALL, { project: "p1" }, { appId: "a" })).toEqual({ ok: false });
    const older = fakeProvide();
    serveWorkFeedback(older.link, "canvas", { notes: () => null, boards: () => [] });
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_KEY_CALL, { project: "p1" }, { appId: "a" })).toBeNull();
  });
  it("`talk` takes exactly { key } or { key, back: true }", () => {
    expect(parseWorkFeedbackTalkArgs({ key: KEY })).toEqual({ key: KEY, back: false });
    expect(parseWorkFeedbackTalkArgs({ key: KEY, back: true })).toEqual({ key: KEY, back: true });
    for (const b of [{ key: KEY, back: false }, { key: KEY, back: "yes" }, { key: KEY, back: true, project: "p1" }, { back: true }]) expect(parseWorkFeedbackTalkArgs(b)).toBeNull();
    // The 1.6 reading stays exactly { key }.
    expect(parseWorkFeedbackTalkAsk({ key: KEY })).toBe(KEY);
  });
  it("Creative with `talk-back` answers the way back only when asked, words only; without the feature, asking for it is refused", async () => {
    const { link, served } = fakeProvide();
    const asked: boolean[] = [];
    serveWorkFeedback(link, "creative", { notes: () => null, talkBack: true, talk: (_k, o) => { asked.push(o.back); return { started: true, cards: 4, done: 1, back: BACK }; } });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_FEATURE, WORK_FEEDBACK_TALK_BACK_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, args, { appId: "a" });
    // A 1.6 asker (Canvas) gets exactly what it got before.
    expect(await call({ key: KEY })).toEqual({ ok: true, started: true, cards: 4, done: 1 });
    expect(await call({ key: KEY, back: true })).toEqual({ ok: true, started: true, cards: 4, done: 1, back: BACK });
    expect(asked).toEqual([false, true]);
    // A way back that is not words only does not go.
    const odd = fakeProvide();
    serveWorkFeedback(odd.link, "creative", { notes: () => null, talkBack: true, talk: () => ({ started: true, back: { session: "s1", by: { id: "u1" } } }) });
    expect(await odd.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, { key: KEY, back: true }, { appId: "a" })).toEqual({ ok: true, started: true });
    const old = fakeProvide();
    serveWorkFeedback(old.link, "creative", { notes: () => null, talk: () => ({ started: true, back: BACK }) });
    expect(old.served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_FEATURE]);
    expect(await old.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, { key: KEY, back: true }, { appId: "a" })).toEqual({ ok: false });
    expect(await old.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_CALL, { key: KEY }, { appId: "a" })).toEqual({ ok: true, started: true });
  });
  it("a consumer reads `back` only when it asked for it, words only", () => {
    expect(parseWorkFeedbackTalk({ ok: true, started: true, back: BACK }, { back: true })).toEqual({ state: "started", back: BACK });
    expect(parseWorkFeedbackTalk({ ok: true, started: true, cards: 4, done: 1, back: BACK }, { back: true })).toEqual({ state: "started", cards: 4, done: 1, back: BACK });
    expect(parseWorkFeedbackTalk({ ok: true, started: true, cards: 4, done: 1 }, { back: true })).toEqual({ state: "started", cards: 4, done: 1 });
    expect(parseWorkFeedbackTalk({ ok: true, started: false }, { back: true })).toEqual({ state: "none" });
    // Not asked: a reply with `back` is no answer, as in 1.6.
    expect(parseWorkFeedbackTalk({ ok: true, started: true, back: BACK })).toEqual({ state: "absent" });
    const bad: unknown[] = [
      { ok: true, started: false, back: BACK }, { ok: true, started: true, back: {} }, { ok: true, started: true, back: "s1" },
      { ok: true, started: true, back: { ...BACK, by: { name: "Asha" } } }, { ok: true, started: true, back: { session: "x".repeat(600) } },
      { ok: true, started: true, back: BACK, people: ["Asha"] },
    ];
    for (const b of bad) expect(parseWorkFeedbackTalk(b, { back: true })).toEqual({ state: "absent" });
  });
  it("the consumer asks Canvas's link for the key and Creative's for the way back, each only where the feature is", async () => {
    const f = fakeConsume({ peer: BOARD, answer: () => ({ ok: true, key: KEY }) });
    expect(await workFeedbackSource(f.link).talkKey("prj_tally")).toEqual({ state: "known", key: KEY });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} talk-key`, { project: "prj_tally" }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
    const older = fakeConsume({ peer: { ...BOARD, version: "1.7.0", features: ["made", "boards"] }, answer: () => ({ ok: true, key: KEY }) });
    expect(await workFeedbackSource(older.link).talkKey("prj_tally")).toEqual({ state: "absent" });
    expect(older.calls).toEqual([]);
    const badProject = fakeConsume({ peer: BOARD });
    expect(await workFeedbackSource(badProject.link).talkKey("../p")).toEqual({ state: "absent" });
    expect(badProject.opened).toEqual([]);
    expect(await workFeedbackSource(null).talkKey("p1")).toEqual({ state: "absent" });

    const c = fakeConsume({ peer: SESSION, answer: (_id, args) => ({ ok: true, started: true, cards: 4, done: 1, ...((args as { back?: boolean }).back ? { back: BACK } : {}) }) });
    expect(await workFeedbackSource(c.link).talk(KEY, { back: true })).toEqual({ state: "started", cards: 4, done: 1, back: BACK });
    expect(c.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} talk`, { key: KEY, back: true }]]);
    // A 1.6 Creative is asked as before, without `back`, and its answer is read as before.
    const six = fakeConsume({ peer: { ...SESSION, version: "1.6.0", features: ["made", "talk"] }, answer: () => ({ ok: true, started: true, cards: 4, done: 1 }) });
    expect(await workFeedbackSource(six.link).talk(KEY, { back: true })).toEqual({ state: "started", cards: 4, done: 1 });
    expect(six.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} talk`, { key: KEY }]]);
  });
});

describe("1.9, the talk finds its board everywhere: `talk-board` on Canvas", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  const BOARD = { name: "Design team", back: { go: "f:1" } };
  const CANVAS = { appId: "dev.mini.canvas", version: "1.9.0", features: ["answered", "update", "ask", "screen", "made", "boards", "talk-key", "talk-board"] };

  it("is 1.9 or later, a minor version a 1.0 consumer still takes, with its own call and feature", () => {
    expect(WORK_FEEDBACK_VERSION).toBe("1.11.0");
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect([WORK_FEEDBACK_TALK_BOARD_CALL, WORK_FEEDBACK_TALK_BOARD_FEATURE]).toEqual(["talk-board", "talk-board"]);
    expect(WORK_FEEDBACK_TALK_BOARD_FEATURE).toMatch(/^[a-z0-9.-]{1,40}$/);
  });
  it("Canvas reads exactly { key }; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackTalkBoardAsk({ key: KEY })).toBe(KEY);
    const bad: unknown[] = [null, undefined, [], KEY, {}, { key: "" }, { key: "short" }, { key: 7 }, { key: KEY, back: true }, { key: KEY, session: "s1" }, { session: "s1" }];
    for (const b of bad) expect(parseWorkFeedbackTalkBoardAsk(b)).toBeNull();
    const hostile = { get key() { throw new Error("x"); } };
    expect(() => parseWorkFeedbackTalkBoardAsk(hostile)).not.toThrow();
    expect(parseWorkFeedbackTalkBoardAsk(hostile)).toBeNull();
  });
  it("a consumer reads exactly { ok, board: { name, back } } or { ok } for none; anything else is no answer", () => {
    expect(parseWorkFeedbackTalkBoard({ ok: true, board: BOARD })).toEqual({ state: "known", board: BOARD });
    expect(parseWorkFeedbackTalkBoard({ ok: true, board: { name: "Copy of the board", back: { go: "f:1", board: "canvas.copy.x" } } }))
      .toEqual({ state: "known", board: { name: "Copy of the board", back: { go: "f:1", board: "canvas.copy.x" } } });
    expect(parseWorkFeedbackTalkBoard({ ok: true })).toEqual({ state: "none" });
    const bad: unknown[] = [
      null, undefined, true, [], {}, { ok: false }, { ok: "true" }, { ok: true, board: null }, { ok: true, board: "Design team" },
      { ok: true, board: { name: "Design team" } }, { ok: true, board: { back: { go: "f:1" } } }, { ok: true, board: { ...BOARD, frame: "Hero" } },
      { ok: true, board: { ...BOARD, cards: 3 } }, { ok: true, board: { name: "", back: { go: "f:1" } } }, { ok: true, board: { name: "Two\nlines", back: { go: "f:1" } } },
      { ok: true, board: { name: "x".repeat(121), back: { go: "f:1" } } }, { ok: true, board: { name: "Design team", back: {} } },
      { ok: true, board: { name: "Design team", back: { go: "f:1", by: { id: "u1" } } } }, { ok: true, board: { name: "Design team", back: { go: "x".repeat(600) } } },
      { ok: true, board: BOARD, key: KEY }, { ok: true, boards: [BOARD] }, { ok: true, board: BOARD, people: ["Asha"] },
    ];
    for (const b of bad) expect(parseWorkFeedbackTalkBoard(b)).toEqual({ state: "absent" });
    const hostile = { ok: true, get board() { throw new Error("x"); } };
    expect(parseWorkFeedbackTalkBoard(hostile)).toEqual({ state: "absent" });
  });
  it("Canvas with a talkBoard handler says `talk-board` and answers the board's name and way back alone, or none; anything more is refused", async () => {
    const { link, served } = fakeProvide();
    const seen: string[] = [];
    serveWorkFeedback(link, "canvas", {
      notes: () => null,
      talkBoard: (k) => { seen.push(k); return k === KEY ? { board: BOARD } : k === "b1b2c3d4e5f6g7h8" ? {} : k === "c1b2c3d4e5f6g7h8" ? ({ board: { ...BOARD, frame: "Hero" } } as never) : null; },
    });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_BOARD_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_BOARD_CALL, args, { appId: "dev.mini.creative" });
    expect(await call({ key: KEY })).toEqual({ ok: true, board: BOARD });
    expect(await call({ key: "b1b2c3d4e5f6g7h8" })).toEqual({ ok: true });
    // The handler gave more than a name and a way back: refused, never passed on.
    expect(await call({ key: "c1b2c3d4e5f6g7h8" })).toEqual({ ok: false });
    expect(await call({ key: "d1b2c3d4e5f6g7h8" })).toEqual({ ok: false });
    expect(await call({ key: KEY, session: "s1" })).toEqual({ ok: false });
    expect(await call({ key: "nope" })).toEqual({ ok: false });
    expect(seen).toEqual([KEY, "b1b2c3d4e5f6g7h8", "c1b2c3d4e5f6g7h8", "d1b2c3d4e5f6g7h8"]);
    // A long name is cut to one line of 120 on the way out, as `boards` cuts it.
    const long = fakeProvide();
    serveWorkFeedback(long.link, "canvas", { notes: () => null, talkBoard: () => ({ board: { name: `  ${"x".repeat(200)}  `, back: { go: "f:1" } } }) });
    const out = await long.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_BOARD_CALL, { key: KEY }, { appId: "a" }) as { ok: true; board: { name: string } };
    expect(out.board.name.length).toBe(120);
    expect(parseWorkFeedbackTalkBoard(out)).toMatchObject({ state: "known" });
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "canvas", { notes: () => null, talkBoard: () => new Promise(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_BOARD_CALL, { key: KEY }, { appId: "a" })).toEqual({ ok: false });
    const failing = fakeProvide();
    serveWorkFeedback(failing.link, "canvas", { notes: () => null, talkBoard: () => { throw new Error("x"); } });
    expect(await failing.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_BOARD_CALL, { key: KEY }, { appId: "a" })).toEqual({ ok: false });
    const older = fakeProvide();
    serveWorkFeedback(older.link, "canvas", { notes: () => null, talkKey: () => ({}) });
    expect(older.served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_KEY_FEATURE]);
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_BOARD_CALL, { key: KEY }, { appId: "a" })).toBeNull();
  });
  it("the consumer asks Canvas's link with the key alone, only where Canvas says `talk-board`", async () => {
    const f = fakeConsume({ peer: CANVAS, answer: () => ({ ok: true, board: BOARD }) });
    expect(await workFeedbackSource(f.link).talkBoard(KEY)).toEqual({ state: "known", board: BOARD });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} talk-board`, { key: KEY }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.canvas} ${WORK_FEEDBACK_RANGE}`]);
    const none = fakeConsume({ peer: CANVAS, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(none.link).talkBoard(KEY)).toEqual({ state: "none" });
    const refused = fakeConsume({ peer: CANVAS, answer: () => ({ ok: false }) });
    expect(await workFeedbackSource(refused.link).talkBoard(KEY)).toEqual({ state: "absent" });
    const older = fakeConsume({ peer: { ...CANVAS, version: "1.8.0", features: ["boards", "talk-key"] }, answer: () => ({ ok: true, board: BOARD }) });
    expect(await workFeedbackSource(older.link).talkBoard(KEY)).toEqual({ state: "absent" });
    expect(older.calls).toEqual([]);
    const badKey = fakeConsume({ peer: CANVAS });
    expect(await workFeedbackSource(badKey.link).talkBoard("../k")).toEqual({ state: "absent" });
    expect(badKey.opened).toEqual([]);
    const down = fakeConsume({ status: "down", peer: CANVAS, answer: () => ({ ok: true, board: BOARD }) });
    expect(await workFeedbackSource(down.link).talkBoard(KEY)).toEqual({ state: "absent" });
    expect(await workFeedbackSource(null).talkBoard(KEY)).toEqual({ state: "absent" });
  });
});

describe("1.10, live across apps: `talk-live` on Creative", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  const CREATIVE = { appId: "dev.mini.creative", version: "1.10.0", features: ["answered", "update", "ask", "screen", "made", "talk", "talk-back", "talk-live"] };

  it("is 1.10, a minor version a 1.0 consumer still takes, with its own call and feature", () => {
    expect(WORK_FEEDBACK_VERSION).toBe("1.11.0");
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect([WORK_FEEDBACK_TALK_LIVE_CALL, WORK_FEEDBACK_TALK_LIVE_FEATURE]).toEqual(["talk-live", "talk-live"]);
    expect(WORK_FEEDBACK_TALK_LIVE_FEATURE).toMatch(/^[a-z0-9.-]{1,40}$/);
    expect(WORK_TALK_LIVE_LIMITS.here).toBe(999);
  });
  it("Creative reads exactly { key }; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackTalkLiveAsk({ key: KEY })).toBe(KEY);
    const bad: unknown[] = [null, undefined, [], KEY, {}, { key: "" }, { key: "short" }, { key: 7 }, { key: KEY, back: true }, { key: KEY, live: true }, { key: KEY, session: "s1" }, { session: "s1" }];
    for (const b of bad) expect(parseWorkFeedbackTalkLiveAsk(b)).toBeNull();
    const hostile = { get key() { throw new Error("x"); } };
    expect(() => parseWorkFeedbackTalkLiveAsk(hostile)).not.toThrow();
    expect(parseWorkFeedbackTalkLiveAsk(hostile)).toBeNull();
  });
  it("a provider's count is rounded and kept within 0 and 999; anything but a finite number is no count", () => {
    expect([0, 1, 3, 2.4, 2.5, -1, -0.4, 999, 1000, 1e9].map(workTalkLiveCount)).toEqual([0, 1, 3, 2, 3, 0, 0, 999, 999, 999]);
    for (const b of [Number.NaN, Number.POSITIVE_INFINITY, "3", null, undefined, true, [3], { n: 3 }]) expect(workTalkLiveCount(b)).toBeNull();
  });
  it("a consumer reads exactly { ok, here } with a whole number from 0 to 999, or { ok } for unseen; anything else is no answer", () => {
    expect(parseWorkFeedbackTalkLive({ ok: true, here: 3 })).toEqual({ state: "known", here: 3 });
    expect(parseWorkFeedbackTalkLive({ ok: true, here: 0 })).toEqual({ state: "known", here: 0 });
    expect(parseWorkFeedbackTalkLive({ ok: true, here: 999 })).toEqual({ state: "known", here: 999 });
    expect(parseWorkFeedbackTalkLive({ ok: true })).toEqual({ state: "unseen" });
    const bad: unknown[] = [
      null, undefined, true, [], {}, { ok: false }, { ok: false, here: 2 }, { ok: "true", here: 2 }, { ok: true, here: -1 }, { ok: true, here: 1000 },
      { ok: true, here: 2.5 }, { ok: true, here: "2" }, { ok: true, here: null }, { ok: true, here: Number.NaN }, { ok: true, here: 2, hues: [3] },
      { ok: true, here: 2, people: ["Asha"] }, { ok: true, count: 2 }, { ok: true, here: 2, key: KEY }, { ok: true, here: [2] },
    ];
    for (const b of bad) expect(parseWorkFeedbackTalkLive(b)).toEqual({ state: "absent" });
    const hostile = { ok: true, get here() { throw new Error("x"); } };
    expect(parseWorkFeedbackTalkLive(hostile)).toEqual({ state: "absent" });
  });
  it("only a confirmed count of one or more says anyone is there; nothing ever says nobody is", () => {
    expect(workTalkLiveHere({ state: "known", here: 3 })).toBe(3);
    expect(workTalkLiveHere({ state: "known", here: 1 })).toBe(1);
    expect(workTalkLiveHere({ state: "known", here: 0 })).toBeNull();
    expect(workTalkLiveHere({ state: "unseen" })).toBeNull();
    expect(workTalkLiveHere({ state: "absent" })).toBeNull();
    expect(workTalkLiveHere(null)).toBeNull();
    expect(workTalkLiveHere(undefined)).toBeNull();
  });
  it("Creative with a talkLive handler says `talk-live` and answers a count alone, or unseen; anything more is refused", async () => {
    const { link, served } = fakeProvide();
    const seen: string[] = [];
    serveWorkFeedback(link, "creative", {
      notes: () => null,
      talkLive: (k) => {
        seen.push(k);
        if (k === KEY) return { here: 3 };
        if (k === "b1b2c3d4e5f6g7h8") return {};
        if (k === "c1b2c3d4e5f6g7h8") return { here: 3, people: ["Asha"] } as never;
        if (k === "e1b2c3d4e5f6g7h8") return { here: 1234.6 };
        if (k === "f1b2c3d4e5f6g7h8") return { here: "3" } as never;
        return null;
      },
    });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_LIVE_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_LIVE_CALL, args, { appId: "dev.mini.canvas" });
    expect(await call({ key: KEY })).toEqual({ ok: true, here: 3 });
    expect(await call({ key: "b1b2c3d4e5f6g7h8" })).toEqual({ ok: true });
    // The handler gave more than a count: refused, never passed on.
    expect(await call({ key: "c1b2c3d4e5f6g7h8" })).toEqual({ ok: false });
    expect(await call({ key: "d1b2c3d4e5f6g7h8" })).toEqual({ ok: false });
    // A count past the limit goes as the limit, whole.
    expect(await call({ key: "e1b2c3d4e5f6g7h8" })).toEqual({ ok: true, here: 999 });
    expect(await call({ key: "f1b2c3d4e5f6g7h8" })).toEqual({ ok: false });
    expect(await call({ key: KEY, back: true })).toEqual({ ok: false });
    expect(await call({ key: "nope" })).toEqual({ ok: false });
    expect(seen).toEqual([KEY, "b1b2c3d4e5f6g7h8", "c1b2c3d4e5f6g7h8", "d1b2c3d4e5f6g7h8", "e1b2c3d4e5f6g7h8", "f1b2c3d4e5f6g7h8"]);
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "creative", { notes: () => null, talkLive: () => new Promise(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_LIVE_CALL, { key: KEY }, { appId: "a" })).toEqual({ ok: false });
    const failing = fakeProvide();
    serveWorkFeedback(failing.link, "creative", { notes: () => null, talkLive: () => { throw new Error("x"); } });
    expect(await failing.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_LIVE_CALL, { key: KEY }, { appId: "a" })).toEqual({ ok: false });
    // A Creative without the handler does not say the feature, and the call is not served.
    const older = fakeProvide();
    serveWorkFeedback(older.link, "creative", { notes: () => null, talk: () => ({ started: false }), talkBack: true });
    expect(older.served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_FEATURE, WORK_FEEDBACK_TALK_BACK_FEATURE]);
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_LIVE_CALL, { key: KEY }, { appId: "a" })).toBeNull();
  });
  it("the consumer asks Creative's link with the key alone, only where Creative says `talk-live`", async () => {
    const f = fakeConsume({ peer: CREATIVE, answer: () => ({ ok: true, here: 2 }) });
    expect(await workFeedbackSource(f.link).talkLive(KEY)).toEqual({ state: "known", here: 2 });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} talk-live`, { key: KEY }]]);
    expect(f.opened).toEqual([`${WORK_FEEDBACK_LINKS.creative} ${WORK_FEEDBACK_RANGE}`]);
    const unseen = fakeConsume({ peer: CREATIVE, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(unseen.link).talkLive(KEY)).toEqual({ state: "unseen" });
    const refused = fakeConsume({ peer: CREATIVE, answer: () => ({ ok: false }) });
    expect(await workFeedbackSource(refused.link).talkLive(KEY)).toEqual({ state: "absent" });
    const older = fakeConsume({ peer: { ...CREATIVE, version: "1.9.0", features: ["talk", "talk-back"] }, answer: () => ({ ok: true, here: 2 }) });
    expect(await workFeedbackSource(older.link).talkLive(KEY)).toEqual({ state: "absent" });
    expect(older.calls).toEqual([]);
    const badKey = fakeConsume({ peer: CREATIVE });
    expect(await workFeedbackSource(badKey.link).talkLive("../k")).toEqual({ state: "absent" });
    expect(badKey.opened).toEqual([]);
    const down = fakeConsume({ status: "down", peer: CREATIVE, answer: () => ({ ok: true, here: 2 }) });
    expect(await workFeedbackSource(down.link).talkLive(KEY)).toEqual({ state: "absent" });
    expect(await workFeedbackSource(null).talkLive(KEY)).toEqual({ state: "absent" });
    // `talk` is asked as before: the live count never rides on it.
    const talk = fakeConsume({ peer: CREATIVE, answer: () => ({ ok: true, started: true }) });
    await workFeedbackSource(talk.link).talk(KEY, { back: true });
    expect(talk.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} talk`, { key: KEY, back: true }]]);
  });
});

describe("1.11, live in the review too: `review-live` on Creative", () => {
  const SKETCH = "s1k2e3t4c5h6k7e8";
  const CREATIVE = {
    appId: "dev.mini.creative", version: "1.11.0", features: ["answered", "update", "ask", "screen", "made", "talk", "talk-back", "talk-live", "review-live"],
  };

  it("is 1.11, a minor version a 1.0 consumer still takes, with its own call and feature", () => {
    expect(WORK_FEEDBACK_VERSION).toBe("1.11.0");
    expect(satisfies(WORK_FEEDBACK_VERSION, WORK_FEEDBACK_RANGE)).toBe(true);
    expect([WORK_FEEDBACK_REVIEW_LIVE_CALL, WORK_FEEDBACK_REVIEW_LIVE_FEATURE]).toEqual(["review-live", "review-live"]);
    expect(WORK_FEEDBACK_REVIEW_LIVE_FEATURE).toMatch(/^[a-z0-9.-]{1,40}$/);
  });
  it("Creative reads exactly { sketch } or { sketch, session }; anything else is nothing, and nothing throws", () => {
    expect(parseWorkFeedbackReviewLiveAsk({ sketch: SKETCH })).toEqual({ sketch: SKETCH });
    expect(parseWorkFeedbackReviewLiveAsk({ sketch: SKETCH, session: "s1" })).toEqual({ sketch: SKETCH, session: "s1" });
    const bad: unknown[] = [
      null, undefined, [], SKETCH, {}, { sketch: "" }, { sketch: "short" }, { sketch: 7 }, { key: SKETCH }, { sketchKey: SKETCH }, { sketch: SKETCH, key: SKETCH },
      { sketch: SKETCH, session: "" }, { sketch: SKETCH, session: "../s" }, { sketch: SKETCH, session: "S1" }, { sketch: SKETCH, session: 3 },
      { sketch: SKETCH, session: "s1", back: true }, { session: "s1" }, { sketch: SKETCH, project: "p1" },
    ];
    for (const b of bad) expect(parseWorkFeedbackReviewLiveAsk(b)).toBeNull();
    const hostile = { get sketch() { throw new Error("x"); } };
    expect(() => parseWorkFeedbackReviewLiveAsk(hostile)).not.toThrow();
    expect(parseWorkFeedbackReviewLiveAsk(hostile)).toBeNull();
  });
  it("Creative with a reviewLive handler says `review-live` and answers as `talk-live` does: a count alone, or unseen", async () => {
    const { link, served } = fakeProvide();
    const seen: unknown[] = [];
    serveWorkFeedback(link, "creative", {
      notes: () => null,
      talkLive: () => ({ here: 9 }),
      reviewLive: (a) => {
        seen.push(a);
        if (a.session === "other") return {};
        if (a.sketch === SKETCH) return { here: 2 };
        if (a.sketch === "b1b2c3d4e5f6g7h8") return { here: 2, people: ["Asha"] } as never;
        if (a.sketch === "c1b2c3d4e5f6g7h8") return { here: 4000 };
        return null;
      },
    });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_LIVE_FEATURE, WORK_FEEDBACK_REVIEW_LIVE_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_REVIEW_LIVE_CALL, args, { appId: "dev.mini.canvas" });
    expect(await call({ sketch: SKETCH })).toEqual({ ok: true, here: 2 });
    expect(await call({ sketch: SKETCH, session: "s1" })).toEqual({ ok: true, here: 2 });
    expect(await call({ sketch: SKETCH, session: "other" })).toEqual({ ok: true });
    // The handler gave more than a count: refused, never passed on.
    expect(await call({ sketch: "b1b2c3d4e5f6g7h8" })).toEqual({ ok: false });
    expect(await call({ sketch: "c1b2c3d4e5f6g7h8" })).toEqual({ ok: true, here: 999 });
    expect(await call({ sketch: "d1b2c3d4e5f6g7h8" })).toEqual({ ok: false });
    // The talk's shape is not the review's: refused before the handler.
    expect(await call({ key: SKETCH })).toEqual({ ok: false });
    expect(await call({ sketch: SKETCH, session: "s1", here: 3 })).toEqual({ ok: false });
    expect(seen).toEqual([
      { sketch: SKETCH }, { sketch: SKETCH, session: "s1" }, { sketch: SKETCH, session: "other" }, { sketch: "b1b2c3d4e5f6g7h8" },
      { sketch: "c1b2c3d4e5f6g7h8" }, { sketch: "d1b2c3d4e5f6g7h8" },
    ]);
    // `talk-live` still answers its own key, and never a sketch.
    expect(await served[0]?.opts.onCall?.(WORK_FEEDBACK_TALK_LIVE_CALL, { sketch: SKETCH }, { appId: "a" })).toEqual({ ok: false });
    const slow = fakeProvide();
    serveWorkFeedback(slow.link, "creative", { notes: () => null, reviewLive: () => new Promise(() => {}) }, { deadlineMs: 5 });
    expect(await slow.served[0]?.opts.onCall?.(WORK_FEEDBACK_REVIEW_LIVE_CALL, { sketch: SKETCH }, { appId: "a" })).toEqual({ ok: false });
    const failing = fakeProvide();
    serveWorkFeedback(failing.link, "creative", { notes: () => null, reviewLive: () => { throw new Error("x"); } });
    expect(await failing.served[0]?.opts.onCall?.(WORK_FEEDBACK_REVIEW_LIVE_CALL, { sketch: SKETCH }, { appId: "a" })).toEqual({ ok: false });
    // A 1.10 Creative (talk-live only) neither says the feature nor serves the call.
    const older = fakeProvide();
    serveWorkFeedback(older.link, "creative", { notes: () => null, talkLive: () => ({ here: 1 }) });
    expect(older.served[0]?.opts.features).toEqual([WORK_FEEDBACK_TALK_LIVE_FEATURE]);
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_REVIEW_LIVE_CALL, { sketch: SKETCH }, { appId: "a" })).toBeNull();
  });
  it("the consumer asks Creative's link with the sketch's key, and the session only when given, only where Creative says `review-live`", async () => {
    const f = fakeConsume({ peer: CREATIVE, answer: () => ({ ok: true, here: 3 }) });
    const source = workFeedbackSource(f.link);
    expect(await source.reviewLive(SKETCH)).toEqual({ state: "known", here: 3 });
    expect(await source.reviewLive(SKETCH, "s1")).toEqual({ state: "known", here: 3 });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.creative} review-live`, { sketch: SKETCH }], [`${WORK_FEEDBACK_LINKS.creative} review-live`, { sketch: SKETCH, session: "s1" }]]);
    const unseen = fakeConsume({ peer: CREATIVE, answer: () => ({ ok: true }) });
    expect(await workFeedbackSource(unseen.link).reviewLive(SKETCH)).toEqual({ state: "unseen" });
    const more = fakeConsume({ peer: CREATIVE, answer: () => ({ ok: true, here: 3, people: ["Asha"] }) });
    expect(await workFeedbackSource(more.link).reviewLive(SKETCH)).toEqual({ state: "absent" });
    const older = fakeConsume({ peer: { ...CREATIVE, version: "1.10.0", features: ["talk", "talk-back", "talk-live"] }, answer: () => ({ ok: true, here: 2 }) });
    expect(await workFeedbackSource(older.link).reviewLive(SKETCH)).toEqual({ state: "absent" });
    expect(older.calls).toEqual([]);
    const bad = fakeConsume({ peer: CREATIVE });
    expect(await workFeedbackSource(bad.link).reviewLive("../k")).toEqual({ state: "absent" });
    expect(await workFeedbackSource(bad.link).reviewLive(SKETCH, "../s")).toEqual({ state: "absent" });
    expect(await workFeedbackSource(bad.link).reviewLive(SKETCH, 3 as never)).toEqual({ state: "absent" });
    expect(bad.opened).toEqual([]);
    const down = fakeConsume({ status: "down", peer: CREATIVE, answer: () => ({ ok: true, here: 2 }) });
    expect(await workFeedbackSource(down.link).reviewLive(SKETCH)).toEqual({ state: "absent" });
    expect(await workFeedbackSource(null).reviewLive(SKETCH)).toEqual({ state: "absent" });
  });
});

describe("1.8 on Canvas, the board comes back: the `board` call", () => {
  const BOARD = { appId: "dev.mini.canvas", version: "1.8.0", features: ["answered", "update", "ask", "screen", "made", "boards", "board"] };
  const A = { id: "n0123456789abcdef", text: "Free trial for teams", lane: "Ideas", at: 2000 };
  const B = { id: "n00000000ffffffff", text: "Pricing page", lane: "Shortlist", at: 1000 };

  it("names the call and the feature, and reads its args as `boards` does", () => {
    expect([WORK_FEEDBACK_BOARD_CALL, WORK_FEEDBACK_BOARD_FEATURE]).toEqual(["board", "board"]);
    expect(parseWorkFeedbackBoardAsk({ session: "s1" })).toBe("s1");
    for (const b of [null, {}, { session: "../s1" }, { session: "s1", lane: "Ideas" }]) expect(parseWorkFeedbackBoardAsk(b)).toBeNull();
  });
  it("a consumer reads the notes exactly: an id, one line of words, a frame's name and a time; anything else is no answer", () => {
    expect(parseWorkFeedbackBoardNotes({ ok: true, notes: [A, B] })).toEqual({ state: "known", notes: [A, B] });
    expect(parseWorkFeedbackBoardNotes({ ok: true, notes: [] })).toEqual({ state: "known", notes: [] });
    const many = Array.from({ length: WORK_BOARD_NOTES_LIMITS.notes + 1 }, () => B);
    const bad: unknown[] = [
      null, [], {}, { ok: false }, { ok: true }, { ok: true, notes: {} }, { ok: true, notes: many }, { ok: true, notes: [A], session: "s1" },
      { ok: true, notes: [{ ...A, author: "Asha" }] }, { ok: true, notes: [{ ...A, votes: 2 }] }, { ok: true, notes: [{ ...A, id: "f:1/x" }] },
      { ok: true, notes: [{ ...A, text: "" }] }, { ok: true, notes: [{ ...A, text: "Two\nlines" }] }, { ok: true, notes: [{ ...A, lane: " Ideas" }] },
      { ok: true, notes: [{ ...A, text: "x".repeat(WORK_BOARD_NOTES_LIMITS.text + 1) }] }, { ok: true, notes: [{ ...A, at: -1 }] },
      { ok: true, notes: [{ ...A, at: "now" }] }, { ok: true, notes: [{ id: A.id, text: A.text, lane: A.lane }] }, { ok: true, notes: [A, null] },
    ];
    for (const b of bad) expect(parseWorkFeedbackBoardNotes(b)).toEqual({ state: "absent" });
    expect(parseWorkFeedbackBoardNotes({ ok: true, get notes() { throw new Error("x"); } })).toEqual({ state: "absent" });
  });
  it("a provider with a board handler says `board`, cuts each note to one line, puts the newest first and keeps only what fits", async () => {
    const { link, served } = fakeProvide();
    const seen: string[] = [];
    serveWorkFeedback(link, "canvas", {
      notes: () => null,
      board: (session) => {
        seen.push(session);
        return session === "s1"
          ? [{ ...B, author: "Asha" } as never, { ...A, text: "  Free trial\nfor teams " }, { ...A, id: "bad id" }, { ...A, text: "" }]
          : [];
      },
    });
    expect(served[0]?.opts.features).toEqual([WORK_FEEDBACK_BOARD_FEATURE]);
    const call = (args: unknown) => served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARD_CALL, args, { appId: "dev.mini.creative" });
    expect(await call({ session: "s1" })).toEqual({ ok: true, notes: [A, B] });
    expect(await call({ session: "s2" })).toEqual({ ok: true, notes: [] });
    expect(await call({ session: "s1", extra: 1 })).toEqual({ ok: false });
    expect(seen).toEqual(["s1", "s2"]);
    const big = fakeProvide();
    serveWorkFeedback(big.link, "canvas", { notes: () => null, board: () => Array.from({ length: 200 }, (_, i) => ({ id: `n${i}`, text: "w".repeat(400), lane: "Ideas", at: i })) });
    const out = await big.served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARD_CALL, { session: "s1" }, { appId: "a" }) as { notes: { at: number }[] };
    expect(out.notes.length).toBeGreaterThan(5);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(8192);
    expect(out.notes[0]?.at).toBe(199);
    expect(parseWorkFeedbackBoardNotes(out).state).toBe("known");
    for (const h of [() => null, () => { throw new Error("x"); }]) {
      const p = fakeProvide();
      serveWorkFeedback(p.link, "canvas", { notes: () => null, board: h });
      expect(await p.served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARD_CALL, { session: "s1" }, { appId: "a" })).toEqual({ ok: false });
    }
    const older = fakeProvide();
    serveWorkFeedback(older.link, "canvas", { notes: () => null, boards: () => [] });
    expect(await older.served[0]?.opts.onCall?.(WORK_FEEDBACK_BOARD_CALL, { session: "s1" }, { appId: "a" })).toBeNull();
  });
  it("the consumer asks only a Canvas that lists `board`, with the session id alone; anything else is no answer", async () => {
    const f = fakeConsume({ peer: BOARD, answer: () => ({ ok: true, notes: [A] }) });
    expect(await workFeedbackSource(f.link).boardNotes("s1")).toEqual({ state: "known", notes: [A] });
    expect(f.calls).toEqual([[`${WORK_FEEDBACK_LINKS.canvas} board`, { session: "s1" }]]);
    const old = fakeConsume({ peer: { ...BOARD, version: "1.7.0", features: ["boards"] }, answer: () => ({ ok: true, notes: [A] }) });
    expect(await workFeedbackSource(old.link).boardNotes("s1")).toEqual({ state: "absent" });
    expect(old.calls).toEqual([]);
    const bad = fakeConsume({ peer: BOARD });
    expect(await workFeedbackSource(bad.link).boardNotes("../s1")).toEqual({ state: "absent" });
    expect(bad.opened).toEqual([]);
    expect(await workFeedbackSource(fakeConsume({ peer: BOARD, answer: () => { throw new Error("x"); } }).link).boardNotes("s1")).toEqual({ state: "absent" });
    expect(await workFeedbackSource(null).boardNotes("s1")).toEqual({ state: "absent" });
  });
});
