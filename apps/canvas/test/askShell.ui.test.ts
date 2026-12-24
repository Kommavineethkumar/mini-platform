// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_WAIT_MS, askShell } from "../src/askShell";

/** A frame in a shell: what it posts up, and what it hears. */
function frame() {
  const sent: Record<string, unknown>[] = [], heard = new Set<(e: unknown) => void>(), parent = { postMessage: (m: Record<string, unknown>) => { sent.push(m); } };
  const win = { parent, addEventListener: (_t: string, f: (e: unknown) => void) => heard.add(f), removeEventListener: (_t: string, f: (e: unknown) => void) => heard.delete(f) };
  return { win: win as unknown as Window, sent, heard, say: (data: unknown, source: unknown = parent) => { for (const f of [...heard]) f({ data, source }); } };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("the way to Mini", () => {
  it("posts the answer and takes only the shell's word for it", async () => {
    const f = frame(), out = askShell(f.win).answer("req_1", { choiceId: "a" });
    expect(f.sent[0]).toMatchObject({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "a" });
    const re = f.sent[0].id;
    f.say({ mini: 1, type: "question.answer.result", re, ok: true }, {}); // another window
    f.say({ mini: 1, type: "question.answer.result", re: "other", ok: true });
    expect(f.heard.size).toBe(1);
    f.say({ mini: 1, type: "question.answer.result", re, ok: false, error: "No." });
    expect(await out).toEqual({ ok: false, error: "No." });
    expect(f.heard.size).toBe(0);
  });
  it("does not wait for ever, and says so outside Mini", async () => {
    const f = frame(), out = askShell(f.win).answer("req_1", { text: " x " });
    expect(f.sent[0]).toMatchObject({ text: "x" });
    vi.advanceTimersByTime(ANSWER_WAIT_MS);
    expect(await out).toMatchObject({ ok: false });
    const alone = {} as { parent?: unknown }; Object.assign(alone, { parent: alone, addEventListener() {}, removeEventListener() {} });
    expect(await askShell(alone as unknown as Window).answer("r", { choiceId: "a" })).toMatchObject({ ok: false });
  });
  it("only opens an approval", () => {
    const f = frame(); askShell(f.win).review("req_9");
    expect(f.sent).toEqual([{ mini: 1, type: "request.review", requestId: "req_9" }]);
  });
});
