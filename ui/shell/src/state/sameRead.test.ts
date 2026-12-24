// Reads of one thing at one moment are one request, and never an answer from before a change.
import { afterEach, expect, it, vi } from "vitest";
import { readAnew, sameRead, shared } from "./sameRead";

afterEach(readAnew);
const later = () => { const out: ((v: string) => void)[] = [], read = vi.fn(() => new Promise<string>((r) => { out.push(r); })); return { out, read }; };

it("shares a read that is under way or just came in, and asks again a moment later", async () => {
  vi.useFakeTimers(); shared.afterMs = 250;
  const { out, read } = later(), a = sameRead("k", read), b = sameRead("k", read);
  expect(read).toHaveBeenCalledTimes(1);
  out[0]("one"); expect(await Promise.all([a, b])).toEqual(["one", "one"]);
  expect(await sameRead("k", read)).toBe("one"); vi.advanceTimersByTime(250);
  const c = sameRead("k", read); out[1]("two"); expect(await c).toBe("two"); vi.useRealTimers(); shared.afterMs = 0;
});
it("keeps two things apart", () => { const { read } = later(); void sameRead("a", read); void sameRead("b", read); expect(read).toHaveBeenCalledTimes(2); });
it("after a write asks anew, and the older read does not take the new one's place", async () => {
  const { out, read } = later(), old = sameRead("k", read); readAnew();
  const next = sameRead("k", read); out[0]("before"); expect(await old).toBe("before");
  const also = sameRead("k", read); expect(read).toHaveBeenCalledTimes(2);
  out[1]("after"); expect(await Promise.all([next, also])).toEqual(["after", "after"]);
});
it("a read that fails fails for all who asked, and the next one is a new try", async () => {
  const read = vi.fn(() => Promise.reject(new Error("down")));
  expect((await Promise.allSettled([sameRead("k", read), sameRead("k", read)])).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  await sameRead("k", read).catch(() => {}); expect(read).toHaveBeenCalledTimes(2);
});
