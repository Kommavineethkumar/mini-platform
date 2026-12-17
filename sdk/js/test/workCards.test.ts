// `work.cards` v1 (docs/design/trail.md "New cards from the session"): the parsers, the limits, the provider helper and the
// consumer source. The link itself is faked here; ui/shell/src/state/workCardsMixed.test.ts runs the real broker.
import { describe, expect, it } from "vitest";
import type { LinkConsumer, LinkStatus, MiniLink, ProvideOptions } from "../src/link";
import { LINK_LIMITS } from "../src/link";
import { satisfies } from "../src/semver";
import {
  fitWorkCards, parseWorkCards, parseWorkCardsAsk, serveWorkCards, WORK_CARDS_CALL, WORK_CARDS_LIMITS, WORK_CARDS_LINK, WORK_CARDS_RANGE, WORK_CARDS_VERSION,
  workCardId, workCardsSource, workCardWords,
} from "../src/workCards";

const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };
const card = (i: number, o: Record<string, unknown> = {}) => ({ id: `c${i}`, text: `Card ${i}`, ...o });

describe("parseWorkCardsAsk: what Creative reads", () => {
  it("takes exactly { back } with a plain object, within the call size", () => {
    expect(parseWorkCardsAsk({ back: BACK })).toEqual(BACK);
    for (const bad of [null, 3, "x", {}, { back: null }, { back: [1] }, { back: "s1" }, { back: BACK, extra: 1 }, { back: { session: "x".repeat(LINK_LIMITS.callArgsChars) } }]) {
      expect(parseWorkCardsAsk(bad)).toBeNull();
    }
  });
});

describe("parseWorkCards: what Canvas trusts", () => {
  it("keeps lane titles and card words; drops names, votes, reactions and anything else a card carries", () => {
    const out = parseWorkCards({
      lanes: [{ title: "  Ideas ", cards: [card(1, { by: { id: "u1", name: "Asha" }, votes: 4, voters: ["Asha"], reactions: { love: 2 } }), card(2, { text: "Two\n\n\n\nlines\u0007 here" })], extra: 1 }],
      at: 12.6, people: ["Asha"],
    });
    expect(out).toEqual({ lanes: [{ title: "Ideas", cards: [{ id: "c1", text: "Card 1" }, { id: "c2", text: "Two\n\nlines here" }] }], at: 13 });
    expect(JSON.stringify(out)).not.toMatch(/Asha|u1|votes|love/);
  });
  it("cuts words to size and leaves out a card with no words", () => {
    const out = parseWorkCards({ lanes: [{ title: "t".repeat(300), cards: [card(1, { text: "x".repeat(900) }), card(2, { text: "   " })] }], at: 1 });
    expect(out?.lanes[0]?.title).toHaveLength(WORK_CARDS_LIMITS.title);
    expect(out?.lanes[0]?.cards).toHaveLength(1);
    expect(out?.lanes[0]?.cards[0]?.text).toHaveLength(WORK_CARDS_LIMITS.text);
  });
  it("refuses what it cannot trust, and never throws", () => {
    const lanes = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `L${i}`, cards: [] }));
    const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => card(from + i, { text: "x" }));
    const bad: unknown[] = [
      null, undefined, 3, "x", [], {}, { lanes: [] }, { lanes: [], at: -1 }, { lanes: [], at: Number.NaN }, { lanes: {}, at: 1 },
      { lanes: lanes(WORK_CARDS_LIMITS.lanes + 1), at: 1 },
      { lanes: [{ title: "A", cards: many(WORK_CARDS_LIMITS.cards + 1) }], at: 1 },
      { lanes: [0, 1, 2, 3].map((l) => ({ title: `L${l}`, cards: many(40, l * 40) })), at: 1 },
      { lanes: [{ title: "A", cards: [card(1), card(1)] }], at: 1 },
      { lanes: [{ title: "A", cards: [card(1)] }, { title: "B", cards: [card(1)] }], at: 1 },
      { lanes: [{ title: "A", cards: [] }, { title: " A ", cards: [] }], at: 1 },
      { lanes: [{ title: "", cards: [] }], at: 1 },
      { lanes: [{ title: "A", cards: [{ id: "bad id", text: "x" }] }], at: 1 },
      { lanes: [{ title: "A", cards: [{ id: "c1", text: 4 }] }], at: 1 },
      { lanes: [{ title: "A", cards: [{ id: "c".repeat(41), text: "x" }] }], at: 1 },
      { lanes: [{ title: "A", cards: [card(1, { text: "x".repeat(LINK_LIMITS.stateChars) })] }], at: 1 },
    ];
    for (const b of bad) expect(() => parseWorkCards(b)).not.toThrow();
    for (const b of bad) expect(parseWorkCards(b)).toBeNull();
    const hostile = { get lanes() { throw new Error("boom"); }, at: 1 };
    expect(parseWorkCards(hostile)).toBeNull();
    expect(parseWorkCards({ lanes: [], at: 0 })).toEqual({ lanes: [], at: 0 });
  });
});

describe("fitWorkCards: what Creative sends at most", () => {
  it("keeps each lane's newest 40 in the order written, the newest 150 in all, and one lane per title", () => {
    const lane = (title: string, n: number, base: number) => ({ title, cards: Array.from({ length: n }, (_, i) => ({ id: `${title}${i}`, text: `w${i}`, at: base + i })) });
    const out = fitWorkCards([lane("A", 50, 0), lane("B", 45, 1000), lane("C", 45, 2000), lane("D", 45, 3000), { title: "A", cards: [{ id: "dup", text: "x" }] }], 7);
    expect(out.lanes.map((l) => l.title)).toEqual(["A", "B", "C", "D"]);
    expect(out.lanes.reduce((n, l) => n + l.cards.length, 0)).toBe(WORK_CARDS_LIMITS.total);
    for (const l of out.lanes) expect(l.cards.length).toBeLessThanOrEqual(WORK_CARDS_LIMITS.cards);
    // The oldest lane gives way first; each lane keeps its newest, in the order they were written.
    expect(out.lanes[0]?.cards.length).toBe(30);
    expect(out.lanes[0]?.cards[0]?.id).toBe("A20");
    expect(out.lanes[3]?.cards.at(-1)?.id).toBe("D44");
    expect(out.at).toBe(7);
    expect(parseWorkCards(out)).toEqual(out);
  });
  it("stays within the link's size by leaving out the oldest cards, and drops cards with no words or a bad id", () => {
    const cards = Array.from({ length: 40 }, (_, i) => ({ id: `k${i}`, text: `${i} ${"y".repeat(480)}`, at: i }));
    const out = fitWorkCards([{ title: "Ideas", cards: [...cards, { id: "e", text: "  " }, { id: "bad id", text: "x" }] }], 1);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(WORK_CARDS_LIMITS.answerChars);
    const kept = out.lanes[0]?.cards ?? [];
    expect(kept.length).toBeGreaterThan(5);
    expect(kept.at(-1)?.id).toBe("k39");
    expect(kept.every((c) => c.text.length <= WORK_CARDS_LIMITS.text)).toBe(true);
    expect(parseWorkCards(out)).toEqual(out);
  });
  it("words keep their line breaks, as a sticky does", () => {
    expect(workCardWords(" a\r\nb\n\n\n\nc \u0000 d ")).toBe("a\nb\n\nc d");
  });
});

describe("workCardId", () => {
  it("is stable, opaque and tells cards apart", () => {
    const a = workCardId("creative", "s1", "card-entry-1");
    expect(a).toMatch(/^c[0-9a-f]{16}$/);
    expect(workCardId("creative", "s1", "card-entry-1")).toBe(a);
    expect(workCardId("creative", "s1", "card-entry-2")).not.toBe(a);
    expect(workCardId("creative", "s2", "card-entry-1")).not.toBe(a);
    expect(a).not.toContain("card-entry");
  });
});

function fakeProvide() {
  let opts: ProvideOptions | undefined, id = "", closed = false;
  const link: Pick<MiniLink, "provide"> = { provide: (i, o) => { id = i; opts = o; return { publish() {}, signal() {}, close: () => { closed = true; } }; } };
  return { link, get id() { return id; }, get opts() { return opts; }, get closed() { return closed; }, call: (name: string, args: unknown) => opts?.onCall?.(name, args, { appId: "dev.mini.canvas" }) };
}

describe("serveWorkCards: the provider side", () => {
  it("serves its own link and answers `cards` with what the provider reads, strictly", async () => {
    const p = fakeProvide();
    const seen: unknown[] = [];
    const served = serveWorkCards(p.link, (back) => { seen.push(back); return { lanes: [{ title: "Ideas", cards: [card(1, { by: "Asha" })] }], at: 5 }; });
    expect(p.id).toBe(WORK_CARDS_LINK);
    expect(p.opts?.version).toBe(WORK_CARDS_VERSION);
    expect(satisfies(WORK_CARDS_VERSION, WORK_CARDS_RANGE)).toBe(true);
    expect(await p.call(WORK_CARDS_CALL, { back: BACK })).toEqual({ lanes: [{ title: "Ideas", cards: [{ id: "c1", text: "Card 1" }] }], at: 5 });
    expect(seen).toEqual([BACK]);
    // Another call, bad args, or a provider that throws: nothing.
    expect(await p.call("notes", { back: BACK })).toBeNull();
    expect(await p.call(WORK_CARDS_CALL, { back: BACK, more: 1 })).toBeNull();
    expect(await p.call(WORK_CARDS_CALL, null)).toBeNull();
    served.close();
    expect(p.closed).toBe(true);
    const q = fakeProvide();
    serveWorkCards(q.link, () => { throw new Error("gone"); });
    expect(await q.call(WORK_CARDS_CALL, { back: BACK })).toBeNull();
  });
  it("a slow read answers with the last answer for the same way back, and keeps the new one for the next call", async () => {
    const p = fakeProvide();
    let n = 0;
    serveWorkCards(p.link, () => new Promise((r) => setTimeout(() => r({ lanes: [{ title: "Ideas", cards: [card(++n)] }], at: n }), 30)), { deadlineMs: 5 });
    expect(await p.call(WORK_CARDS_CALL, { back: BACK })).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(await p.call(WORK_CARDS_CALL, { back: BACK })).toEqual({ lanes: [{ title: "Ideas", cards: [{ id: "c1", text: "Card 1" }] }], at: 1 });
    expect(await p.call(WORK_CARDS_CALL, { back: { ...BACK, session: "s2" } })).toBeNull();
  });
});

function fakeConsume(o: { status?: LinkStatus["state"]; answer?: (args: unknown) => unknown; silent?: boolean; upNow?: boolean } = {}) {
  const opened: string[] = [], closed: string[] = [], calls: unknown[] = [];
  const link: Pick<MiniLink, "consume"> = {
    consume: (id, opts) => {
      opened.push(`${id} ${opts.range}`);
      let status: LinkStatus = o.upNow ? { link: id, state: "up" } : { link: id, state: "down", reason: "no_provider" };
      const subs = new Set<(s: LinkStatus) => void>();
      if (!o.silent && !o.upNow) setTimeout(() => { status = { link: id, state: o.status ?? "up" }; for (const f of subs) f(status); }, 0);
      return {
        get status() { return status; },
        on: ((ev: string, fn: (s: LinkStatus) => void) => { if (ev === "status") subs.add(fn); return () => { subs.delete(fn); }; }) as unknown as LinkConsumer["on"],
        call: async (name: string, args: unknown) => { calls.push([name, args]); return o.answer ? o.answer(args) : null; },
        close: () => { closed.push(id); },
      } as LinkConsumer;
    },
  };
  return { link, opened, closed, calls };
}

describe("workCardsSource: the consumer side", () => {
  it("opens the link once, asks with the way back and reads the answer strictly", async () => {
    const f = fakeConsume({ answer: () => ({ lanes: [{ title: "Ideas", cards: [card(1, { votes: 3 })] }], at: 9 }) });
    const s = workCardsSource(f.link);
    expect(await s.ask(BACK)).toEqual({ lanes: [{ title: "Ideas", cards: [{ id: "c1", text: "Card 1" }] }], at: 9 });
    expect(f.opened).toEqual([`${WORK_CARDS_LINK} ${WORK_CARDS_RANGE}`]);
    expect(f.calls).toEqual([[WORK_CARDS_CALL, { back: BACK }]]);
    await s.ask(BACK);
    expect(f.opened).toHaveLength(1);
    s.rest();
    expect(f.closed).toEqual([WORK_CARDS_LINK]);
    // A link already up answers without waiting for a status.
    const up = fakeConsume({ upNow: true, answer: () => ({ lanes: [], at: 1 }) });
    expect(await workCardsSource(up.link, { timeoutMs: 100_000 }).ask(BACK)).toEqual({ lanes: [], at: 1 });
  });
  it("no provider, an error, a timeout, a bad answer, a way back too big or a host without links is nothing, quietly", async () => {
    expect(await workCardsSource(fakeConsume({ status: "down" }).link).ask(BACK)).toBeNull();
    expect(await workCardsSource(fakeConsume({ answer: () => { throw new Error("gone"); } }).link).ask(BACK)).toBeNull();
    expect(await workCardsSource(fakeConsume({ answer: () => ({ nope: 1 }) }).link).ask(BACK)).toBeNull();
    expect(await workCardsSource(fakeConsume({ silent: true }).link, { timeoutMs: 5 }).ask(BACK)).toBeNull();
    expect(await workCardsSource(null).ask(BACK)).toBeNull();
    const f = fakeConsume();
    expect(await workCardsSource(f.link).ask({ session: "x".repeat(LINK_LIMITS.callArgsChars) })).toBeNull();
    expect(f.opened).toEqual([]);
  });
});
