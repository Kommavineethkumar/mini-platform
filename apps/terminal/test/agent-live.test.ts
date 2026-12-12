// The terminal's side of the agent bar and the chat view (live.ts): a message is typed and Enter follows a moment later,
// and a turn's text is read from where it was marked. The xterm constructor is bypassed, as in reattach.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SUBMIT_DELAY_MS } from "../src/agentBar";
import { LiveSession } from "../src/live";

interface Line { text: string; isWrapped?: boolean }
function setup(opts: { lines?: Line[]; type?: "normal" | "alternate"; bracketed?: boolean; rows?: number } = {}) {
  const sent: string[] = [];
  const lines = opts.lines ?? [];
  const marks: { line: number; isDisposed: boolean; dispose(): void }[] = [];
  const buffer = {
    type: opts.type ?? "normal",
    get length() { return lines.length; },
    getLine: (i: number) => { const l = lines[i]; return l ? { isWrapped: !!l.isWrapped, translateToString: () => l.text } : undefined; },
  };
  const term = {
    rows: opts.rows ?? 2, modes: { bracketedPasteMode: !!opts.bracketed }, buffer: { active: buffer },
    registerMarker: () => { const m = { line: lines.length, isDisposed: false, dispose() { m.isDisposed = true; } }; marks.push(m); return m; },
  };
  const conn = { send: (d: string) => { sent.push(d); return true; } };
  const onActivity = vi.fn();
  const session = Object.create(LiveSession.prototype) as LiveSession & Record<string, unknown>;
  Object.assign(session, { term, conn, o: { hooks: { onActivity } }, id: "7", ended: false, offline: false, disposed: false, sent: 0, turnMark: null });
  return { session, sent, lines, marks, onActivity };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("types the message, then presses Enter a moment later", () => {
  const t = setup();
  expect(t.session.sendMessage("run the tests")).toBe(true);
  expect(t.sent).toEqual(["run the tests"]);
  vi.advanceTimersByTime(SUBMIT_DELAY_MS);
  expect(t.sent).toEqual(["run the tests", "\r"]);
  expect(t.onActivity).toHaveBeenCalledWith("7");
});

it("sends several lines as one bracketed paste when the program asked for that mode", () => {
  const t = setup({ bracketed: true });
  t.session.sendMessage("one\ntwo");
  vi.advanceTimersByTime(SUBMIT_DELAY_MS);
  expect(t.sent).toEqual(["\x1b[200~one\ntwo\x1b[201~", "\r"]);
});

it("sends nothing to a session that ended, and no Enter to a connection that was replaced", () => {
  const ended = setup();
  ended.session.ended = true;
  expect(ended.session.sendMessage("hello")).toBe(false);
  expect(ended.sent).toEqual([]);
  expect(setup().session.sendMessage("   ")).toBe(false);
  const t = setup();
  t.session.sendMessage("hello");
  t.session.conn = { send: () => { throw new Error("the new connection must not get the Enter"); } } as never;
  vi.advanceTimersByTime(SUBMIT_DELAY_MS);
  expect(t.sent).toEqual(["hello"]);
});

it("reads what was printed since the turn was marked, joining wrapped lines", () => {
  const t = setup({ lines: [{ text: "$ claude" }, { text: "before" }] });
  t.session.markTurn();
  t.lines.push({ text: "a long line that " }, { text: "wrapped", isWrapped: true }, { text: "done" });
  expect(t.session.turnText()).toBe("a long line that wrapped\ndone");
  // Marking again lets go of the earlier mark.
  t.session.markTurn();
  expect(t.marks[0]?.isDisposed).toBe(true);
  expect(t.session.turnText()).toBe("");
});

it("falls back to the last screenfuls without a mark, and to the screen of a full-screen program", () => {
  const lines = Array.from({ length: 10 }, (_, i) => ({ text: `line ${i}` }));
  expect(setup({ lines, rows: 2 }).session.turnText()).toBe("line 6\nline 7\nline 8\nline 9");
  const full = setup({ lines: [{ text: "top" }, { text: "bottom" }], type: "alternate", rows: 2 });
  full.session.markTurn();
  expect(full.marks).toEqual([]);
  expect(full.session.turnText()).toBe("top\nbottom");
});
