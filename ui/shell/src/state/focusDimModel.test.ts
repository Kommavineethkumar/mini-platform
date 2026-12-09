// Focus dims the world (Labs), the pure rules: the one dial (20 to 90, 62 by default), the saved choices, which pane stays lit and
// which go dim, how a notice, a request and an inbox row pass a block (held, or a soft dot for what waits for you), reading the
// Focus app's island line, and the digest's words.
import { describe, expect, it } from "vitest";
import {
  addFocusEntry, chipLabel, chipText, clampScrim, DEFAULT_PREFS, digestHeadline, dimmedIds, dotCount, FOCUS_MAX, focusAppTimer, focusEntryAction,
  focusNoticeVerdict, heldCount, inboxOutcome, parsePrefs, pickLit, requestEntry, SCRIM_DEFAULT, type FocusEntry,
} from "./focusDimModel";
import { ANSWER_WINDOW_MS } from "./quietHourModel";

const e = (id: string, outcome: FocusEntry["outcome"], over: Partial<FocusEntry> = {}): FocusEntry => ({ id, kind: "notice", outcome, from: "Mini", text: id, at: 0, ...over });

describe("the dial", () => {
  it("keeps the scrim between 20 and 90, 62 when it cannot read it", () => {
    expect(SCRIM_DEFAULT).toBe(62);
    expect(clampScrim(5)).toBe(20);
    expect(clampScrim(140)).toBe(90);
    expect(clampScrim(44.6)).toBe(45);
    expect(clampScrim("70")).toBe(70);
    expect(clampScrim("")).toBe(62);
    expect(clampScrim(Number.NaN)).toBe(62);
    expect(clampScrim(undefined)).toBe(62);
  });

  it("reads saved choices, falling back field by field", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("not json")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(JSON.stringify({ scrim: 99, onePaneLit: true, minutes: 50, followFocusApp: false }))).toEqual({ scrim: 90, onePaneLit: true, minutes: 50, followFocusApp: false });
    expect(parsePrefs({ minutes: 7, onePaneLit: "yes" })).toEqual({ ...DEFAULT_PREFS, minutes: 25, onePaneLit: false });
  });
});

describe("the lit pane", () => {
  const items = [
    { id: "a", appId: "dev.mini.notes", slot: "pane" as const },
    { id: "f", appId: "dev.mini.focus", slot: "pane" as const },
    { id: "d", appId: "dev.mini.terminal", slot: "dock" as const },
  ];
  it("keeps the one asked for, else the focused pane", () => {
    expect(pickLit(items, "d", "a")).toBe("d");
    expect(pickLit(items, "gone", "a")).toBe("a");
    expect(pickLit(items, null, null)).toBe("a");
    expect(pickLit([], null, null)).toBeNull();
  });
  it("lights the pane beside the Focus app when its Start was just pressed", () => {
    expect(pickLit(items, null, "f", "dev.mini.focus")).toBe("a");
    expect(pickLit(items.slice(1, 2), null, "f", "dev.mini.focus")).toBe("f");
  });
  it("dims every other pane, and nothing when the lit pane has closed", () => {
    expect([...dimmedIds(items, "a")]).toEqual(["f", "d"]);
    expect(dimmedIds(items, "gone").size).toBe(0);
    expect(dimmedIds(items, null).size).toBe(0);
  });
});

describe("what passes a block", () => {
  it("holds a notice unless it answers your own click (Quiet hour's rule)", () => {
    expect(focusNoticeVerdict(null, 1000)).toEqual({ outcome: "held" });
    expect(focusNoticeVerdict(1000, 1000 + ANSWER_WINDOW_MS - 1)).toMatchObject({ outcome: "through" });
    expect(focusNoticeVerdict(1000, 1000 + ANSWER_WINDOW_MS + 1)).toEqual({ outcome: "held" });
  });

  it("makes every request a soft dot, never held silently and never answered", () => {
    expect(requestEntry({ id: "q1", summary: "Pick a venue", kind: "question" }, "Agent", 5)).toMatchObject({ id: "rq1", kind: "request", outcome: "dot", requestId: "q1", why: "A question waiting for your answer." });
    expect(requestEntry({ id: "a1", summary: "Send invite", kind: "action" }, "Agent", 5).why).toBe("An approval waiting for you.");
  });

  it("lets a mention or a review through as a dot and holds the rest of the inbox", () => {
    expect(inboxOutcome({ kind: "message" })).toMatchObject({ kind: "mention", outcome: "dot" });
    expect(inboxOutcome({ kind: "task" })).toMatchObject({ kind: "mention", outcome: "dot" });
    expect(inboxOutcome({ kind: "review_requested" })).toMatchObject({ kind: "approval", outcome: "dot" });
    expect(inboxOutcome({ kind: "task_assigned" })).toEqual({ kind: "inbox", outcome: "held" });
    expect(inboxOutcome({ kind: "task_work" })).toEqual({ kind: "inbox", outcome: "held" });
  });

  it("keeps the newest entries, once each", () => {
    let r = addFocusEntry([], e("x", "held"), 0);
    r = addFocusEntry(r.list, e("x", "held"), r.dropped);
    expect(r.list).toHaveLength(1);
    let list: FocusEntry[] = [];
    let dropped = 0;
    for (let i = 0; i < FOCUS_MAX + 3; i++) ({ list, dropped } = addFocusEntry(list, e(`n${i}`, "held"), dropped));
    expect(list).toHaveLength(FOCUS_MAX);
    expect(dropped).toBe(3);
    expect(list[0]?.id).toBe("n3");
  });
});

describe("the Focus app's island line", () => {
  it("reads running minutes and a pause, and nothing else", () => {
    expect(focusAppTimer("Focus · 25m left")).toEqual({ state: "running", minutes: 25 });
    expect(focusAppTimer("Focus · paused")).toEqual({ state: "paused" });
    expect(focusAppTimer("Focus block complete")).toBeNull();
    expect(focusAppTimer("Focus · 0m left")).toBeNull();
    expect(focusAppTimer("Focus · 999m left")).toBeNull();
    expect(focusAppTimer(undefined)).toBeNull();
  });
});

describe("the digest's words", () => {
  const base = { startedAt: 0, endedAt: 25 * 60_000, requestState: {} as Record<string, never> };
  it("says when nothing waited", () => {
    expect(digestHeadline({ ...base, entries: [] })).toBe("25 minutes focused. Nothing waited, so nothing was held.");
  });
  it("counts what waited and what was held, and says nothing was answered", () => {
    const entries = [e("r1", "dot", { kind: "request", requestId: "1" }), e("m", "dot", { kind: "mention" }), e("n1", "held"), e("n2", "held"), e("t", "through")];
    expect(digestHeadline({ ...base, entries, requestState: { "1": "waiting" } })).toBe("25 minutes focused. 2 things waited for you, and 2 notices were held. 1 request is still waiting for your answer; nothing was answered for you.");
    expect(dotCount(entries)).toBe(2);
    expect(heldCount(entries)).toBe(2);
  });
  it("offers a held notice's action only while it would still have been good", () => {
    const run = () => {};
    expect(focusEntryAction({ action: "Undo", onAction: run, actionUntil: 100 }, 50)).toEqual({ live: true });
    expect(focusEntryAction({ action: "Undo", onAction: run, actionUntil: 100 }, 150)).toEqual({ live: false, why: "Undo ran out during the block." });
    expect(focusEntryAction({}, 0)).toBeNull();
  });
  it("words the chip, with the soft dot in its accessible name", () => {
    const at = (t: number) => `t${t}`;
    expect(chipText({ endsAt: 5 }, 0, at)).toBe("Focus · t5");
    expect(chipText({ endsAt: 5 }, 3, at)).toBe("Focus · t5 · 3 held");
    expect(chipText({ endsAt: null }, 1, at)).toBe("Focus · paused · 1 held");
    expect(chipLabel(1, 0)).toBe("End focus block now. 1 notice held so far.");
    expect(chipLabel(0, 2)).toBe("End focus block now. 0 notices held so far. 2 things are waiting for you.");
  });
});
