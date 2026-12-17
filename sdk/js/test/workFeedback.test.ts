// `work.feedback` v1 (docs/design/trail.md "Feedback comes home"): the parsers, the provider helper and the consumer source. The
// link itself is faked here; ui/shell/src/state/workFeedbackMixed.test.ts runs the real broker.
import { describe, expect, it, vi } from "vitest";
import type { LinkConsumer, LinkStatus, MiniLink, ProvideOptions } from "../src/link";
import { satisfies } from "../src/semver";
import {
  feedbackNoteId, fitFeedback, parseWorkFeedback, parseWorkFeedbackAnswer, parseWorkFeedbackAnswered, parseWorkFeedbackAsk, serveWorkFeedback,
  WORK_FEEDBACK_ANSWER_CALL, WORK_FEEDBACK_ANSWER_FEATURE, WORK_FEEDBACK_CALL, WORK_FEEDBACK_LIMITS, WORK_FEEDBACK_LINKS, WORK_FEEDBACK_RANGE,
  WORK_FEEDBACK_VERSION, workFeedbackSource,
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
    expect(WORK_FEEDBACK_VERSION).toBe("1.1.0");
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

function fakeConsume(o: { status?: LinkStatus["state"]; answer?: (id: string, args: unknown) => unknown; silent?: boolean } = {}) {
  const opened: string[] = [], closed: string[] = [], calls: [string, unknown][] = [];
  const link: Pick<MiniLink, "consume"> = {
    consume: (id, opts) => {
      opened.push(`${id} ${opts.range}`);
      let status: LinkStatus = { link: id, state: "down", reason: "no_provider" };
      const subs = new Set<(s: LinkStatus) => void>();
      if (!o.silent) setTimeout(() => { status = { link: id, state: o.status ?? "up" }; for (const f of subs) f(status); }, 0);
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
