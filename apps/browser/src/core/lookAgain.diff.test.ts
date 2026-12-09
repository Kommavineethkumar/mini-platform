// Look again, second step: the baseline rule, the noise filter, the churn rule and the chip's label.
import { describe, expect, it } from "vitest";
import {
  CHURN_VISITS, LOOK_KV, applyCapture, changeLabel, countsText, createSnapshotStore, diffParagraphs, figureChange, meaningfulChanges, noiseKey,
  pendingChanges, sinceWord, snapshotKey, swapText, wordCount, type ChangedEntry, type SnapshotKv,
} from "./lookAgain";

const url = "https://news.example/story";
const para = (s: string) => `${s} with enough words to count as a real paragraph`;
const doc = (...ps: string[]) => ps.join("\n\n");
const A = para("Alpha"), B = para("Bravo"), C = para("Charlie"), D = para("Delta");

describe("the noise filter", () => {
  it("ignores paragraphs that changed only in timestamps, relative times and dates", () => {
    const before = doc("Updated 5 minutes ago, the ferry leaves at 06:20 on Tue 3 Nov 2026", "Story filed on 3 Nov 2026 by our harbour reporter");
    const after = doc("Updated 2 hours ago, the ferry leaves at 06:40 on Wed 4 Nov 2026", "Story filed on 4 Nov 2026 by our harbour reporter");
    expect(noiseKey("Updated 5 minutes ago")).toBe(noiseKey("Updated 2 hours ago"));
    expect(meaningfulChanges(before, after).entries).toEqual([]);
  });

  it("ignores whitespace, moved paragraphs and paragraphs shorter than a few words", () => {
    expect(meaningfulChanges(doc(A, B), `${A}\n\n\n   ${B.replace(/ /g, "  ")}`).entries).toEqual([]);
    expect(meaningfulChanges(doc(A, B, C), doc(C, A, B)).entries).toEqual([]);
    expect(meaningfulChanges(doc(A, "Share", B), doc(A, "Shared 3 times", B, "Read more")).entries).toEqual([]);
    expect(wordCount("Read more")).toBe(2);
    expect(wordCount("東京の天気は晴れです")).toBeGreaterThanOrEqual(4);
  });

  it("keeps real changes, in reading order: added marked, removed listed", () => {
    const c = meaningfulChanges(doc(A, B, C), doc(A, D, C, para("Echo")));
    expect(c).toMatchObject({ added: 2, removed: 1 });
    expect(c.entries).toEqual([{ kind: "removed", text: B }, { kind: "added", text: D }, { kind: "added", text: para("Echo") }]);
  });

  it("lines paragraphs up by longest common subsequence", () => {
    const steps = diffParagraphs(["a", "b", "c", "d"], ["a", "x", "c", "d", "e"]);
    expect(steps.map((s) => `${s.kind[0]}:${s.text}`)).toEqual(["s:a", "r:b", "a:x", "s:c", "s:d", "a:e"]);
  });
});

describe("figures: noise or a real change", () => {
  const swaps = (before: string, after: string) => { const c = figureChange(before, after); return c ? swapText(c) : null; };

  it("keeps a price or fare with a currency sign or code, shown inline", () => {
    expect(swaps("Day return €22, children under 12 travel free.", "Day return €24, children under 12 travel free.")).toBe("€22 → €24");
    expect(swaps("Total 22,50 € incl. delivery to the door", "Total 23,90 € incl. delivery to the door")).toBe("22,50 € → 23,90 €");
    expect(swaps("Now USD 1,299 for the 14-inch model", "Now USD 1,199 for the 14-inch model")).toBe("USD 1,299 → USD 1,199");
    expect(swaps("Return ticket $40 from the island", "Return ticket $45 from the island")).toBe("$40 → $45");
  });

  it("keeps a percentage, and an amount next to a price or fare word", () => {
    expect(swaps("Interest on savings is now 3.5% a year for new accounts", "Interest on savings is now 3.25% a year for new accounts")).toBe("3.5% → 3.25%");
    expect(swaps("1,450 a month, bills not included. Deposit five weeks.", "1,390 a month, bills not included. Deposit five weeks.")).toBe("1,450 → 1,390");
    expect(swaps("The adult fare is 18 for the crossing to the mainland and back again later", "The adult fare is 19 for the crossing to the mainland and back again later")).toBe("18 → 19");
  });

  it("keeps the one figure that is the main content of a short paragraph", () => {
    expect(swaps("First sailing from the island: 06:20, Monday to Saturday.", "First sailing from the island: 06:40, Monday to Saturday.")).toBe("06:20 → 06:40");
    expect(swaps("Rooms available on the second floor: 3", "Rooms available on the second floor: 2")).toBe("3 → 2");
  });

  it("drops timestamps, relative times, dates and years", () => {
    expect(figureChange("Last updated at 09:00 this morning by the desk", "Last updated at 10:15 this morning by the desk")).toBeUndefined();
    expect(figureChange("Posted 5 minutes ago in Harbour news", "Posted 3 hours ago in Harbour news")).toBeUndefined();
    expect(figureChange("The meeting is on 3 Nov in the town hall", "The meeting is on 10 Nov in the town hall")).toBeUndefined();
    expect(figureChange("Report for 12/11/2026 from the harbour office", "Report for 13/11/2026 from the harbour office")).toBeUndefined();
    expect(figureChange("Copyright 2025 Harbourline Times, all rights", "Copyright 2026 Harbourline Times, all rights")).toBeUndefined();
  });

  it("drops view, like and comment counters and page-chrome numbers", () => {
    expect(figureChange("This story has 1,204 views and is trending", "This story has 1,388 views and is trending")).toBeUndefined();
    expect(figureChange("Liked by 12 people · 4 comments on this post", "Liked by 15 people · 6 comments on this post")).toBeUndefined();
    expect(figureChange("Showing page 2 of 14 in the archive", "Showing page 3 of 14 in the archive")).toBeUndefined();
    expect(figureChange("Your cart (2) and saved items list", "Your cart (3) and saved items list")).toBeUndefined();
    expect(figureChange("2.3k likes on the island photo of the week", "2.4k likes on the island photo of the week")).toBeUndefined();
  });

  it("a long paragraph whose bare number changed, with no price word, is still noise", () => {
    const long = (n: number) => `The council said that ${n} residents came to the long evening meeting about the new harbour wall and the plans for it`;
    expect(figureChange(long(40), long(42))).toBeUndefined();
  });

  it("a timestamp beside a real change shows only the real change", () => {
    const c = figureChange("Updated 5 minutes ago: the day return is €22", "Updated 2 hours ago: the day return is €24")!;
    expect(swapText(c)).toBe("€22 → €24");
    expect(c.parts).toEqual(["Updated 2 hours ago: the day return is ", { from: "€22", to: "€24" }]);
  });

  it("in the diff, a price change is one 'changed' entry in place of a removed and an added paragraph, even when short", () => {
    const c = meaningfulChanges(doc(A, "Day return €22", B), doc(A, "Day return €24", B));
    expect(c).toMatchObject({ added: 0, removed: 0, changed: 1 });
    const e = c.entries[0] as ChangedEntry;
    expect(e).toMatchObject({ kind: "changed", text: "Day return €24", before: "Day return €22" });
    expect(e.parts).toEqual(["Day return ", { from: "€22", to: "€24" }]);
  });

  it("a page whose only change is a price gets a chip", () => {
    const v1 = applyCapture(undefined, { url, text: doc(A, "The adult fare to the island is €22 each way", B) }, 1000);
    const v2 = applyCapture(v1, { url, text: doc(A, "The adult fare to the island is €24 each way", B) }, 2000);
    expect(pendingChanges(v2)).toMatchObject({ changed: 1, added: 0, removed: 0 });
  });

  it("counts changed paragraphs first in the label", () => {
    expect(countsText(0, 0, 1)).toBe("1 paragraph changed");
    expect(countsText(2, 1, 1)).toBe("1 paragraph changed, 2 added, 1 removed");
    expect(countsText(2, 1)).toBe("2 paragraphs added, 1 removed");
  });
});

describe("the baseline", () => {
  it("is the text last looked at: a reload or a further change keeps it until the changes are seen", () => {
    const v1 = applyCapture(undefined, { url, text: doc(A, B) }, 1000);
    expect(pendingChanges(v1)).toBeUndefined();
    const v2 = applyCapture(v1, { url, text: doc(A, B, C) }, 2000);
    expect(v2.pending).toBe(true);
    expect(pendingChanges(v2)).toMatchObject({ added: 1, removed: 0, since: 1000, at: 2000 });
    const reload = applyCapture(v2, { url, text: doc(A, B, C) }, 3000);
    expect(pendingChanges(reload)).toMatchObject({ added: 1, since: 1000, at: 2000 });
    const v3 = applyCapture(reload, { url, text: doc(A, C, D) }, 4000);
    expect(v3.prev?.text).toBe(doc(A, B)); // still the baseline, not the unseen v2
    expect(pendingChanges(v3)).toMatchObject({ added: 2, removed: 1, since: 1000, at: 4000 });
  });

  it("leaves nothing pending for a change that is only noise, or a page back to what was seen", () => {
    const v1 = applyCapture(undefined, { url, text: doc(A, "Updated at 09:00 on the morning of the day") }, 1);
    const noise = applyCapture(v1, { url, text: doc(A, "Updated at 10:15 on the morning of the day") }, 2);
    expect(noise.pending).toBeUndefined();
    const v2 = applyCapture(noise, { url, text: doc(A, B) }, 3);
    expect(v2.pending).toBe(true);
    const back = applyCapture(v2, { url, text: noise.latest.text }, 4);
    expect(back.pending).toBeUndefined();
  });

  it("moves forward when the person has seen the changes (the store's acknowledge), and only to what they saw", async () => {
    const m = new Map<string, unknown>();
    const kv: SnapshotKv = {
      async get<T>(k: string) { return m.get(k) as T | undefined; }, async set(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); },
      async list(p = "") { return [...m.keys()].filter((k) => k.startsWith(p)); },
    };
    let t = 1000;
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => t });
    await store.record({ url, text: doc(A, B) });
    t = 2000;
    await store.record({ url, text: doc(A, B, C) });
    expect(pendingChanges(await store.read(url))?.at).toBe(2000);
    expect(await store.acknowledge(url, undefined, 1234)).toBe(false); // not the version shown
    expect(await store.acknowledge(url, undefined, 2000)).toBe(true);
    expect(pendingChanges(await store.read(url))).toBeUndefined();
    t = 3000;
    await store.record({ url, text: doc(A, B, C) });
    expect(pendingChanges(await store.read(url))).toBeUndefined(); // a reload after seeing shows nothing
    t = 4000;
    await store.record({ url, text: doc(A, C) });
    expect(pendingChanges(await store.read(url))).toMatchObject({ removed: 1, since: 3000 });
    expect((m.get(LOOK_KV.page(snapshotKey(url))) as { pending?: boolean }).pending).toBe(true);
  });
});

describe("the churn rule", () => {
  it(`gives no chip to a page that changed on each of the last ${CHURN_VISITS} visits`, () => {
    let s = applyCapture(undefined, { url, text: doc(A) }, 0);
    const texts = [doc(A, B), doc(A, B, C), doc(A, B, C, D)];
    texts.forEach((text, i) => { s = applyCapture(s, { url, text }, i + 1); });
    expect(s.streak).toBe(3);
    expect(s.pending).toBeUndefined();
    expect(pendingChanges(s)).toBeUndefined();
    // The baseline followed the latest text; once the page holds still for a visit, the next change shows again.
    s = applyCapture(s, { url, text: doc(A, B, C, D) }, 10);
    expect(s.streak).toBeUndefined();
    s = applyCapture(s, { url, text: doc(A, B, C, D, para("Echo")) }, 11);
    expect(pendingChanges(s)).toMatchObject({ added: 1, removed: 0 });
  });

  it("a page that changed on two visits in a row still gets its chip", () => {
    let s = applyCapture(undefined, { url, text: doc(A) }, 0);
    s = applyCapture(s, { url, text: doc(A, B) }, 1);
    s = applyCapture(s, { url, text: doc(A, B, C) }, 2);
    expect(pendingChanges(s)).toMatchObject({ added: 2 });
  });
});

describe("the chip's label", () => {
  const at = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
  const now = at(2026, 12, 10, 15); // a Thursday

  it("says when relative to now", () => {
    expect(sinceWord(at(2026, 12, 10, 9, 41), now, "en-GB")).toMatch(/^0?9:41$/);
    expect(sinceWord(at(2026, 12, 9), now, "en-GB")).toBe("yesterday");
    expect(sinceWord(at(2026, 12, 8), now, "en-GB")).toBe("Tue");
    expect(sinceWord(at(2026, 11, 3), now, "en-GB")).toBe("3 Nov");
  });

  it("reads 'Changed since Tue: 2 paragraphs added, 1 removed'", () => {
    expect(changeLabel({ added: 2, removed: 1, since: at(2026, 12, 8) }, now, "en-GB")).toBe("Changed since Tue: 2 paragraphs added, 1 removed");
    expect(changeLabel({ added: 0, removed: 1, since: at(2026, 12, 9) }, now, "en-GB")).toBe("Changed since yesterday: 1 paragraph removed");
    expect(changeLabel({ added: 1, removed: 0, since: at(2026, 12, 8) }, now, "en-GB")).toBe("Changed since Tue: 1 paragraph added");
  });
});
