// Several people writing in one text at once: nobody's words are lost (src/mergeWords.ts, src/sharedWords.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeWords, moveCaret } from "../src/mergeWords";
import { Overtaken, SharedWords, WRITE_AFTER_MS } from "../src/sharedWords";

describe("two versions of one text", () => {
  it("keeps what each changed in another place", () => {
    expect(mergeWords("Bring the chairs.\nBook a room.", "Bring ten chairs.\nBook a room.", "Bring the chairs.\nBook a big room.")).toBe("Bring ten chairs.\nBook a big room.");
    expect(mergeWords("one two three", "zero one two three", "one two three four")).toBe("zero one two three four");
  });
  it("keeps both where they changed the same words, and one when they wrote the same", () => {
    expect(mergeWords("Meet at noon", "Meet at three", "Meet at four")).toBe("Meet at four three");
    expect(mergeWords("", "Bring water", "Bring snacks").split(" ")).toEqual(expect.arrayContaining(["Bring", "water", "snacks"]));
    expect(mergeWords("a", "a b", "a b")).toBe("a b");
    expect(mergeWords("Start", "Start\nmine", "Start\ntheirs")).toBe("Start\ntheirs\nmine");
  });
  it("never lets words someone just changed go because another person took them out", () => {
    expect(mergeWords("Ask Priya today", "Ask  today", "Ask Priyanka today")).toContain("Priyanka");
    expect(mergeWords("Ask Priya", "", "Ask Priya")).toBe("");
    expect(mergeWords("Ask Priya", "", "Ask Priya and Ben")).toContain("Ben");
  });
  it("keeps every word either wrote, whatever they did at once", () => {
    let seed = 7;
    const r = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let round = 0; round < 200; round++) {
      const base = Array.from({ length: r(12) }, (_, i) => `w${i}`);
      const edit = (who: string) => { const l = [...base]; for (let i = 0; i < 3; i++) { const at = r(l.length + 1); if (r(3) === 0) l.splice(at, 1); else l.splice(at, 0, `${who}${round}x${i}`); } return l; };
      const a = edit("a"), b = edit("b"), both = mergeWords(base.join(" "), a.join(" "), b.join(" "));
      for (const w of [...a, ...b]) if (!/^w/.test(w)) expect(both).toContain(w);
    }
  });
  it("reads a long note quickly", () => {
    const base = Array.from({ length: 1500 }, (_, i) => `word${i % 90}`).join(" "), t0 = performance.now();
    expect(mergeWords(base, `Start ${base}`, `${base} end`)).toBe(`Start ${base} end`);
    expect(performance.now() - t0).toBeLessThan(400);
  });
  it("leaves the caret beside the words it stood beside", () => {
    expect(moveCaret("Hello there", "Oh, Hello there", 5)).toBe(9);
    expect(moveCaret("one two four", "one three four", 13)).toBe(14);
    expect(moveCaret("abc def", "abc def", 4)).toBe(4);
  });
});

/** A room of one text that several people write in, each a little behind the others. */
function shared() {
  let text = "", seq = 0;
  const all: SharedWords[] = [];
  const person = () => {
    let seen = { text, seq };
    const w: SharedWords = new SharedWords({
      read: () => ({ text: seen.text, pending: false }),
      write: async (t) => {
        await new Promise((r) => setTimeout(r, 30));
        if (seen.seq !== seq) { seen = { text, seq }; throw new Overtaken(); }
        text = t; seq++;
        seen = { text, seq };
        setTimeout(() => { for (const o of all) o.heard(); }, 20);
        return { pending: false };
      },
      changed: () => {}, failed: (e) => { throw e; },
    });
    const hear = w.heard.bind(w);
    w.heard = () => { seen = { text, seq }; hear(); };
    all.push(w);
    return w;
  };
  return { person, now: () => text };
}

describe("writing at the same time", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("puts two people's words in one note, and each sees the other's", async () => {
    const r = shared(), ann = r.person(), ben = r.person();
    ann.type("Bring water"); ben.type("Book the hall");
    await vi.advanceTimersByTimeAsync(3000);
    for (const w of ["Bring", "water", "Book", "hall"]) expect(r.now()).toContain(w);
    expect(ann.text).toBe(r.now());
    expect(ben.text).toBe(r.now());
    expect(ann.unsaved || ben.unsaved).toBe(false);
  });
  it("loses nothing while both keep typing", async () => {
    const r = shared(), ann = r.person(), ben = r.person();
    for (let i = 0; i < 12; i++) {
      ann.type(`ann${i} ${ann.text}`);
      await vi.advanceTimersByTimeAsync(170);
      ben.type(`${ben.text} ben${i}`);
      await vi.advanceTimersByTimeAsync(WRITE_AFTER_MS + 40 * (i % 3));
    }
    await vi.advanceTimersByTimeAsync(4000);
    for (let i = 0; i < 12; i++) { expect(r.now()).toContain(`ann${i}`); expect(r.now()).toContain(`ben${i}`); }
    expect(ann.text).toBe(ben.text);
  });
  it("keeps typed words when they cannot be stored, and says so", async () => {
    let fail = true;
    const told: unknown[] = [];
    let held = "";
    const w = new SharedWords({ read: () => ({ text: held, pending: false }), write: async (t) => { if (fail) throw new Error("no"); held = t; return { pending: false }; }, changed: () => {}, failed: (e) => told.push(e) });
    w.type("Keep me");
    await vi.advanceTimersByTimeAsync(600);
    expect([w.state, w.text, w.unsaved, told.length]).toEqual(["failed", "Keep me", true, 1]);
    fail = false;
    await w.flush();
    expect([w.state, held, w.unsaved]).toEqual(["saved", "Keep me", false]);
  });
  it("joins what waited offline with what others wrote meanwhile", async () => {
    let held = "Agenda", pending = false;
    const w = new SharedWords({ read: () => ({ text: held, pending }), write: async (t) => { held = t; return { pending }; }, changed: () => {}, failed: () => {} });
    pending = true;
    w.type("Agenda\nmine 1");
    await vi.advanceTimersByTimeAsync(600);
    w.type("Agenda\nmine 1\nmine 2");
    await vi.advanceTimersByTimeAsync(600);
    expect(w.state).toBe("offline");
    pending = false; held = "Agenda\ntheirs";
    w.refused(held);
    await vi.advanceTimersByTimeAsync(600);
    expect(held).toBe("Agenda\ntheirs\nmine 1\nmine 2");
    expect(w.state).toBe("saved");
  });
});
