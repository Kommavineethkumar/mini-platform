// The data receipt's pure model: the registry, amounts, totals, the receipt as text and when the day's note is due.
import { describe, expect, it } from "vitest";
import { amountText, canForget, createReceiptRegistry, localDay, noteDue, receiptText, startOfDay, todayText, totals, whereText, type ReceiptLine } from "./receipt";

const line = (o: Partial<ReceiptLine> & { id: string }): ReceiptLine => ({ label: o.id, where: "On this Mac", keepsFor: "for 7 days", ...o });
const ctx = { now: new Date(2026, 11, 3, 23, 10).getTime(), device: "this Mac" };

describe("registry", () => {
  it("reads every source in order, leaves out empty ones and names the ones that failed", async () => {
    const reg = createReceiptRegistry();
    reg.add({ id: "b", order: 20, read: () => line({ id: "b", count: 2 }) });
    reg.add({ id: "a", order: 10, read: async () => line({ id: "a", count: 1 }) });
    reg.add({ id: "none", order: 30, read: () => null });
    reg.add({ id: "broken", order: 40, read: async () => { throw new Error("locked"); } });
    const r = await reg.read(ctx);
    expect(r.lines.map((l) => l.id)).toEqual(["a", "b"]);
    expect(r.failed).toEqual(["broken"]);
    expect(r.at).toBe(ctx.now);
  });

  it("gives the sources of one receipt one shared read, and the next receipt a fresh one", async () => {
    const reg = createReceiptRegistry();
    let reads = 0;
    const shared = (c: { once?: <T>(k: string, f: () => Promise<T>) => Promise<T> }) => c.once!("x", async () => ++reads);
    reg.add({ id: "a", order: 1, read: async (c) => line({ id: "a", count: await shared(c) }) });
    reg.add({ id: "b", order: 2, read: async (c) => line({ id: "b", count: await shared(c) }) });
    expect((await reg.read(ctx)).lines.map((l) => l.count)).toEqual([1, 1]);
    expect((await reg.read(ctx)).lines.map((l) => l.count)).toEqual([2, 2]);
  });

  it("replaces a source with the same id, and removing it takes only that one", async () => {
    const reg = createReceiptRegistry();
    const first = { id: "x", order: 1, read: () => line({ id: "x", count: 1 }) };
    const off = reg.add(first);
    reg.add({ id: "x", order: 1, read: () => line({ id: "x", count: 5 }) });
    off(); // the first was already replaced: nothing goes
    expect((await reg.read(ctx)).lines[0]!.count).toBe(5);
    expect(reg.sources()).toHaveLength(1);
  });
});

describe("words", () => {
  it("says amounts plainly", () => {
    expect(amountText({ count: 142, unit: ["visit", "visits"] })).toBe("142 visits");
    expect(amountText({ count: 1, unit: ["visit", "visits"] })).toBe("1 visit");
    expect(amountText({ count: 0, unit: ["visit", "visits"] })).toBe("0 visits");
    expect(amountText({ count: 1000, capped: true, unit: ["visit", "visits"] })).toBe("1,000 or more visits");
    expect(amountText({ count: 3 })).toBe("3 items");
    expect(amountText({ keptBy: { appId: "b", name: "Browser" } })).toBe("Kept by Browser");
    expect(amountText({})).toBe("Not counted");
  });

  it("adds today's share only when it says something new", () => {
    expect(todayText({ count: 40, today: 6 })).toBe("6 from today");
    expect(todayText({ count: 6, today: 6 })).toBeUndefined();
    expect(todayText({ count: 6 })).toBeUndefined();
    expect(whereText({ where: "On this Mac", keepsFor: "for 90 days" })).toBe("On this Mac, for 90 days");
  });
});

describe("totals", () => {
  it("counts the lines, what Forget can clear here and what apps keep", () => {
    const f = async () => ({ forgot: true });
    const lines = [line({ id: "a", count: 3, forget: f }), line({ id: "b", count: 0, forget: f }), line({ id: "c", count: 9 }), line({ id: "d", keptBy: { appId: "x", name: "X" } })];
    expect(totals(lines)).toEqual({ lines: 4, forgettable: 1, keptByApps: 1, empty: 1 });
    expect(canForget(lines[0]!)).toBe(true);
    expect(canForget(lines[1]!)).toBe(false); // nothing in it
    expect(canForget(lines[2]!)).toBe(false); // no forget here
  });
});

describe("receipt text", () => {
  it("prints the date, a row per line with dots, totals and the closing line", () => {
    const t = receiptText({
      at: ctx.now, failed: ["usage"],
      lines: [line({ id: "h", label: "Browsing history today", count: 142, unit: ["visit", "visits"], keepsFor: "until you delete it", forget: async () => ({ forgot: true }) }),
        line({ id: "l", label: "Layouts Mini remembers", count: 40, today: 6, unit: ["layout", "layouts"], keepsFor: "for 90 days", note: "No page text." }),
        line({ id: "m", label: "Agent memory notes", keptBy: { appId: "a", name: "Agent" }, keepsFor: "until you forget them" })],
    }, { device: "this Mac" });
    const rows = t.split("\n");
    expect(rows[0]).toBe("MINI");
    expect(rows[1]).toBe("Data receipt, Thu Dec 3, 2026");
    expect(rows[2]).toBe("What Mini keeps on this Mac");
    expect(t).toMatch(/^Browsing history today \.+ 142 visits$/m);
    expect(t).toContain("  On this Mac, until you delete it");
    expect(t).toContain("  On this Mac, for 90 days. 6 from today");
    expect(t).toContain("  No page text.");
    expect(t).toMatch(/^Agent memory notes \.+ Kept by Agent$/m);
    expect(t).toMatch(/^You can forget here \.+ 1$/m);
    expect(t).toMatch(/^Kept by apps \.+ 1$/m);
    expect(t).toContain("Mini could not read one line just now.");
    expect(rows.at(-1)).toBe("Thank you for using a browser that tells you.");
    // every dotted row is the same width
    const dotted = rows.filter((r) => / \.+ /.test(r));
    expect(new Set(dotted.map((r) => r.length)).size).toBe(1);
  });
});

describe("the day's note", () => {
  const evening = new Date(2026, 11, 3, 19, 0).getTime();
  const morning = new Date(2026, 11, 3, 9, 0).getTime();
  it("is due once a day after 6 pm, and only when turned on", () => {
    expect(noteDue({ on: true, now: evening })).toBe(true);
    expect(noteDue({ on: false, now: evening })).toBe(false);
    expect(noteDue({ on: true, now: morning })).toBe(false);
    expect(noteDue({ on: true, now: evening, lastShownDay: localDay(evening) })).toBe(false);
    expect(noteDue({ on: true, now: evening, lastShownDay: "2026-12-02" })).toBe(true);
    expect(localDay(evening)).toBe("2026-12-03");
    expect(startOfDay(evening)).toBe(new Date(2026, 11, 3).getTime());
  });
});
