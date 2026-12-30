import { afterEach, describe, expect, it, vi } from "vitest";
import { createPageTurns, TURN_WAIT_MS } from "./pageTurns";

const late = () => new Error("late");
/** Questions that stay open until told otherwise. */
function pages() {
  const turn = createPageTurns(late);
  const asked: string[] = [];
  const open = new Map<string, () => void>();
  const ask = (page: string, name: string) => turn(page, () => { asked.push(name); return new Promise<string>((r) => { open.set(name, () => r(name)); }); });
  return { ask, asked, answer: (name: string) => open.get(name)?.() };
}
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe("questions to pages", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("asks a page that hangs two things at a time, and the other pages at once", async () => {
    const p = pages();
    for (const name of ["a1", "a2", "a3", "a4"]) void p.ask("a", name);
    void p.ask("b", "b1");
    await settle();
    expect(p.asked).toEqual(["a1", "a2", "b1"]);
    p.answer("a1");
    await settle();
    expect(p.asked).toEqual(["a1", "a2", "b1", "a3"]);
  });

  it("never has more than four on their way, however many pages hang", async () => {
    const p = pages();
    for (const page of ["a", "b", "c", "d"]) for (const n of [1, 2]) void p.ask(page, `${page}${n}`);
    await settle();
    expect(p.asked).toEqual(["a1", "a2", "b1", "b2"]);
    p.answer("a2");
    await settle();
    expect(p.asked.slice(4)).toEqual(["c1"]);
  });

  it("gives up a question that never got its turn, and goes on after one that failed", async () => {
    vi.useFakeTimers();
    const p = pages();
    void p.ask("a", "a1"); void p.ask("a", "a2");
    const third = expect(p.ask("a", "a3")).rejects.toThrow("late");
    await vi.advanceTimersByTimeAsync(TURN_WAIT_MS);
    await third;
    p.answer("a1");
    const turn = createPageTurns(late, 1);
    await expect(turn("a", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    await expect(turn("a", async () => "yes")).resolves.toBe("yes");
    expect(p.asked).toEqual(["a1", "a2"]);
  });
});
