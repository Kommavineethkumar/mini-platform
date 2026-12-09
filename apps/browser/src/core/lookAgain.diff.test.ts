// Look again, second step: the baseline rule, the noise filter, the churn rule and the chip's label.
import { describe, expect, it } from "vitest";
import {
  CHURN_VISITS, LOOK_KV, applyCapture, changeLabel, createSnapshotStore, diffParagraphs, meaningfulChanges, noiseKey, pendingChanges,
  sinceWord, snapshotKey, wordCount, type SnapshotKv,
} from "./lookAgain";

const url = "https://news.example/story";
const para = (s: string) => `${s} with enough words to count as a real paragraph`;
const doc = (...ps: string[]) => ps.join("\n\n");
const A = para("Alpha"), B = para("Bravo"), C = para("Charlie"), D = para("Delta");

describe("the noise filter", () => {
  it("ignores paragraphs that changed only in numbers, dates and times", () => {
    const before = doc("Updated 5 minutes ago, the ferry leaves at 06:20 on Tue 3 Nov 2026", "Price €22 a day for the return trip");
    const after = doc("Updated 2 hours ago, the ferry leaves at 06:40 on Wed 4 Nov 2026", "Price €24 a day for the return trip");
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
