// Look again, seen change by change: the baseline moves forward only once every change has been seen; until then the seen ones
// are kept, so the chip counts what is left, and a seen change stays seen when the page is read again.
import { describe, expect, it } from "vitest";
import { LOOK_KV, applyCapture, changeLabel, createSnapshotStore, expire, meaningfulChanges, pendingChanges, snapshotKey, type Snapshot, type SnapshotKv } from "./lookAgain";
import { barChipText, barCount } from "./lookAgainBar";
import { MAX_SEEN_IDS, addSeen, allSeen, changeIds, readSeenIds, rowsOnScreen, seenAmong, unseenCount, unseenSuffix } from "./lookAgainSeen";

const url = "https://news.example/story";
const para = (s: string) => `${s} with enough words to count as a real paragraph`;
const doc = (...ps: string[]) => ps.join("\n\n");
const A = para("Alpha"), B = para("Bravo"), C = para("Charlie"), D = para("Delta"), E = para("Echo");
const DAY = 86_400_000;
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv = {
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return { kv, m };
}

describe("change ids", () => {
  it("are stable for the same change, differ by kind and text, and tell equal changes apart by order", () => {
    const e = meaningfulChanges(doc(A, B), doc(A, C, D)).entries;
    const again = meaningfulChanges(doc(A, B, para("Zulu")), doc(A, C, D, para("Zulu"))).entries;
    expect(changeIds(e)).toEqual(changeIds(again));
    expect(new Set(changeIds(e)).size).toBe(3);
    // Whitespace and case do not make another change.
    expect(changeIds([{ kind: "added", text: "Charlie  went\nhome" }])).toEqual(changeIds([{ kind: "added", text: "charlie went home" }]));
    expect(changeIds([{ kind: "added", text: C }])).not.toEqual(changeIds([{ kind: "removed", text: C }]));
    const dup = changeIds([{ kind: "added", text: C }, { kind: "added", text: C }]);
    expect(dup[1]).toBe(`${dup[0]}.1`);
  });

  it("are read back checked, and only those that still name a change count", () => {
    const e = meaningfulChanges(doc(A, B), doc(A, C, D)).entries;
    const ids = changeIds(e);
    expect(readSeenIds([ids[0], ids[0], 7, "<script>", null, ids[1]])).toEqual([ids[0], ids[1]]);
    expect(readSeenIds("nope")).toEqual([]);
    expect(readSeenIds(Array.from({ length: MAX_SEEN_IDS + 5 }, (_, i) => `${"a".repeat(16)}.${i + 1}`))).toHaveLength(MAX_SEEN_IDS);
    expect(seenAmong(e, [ids[1], "ffffffffffffffff"])).toEqual([ids[1]]);
    expect(addSeen(e, [ids[2]], [ids[0], "ffffffffffffffff"])).toEqual([ids[0], ids[2]]);
    expect(unseenCount(e, [ids[0]])).toBe(2);
    expect(allSeen(e, ids)).toBe(true);
    expect(allSeen([], [])).toBe(false);
  });

  it("the chip adds what is not seen yet only while some, but not all, were seen", () => {
    expect(unseenSuffix({ added: 2, removed: 1 })).toBe("");
    expect(unseenSuffix({ added: 2, removed: 1, unseen: 3 })).toBe("");
    expect(unseenSuffix({ added: 2, removed: 1, unseen: 1 })).toBe(" (1 not seen yet)");
    expect(unseenSuffix({ added: 2, removed: 1, unseen: 0 })).toBe("");
    const now = new Date(2026, 11, 10, 10).getTime();
    expect(changeLabel({ added: 2, removed: 1, unseen: 2, since: now - 3_600_000 }, now)).toMatch(/: 2 paragraphs added, 1 removed \(2 not seen yet\)$/);
  });
});

describe("the address bar, History and linked pages count what is not seen yet", () => {
  it("a page with some changes seen wears the rest", () => {
    const now = new Date(2026, 11, 10, 10).getTime();
    expect(barCount({ since: now - DAY, added: 2, removed: 1, changed: 0 })).toBe(3);
    expect(barCount({ since: now - DAY, added: 2, removed: 1, changed: 0, unseen: 1 })).toBe(1);
    expect(barChipText({ since: now - DAY, added: 2, removed: 1, changed: 0, unseen: 1 }, now)).toBe("1 change since yesterday");
  });
});

describe("rows on screen", () => {
  it("counts a row when most of it is inside the box, or it fills most of the box", () => {
    const box = { top: 100, bottom: 200 };
    expect(rowsOnScreen(box, [
      { top: 100, bottom: 140 }, // inside
      { top: 170, bottom: 220 }, // 30 of 50 shown: 60%
      { top: 180, bottom: 230 }, // 20 of 50
      { top: 210, bottom: 250 }, // below
      { top: 40, bottom: 400 }, // taller than the box, fills it
      { top: 60, bottom: 110 }, // 10 of 50, above
    ])).toEqual([true, true, false, false, true, false]);
  });

  it("with no layout to go by, every row counts", () => {
    expect(rowsOnScreen({ top: 0, bottom: 0 }, [{ top: 0, bottom: 0 }, { top: 0, bottom: 0 }])).toEqual([true, true]);
  });
});

describe("the baseline moves only once every change has been seen", () => {
  const setup = () => {
    let t = new Date(2026, 11, 8, 10).getTime();
    const { kv, m } = memKv();
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => t });
    return { store, m, tick: (ms: number) => { t += ms; }, now: () => t };
  };

  it("keeps the seen ones, counts the rest, and moves on with the last", async () => {
    const { store, tick } = setup();
    await store.record({ url, text: doc(A, B, C) });
    tick(DAY);
    await store.record({ url, text: doc(A, D, C, E) });
    const p = must(pendingChanges(await store.read(url)));
    expect(p.unseen).toBe(3);
    const ids = changeIds(p.entries);

    const first = await store.markSeen(url, undefined, p.at, [ids[0]]);
    expect(first).toEqual({ seen: [ids[0]], moved: false });
    const after = must(pendingChanges(await store.read(url)));
    expect(after).toMatchObject({ unseen: 2, seen: [ids[0]], since: p.since });

    // A reload with the same text keeps what was seen.
    tick(60_000);
    await store.record({ url, text: doc(A, D, C, E) });
    expect(pendingChanges(await store.read(url))).toMatchObject({ unseen: 2, seen: [ids[0]] });

    expect(await store.markSeen(url, undefined, p.at, [ids[1], ids[2]])).toEqual({ seen: ids, moved: true });
    expect(pendingChanges(await store.read(url))).toBeUndefined();
    const s = await store.read(url);
    expect(s?.pending).toBeUndefined();
    expect(s?.seen).toBeUndefined();
  });

  it("does nothing for a page that moved on, nothing pending, or the switch off", async () => {
    const { kv } = memKv();
    let on = true;
    let t = 1_000;
    const store = createSnapshotStore({ kv, enabled: () => on, now: () => t });
    await store.record({ url, text: doc(A, B) });
    expect(await store.markSeen(url, undefined, 1_000, ["0123456789abcdef"])).toBeNull();
    t += DAY;
    await store.record({ url, text: doc(A, C) });
    const p = must(pendingChanges(await store.read(url)));
    expect(await store.markSeen(url, undefined, p.at - 1, changeIds(p.entries))).toBeNull();
    on = false;
    expect(await store.markSeen(url, undefined, p.at, changeIds(p.entries))).toBeNull();
    on = true;
    expect(await store.markSeen("mini://history", undefined, p.at, changeIds(p.entries))).toBeNull();
    expect(pendingChanges(await store.read(url))?.unseen).toBe(2);
  });

  it("a page that changes again keeps the changes already seen, and moves on when only seen ones are left", async () => {
    const t0 = new Date(2026, 11, 8, 10).getTime();
    const s1 = applyCapture(undefined, { url, text: doc(A, B, C) }, t0);
    const s2 = applyCapture(s1, { url, text: doc(A, D, C) }, t0 + DAY);
    const ids = changeIds(meaningfulChanges(must(s2.prev).text, s2.latest.text).entries);
    // B removed and D added; D was seen.
    const withSeen = { ...s2, seen: [ids[1]] };
    const s3 = applyCapture(withSeen, { url, text: doc(A, D, C, E) }, t0 + 2 * DAY);
    expect(s3.pending).toBe(true);
    expect(s3.prev?.text).toBe(doc(A, B, C));
    expect(pendingChanges(s3)).toMatchObject({ unseen: 2, seen: [ids[1]] });
    // B came back and E went: only D, already seen, is left, so the baseline moves on.
    const s4 = applyCapture(s3, { url, text: doc(A, B, D, C) }, t0 + 3 * DAY);
    expect(s4.pending).toBeUndefined();
    expect(s4.seen).toBeUndefined();
    expect(pendingChanges(s4)).toBeUndefined();
  });

  it("acknowledging, expiring and stored garbage drop the seen ids", async () => {
    const { store, m, tick } = setup();
    await store.record({ url, text: doc(A, B) });
    tick(DAY);
    await store.record({ url, text: doc(A, C) });
    const p = must(pendingChanges(await store.read(url)));
    await store.markSeen(url, undefined, p.at, [changeIds(p.entries)[0]]);
    const key = LOOK_KV.page(snapshotKey(url));
    const stored = m.get(key) as Snapshot;
    expect(stored.seen).toHaveLength(1);
    // An older version past 30 days goes, and what was seen of its changes with it.
    const old = expire({ ...stored, prev: { text: "x", at: 0, seen: 0 } }, stored.latest.seen);
    expect(old?.latest.text).toBe(stored.latest.text);
    expect(old?.seen).toBeUndefined();
    m.set(key, { ...stored, seen: ["<b>", 3] });
    expect((await store.read(url))?.seen).toBeUndefined();
    m.set(key, stored);
    expect(await store.acknowledge(url, undefined, p.at)).toBe(true);
    expect((m.get(key) as { seen?: string[]; pending?: true }).seen).toBeUndefined();
  });
});

describe("the switch goes off while a seen mark is being saved", () => {
  it("writes no seen state, and moves no baseline, after the switch went off", async () => {
    const { kv, m } = memKv();
    let on = true;
    let t = 1_000;
    const store = createSnapshotStore({ kv, enabled: () => on, now: () => t });
    await store.record({ url, text: doc(A, B) });
    t += DAY;
    await store.record({ url, text: doc(A, C, D) });
    const p = must(pendingChanges(await store.read(url)));
    const ids = changeIds(p.entries);
    const key = LOOK_KV.page(snapshotKey(url));
    const before = JSON.stringify(m.get(key));
    // The switch goes off after the stored page was read, before the write.
    const slow: SnapshotKv = { ...kv, get: async <T>(k: string) => { const v = await kv.get<T>(k); on = false; return v; } };
    const slowStore = createSnapshotStore({ kv: slow, enabled: () => on, now: () => t });
    expect(await slowStore.markSeen(url, undefined, p.at, [ids[0]])).toBeNull();
    expect(JSON.stringify(m.get(key))).toBe(before);
    on = true;
    expect(await slowStore.acknowledge(url, undefined, p.at)).toBe(false);
    expect(JSON.stringify(m.get(key))).toBe(before);
  });
});
