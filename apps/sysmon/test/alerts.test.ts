import { describe, expect, it } from "vitest";
import { seeLimits, setLimits } from "../src/alerts/actions";
import { judge, noAlerts, packAlerts, prune, scaleOf, suggest, tomorrow, turnedOff, unpackAlerts, type AlertState, withLimits } from "../src/alerts/model";
import { ALERTS_KEY, ALERTS_TURN_KEY, changeAlerts, loadAlerts } from "../src/alerts/store";
import { helpFor, kindOf, warnOf } from "../src/alerts/words";
import { momentAskFrom } from "../src/core/momentAsk";
import { recordLook } from "../src/timeline/actions";
import { DAY, emptyRecord, fold, HOUR, MINUTE, type UseRecord } from "../src/timeline/record";
import { snapshot } from "./fixtures";

const T0 = new Date(2026, 2, 3, 12, 0).getTime(), MB = 1024 ** 2, GB = 1024 ** 3;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const reading = (t: number, web: number, cpu = 5) => ({ t, cpu, mem: (200 + web) * MB, g: { host: [1, 200 * MB] as [number, number], webview: [cpu - 1, web * MB] as [number, number] } });

/** Mini, five minutes at a time, with what it uses as the test says. */
function host() {
  const kv = new Map<string, unknown>(), said: { text: string; view: { params: { what: string; at: number } } }[] = [];
  const h = { kv, said, now: T0, web: 400, cpu: 5, disk: 2, dnd: false, mute: false, steal: 0, writes: 0, started: T0 - DAY, ring: [] as ReturnType<typeof reading>[], walks: 0,
    cap: (async (c: string, op: string, a: never) => {
      const args = a as { keys: string[]; since?: number; checks: Record<string, { present: boolean; value?: unknown }>; entries: Record<string, unknown> };
      if (op === "getMany") return { values: Object.fromEntries(args.keys.filter((k) => kv.has(k)).map((k) => [k, structuredClone(kv.get(k))])) };
      if (op === "compareExchangeMany") {
        if (ALERTS_KEY in args.entries && h.steal-- > 0) { kv.set(ALERTS_TURN_KEY, ((kv.get(ALERTS_TURN_KEY) as number) ?? 0) + 1); return { swapped: false }; }
        for (const [k, v] of Object.entries(args.checks)) if (v.present !== kv.has(k) || (v.present && v.value !== kv.get(k))) return { swapped: false };
        if (ALERTS_KEY in args.entries) h.writes++;
        for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v));
        return { swapped: true };
      }
      if (c === "notify") { if (op === "dnd") return { on: h.dnd, until: null }; if (h.mute) throw Object.assign(new Error("no"), { code: "capability_not_granted" }); said.push(a); return {}; }
      if (op === "history") { h.ring = [...h.ring, reading(h.now, h.web, h.cpu)].slice(-150); return { samples: h.ring.filter((s) => s.t > (args.since ?? 0)).map((s) => ({ t: s.t, cpu: s.cpu, rssBytes: s.mem, g: s.g })) }; }
      if (op === "snapshot") return { ...snapshot(), t: h.now, uptimeMs: h.now - h.started };
      if (op === "disk") { h.walks++; return { scannedAt: h.now, totalBytes: h.disk * GB, categories: [{ id: "engines", label: "Engine packs", bytes: GB }, { id: "data", label: "Mini data", bytes: 1 }] }; }
      return { schedules: [] };
    }) as never };
  const ctx = { actor: { kind: "app", appId: "dev.mini.sysmon" }, settings: {}, log: () => {}, cap: h.cap } as never;
  const go = async (minutes: number) => { for (let i = 0; i < minutes / 5; i++) { h.now += 5 * MINUTE; await recordLook(ctx, h.now); } };
  const limits = (mem: number | null, cpu: number | null = null, disk: number | null = null) => changeAlerts(h.cap, h.now, (s) => withLimits(s, { mem, cpu, disk }, h.now));
  const state = async () => (await loadAlerts(h.cap)).state;
  return { h, ctx, go, limits, state };
}

describe("telling the person", () => {
  it("says nothing until limits are on, and then once for each time, with the part and what helps, and once when it is over", async () => {
    const { h, go, limits, state } = host();
    h.web = 2000; await go(60);
    expect(h.said).toEqual([]);
    expect(h.kv.has(ALERTS_KEY)).toBe(false);
    h.web = 400; await go(30);
    await limits(GB); h.writes = 0;
    await go(60);
    expect(h.said).toEqual([]);
    h.web = 2000; await go(5);
    expect(h.said).toEqual([]);
    await go(10);
    expect(h.said).toHaveLength(1);
    expect(h.said[0]).toMatchObject({ action: "Show", deliver: true, view: { viewId: "diagnostics", params: { show: "moment", what: "mem" } } });
    expect(h.said[0]?.text).toBe("Mini has used more than 1 GB of memory for 10 min, mostly Web pages. Close the apps, tabs and panes you are done with one at a time, and see if this goes down.");
    await go(120);
    // One write for the start, none for each look after it.
    expect([h.said.length, h.writes]).toEqual([1, 1]);
    h.web = 300; await go(15);
    expect(h.said[1]?.text).toMatch(/^Mini is back to normal: memory is under your limit of 1 GB again, after 2 h 1\d min\.$/);
    await go(60);
    expect([h.said.length, h.writes]).toEqual([2, 2]);
    expect((await state()).episodes).toMatchObject([{ what: "mem", end: "calm", told: "yes", part: "Web pages" }]);
  });
  it("does not flap around the limit, and a short rise is no alert", async () => {
    const { h, go, limits } = host();
    await limits(GB); h.web = 2000; await go(5); h.web = 400; await go(30);
    expect(h.said).toEqual([]);
    for (let i = 0; i < 12; i++) { h.web = i % 2 ? 810 : 880; await go(5); }
    expect(h.said).toHaveLength(1);
  });
  it("counts processor over ten minutes in percent of one core", async () => {
    const { h, go, limits } = host();
    await go(20); await limits(null, 100); h.cpu = 160; await go(15);
    expect(h.said[0]?.text).toMatch(/^Mini has used more than 100% of one processor core for 10 min, mostly Web pages\./);
  });
  it("names the largest folder when disk is over, and takes no more walks than the record does", async () => {
    const { h, go, limits } = host();
    await go(30); await limits(null, null, 5 * GB); h.disk = 6; await go(4 * 60);
    expect(h.said.map((s) => s.text)).toEqual(["Mini's folders take 6 GB, more than your limit of 5 GB. The largest is Engine packs. Remove one you do not use. You can download it again."]);
    expect(h.walks).toBeLessThanOrEqual(4);
    h.disk = 3; await go(4 * 60);
    expect(h.said[1]?.text).toBe("Mini's folders are back under your limit of 5 GB.");
  });
  it("waits while it is quiet or Do Not Disturb is on, tells it afterwards if it is still so, and quiet ends by itself", async () => {
    const { h, go, limits, state } = host();
    await limits(GB); await changeAlerts(h.cap, h.now, (s) => ({ ...s, quietUntil: h.now + HOUR }));
    h.web = 2000; h.writes = 0; await go(55);
    expect([h.said.length, h.writes]).toEqual([0, 1]);
    expect((await state()).episodes[0]?.told).toBe("held");
    await go(10);
    expect(h.said).toHaveLength(1);
    h.web = 300; h.dnd = true; await go(20); h.dnd = false; await go(20);
    expect(h.said).toHaveLength(1);
    h.dnd = true; h.web = 2000; await go(20); h.web = 300; await go(20); h.dnd = false; await go(30);
    // Over and gone while nobody was to be disturbed: listed, and not told late.
    expect(h.said).toHaveLength(1);
    expect((await state()).episodes).toMatchObject([{ told: "yes" }, { told: "held", end: "calm" }]);
  });
  it("never says it twice when another writer was quicker, and starts over with what that one wrote", async () => {
    const { h, ctx, go, limits } = host();
    await limits(GB); h.web = 2000; await go(10);
    h.now += 5 * MINUTE; h.steal = 1;
    await Promise.all([recordLook(ctx, h.now), recordLook(ctx, h.now)]);
    await go(30);
    expect(h.said).toHaveLength(1);
  });
  it("keeps the alert, marked, when Mini will not show it, and does not try every five minutes", async () => {
    const { h, go, limits, state } = host();
    await limits(GB); h.mute = true; h.web = 2000; h.writes = 0; await go(60);
    expect((await state()).episodes[0]?.told).toBe("failed");
    expect(h.writes).toBe(2);
  });
  it("goes on over sleep, and ends without a word when Mini was closed", async () => {
    const { h, go, limits, state } = host();
    await limits(GB); h.web = 2000; await go(30);
    h.now += 8 * HOUR; await go(15);
    expect(h.said).toHaveLength(1);
    h.now += 8 * HOUR; h.started = h.now; h.ring = []; h.web = 300; await go(30);
    expect(h.said).toHaveLength(1);
    expect((await state()).episodes).toMatchObject([{ end: "closed" }]);
  });
});

describe("the limits", () => {
  const grown = (web: number, hours: number): UseRecord => { let r = emptyRecord(); for (let t = T0 - hours * HOUR; t <= T0; t += 5 * MINUTE) r = fold(r, [reading(t, web)], t); return r; };
  const pc = { memory: 16 * GB, cores: 8 };
  it("start well above what is usual, or from a careful guess on the first day", () => {
    const first = suggest(null, pc, { mem: 600 * MB, cpu: 4, disk: null });
    expect(first).toEqual({ learned: false, at: { mem: 4 * GB, cpu: 100, disk: 10 * GB } });
    const later = suggest(grown(1000, 24), pc, { mem: 1200 * MB, cpu: 4, disk: 3.2 * GB });
    expect(later).toEqual({ learned: true, at: { mem: 2 * GB, cpu: 100, disk: 5 * GB } });
    for (const w of ["mem", "cpu", "disk"] as const) { const s = scaleOf(w, pc, [later.at[w]]); expect(later.at[w]).toBeGreaterThan(s.min); expect(later.at[w]).toBeLessThan(s.max); }
    expect(suggest(null, { memory: 2 * GB, cores: 1 }, { mem: 1.9 * GB, cpu: 90, disk: 0 }).at).toMatchObject({ mem: 1.8 * GB, cpu: 90 });
  });
  it("say beforehand that one is below what is usual or already passed", () => {
    expect(warnOf("mem", GB, 1.5 * GB, null)).toMatch(/uses 1.5 GB right now/);
    expect(warnOf("mem", GB, 0.5 * GB, { low: 1, mid: 1, high: 1.4 * GB })).toMatch(/often uses up to 1.4 GB/);
    expect(warnOf("disk", GB, 2 * GB, null)).toMatch(/already take 2 GB/);
    expect(warnOf("mem", 3 * GB, GB, { low: 1, mid: 1, high: GB })).toBeNull();
  });
  it("only look at what came after they were set, and end what the person changed", () => {
    const r = grown(2000, 1), on = withLimits(noAlerts(), { mem: GB, cpu: null, disk: null }, T0);
    expect(judge(on, r, T0).state).toBe(on);
    const was: AlertState = { ...on, limits: { ...on.limits, mem: { at: GB, since: 0 } } }, over = judge(was, r, T0);
    expect(over.opened).toHaveLength(1);
    expect(withLimits(over.state, { mem: 3 * GB, cpu: null, disk: null }, T0).episodes).toMatchObject([{ end: "changed" }]);
    expect(withLimits(over.state, { mem: GB, cpu: 100, disk: null }, T0).episodes).toMatchObject([{ to: null }]);
    expect(turnedOff(over.state, T0)).toMatchObject({ on: false, limits: { mem: { at: GB } }, episodes: [{ end: "changed" }] });
    // Nobody looked for a while: nothing is judged by old numbers.
    expect(judge(was, r, T0 + HOUR).opened).toEqual([]);
  });
  it("are read back as they were, and what is broken or older than the record is left out", () => {
    const s = judge({ ...noAlerts(), on: true, limits: { mem: { at: GB, since: 0 }, cpu: null, disk: null } }, grown(2000, 1), T0).state;
    expect(unpackAlerts(JSON.parse(JSON.stringify(packAlerts(s))))).toEqual(s);
    expect(unpackAlerts({ v: 1, on: true, limits: { mem: { at: "x" } }, episodes: [{ id: 1 }, null, ...s.episodes] })).toMatchObject({ limits: { mem: null }, episodes: [{ what: "mem" }] });
    expect(unpackAlerts("x")).toBeNull();
    const many = { ...s, episodes: Array.from({ length: 90 }, (_, i) => ({ ...must(s.episodes[0]), id: `${i}`, to: T0 - (i < 20 ? 8 * DAY : HOUR) })) };
    expect(prune(many, T0).episodes).toHaveLength(40);
  });
  it("knows the kind of each part by its name, and offers no Library page it cannot vouch for", () => {
    expect(["Mini", "Web pages", "Notes pages", "Terminals", "Chromium engine", "Files helper", "Helper programs"].map(kindOf)).toEqual(["host", "webview", "webview", "terminal", "engine", "service", "other"]);
    expect(helpFor({ what: "mem", part: "Files helper", folder: null })).toEqual({ help: "Let it finish, or close what you have open in Files.", go: undefined });
    expect(helpFor({ what: "disk", part: "Engine packs", folder: "engines" }).go?.page.params).toMatchObject({ section: "engine" });
  });
  it("opens only a moment that is a time and one of the three figures", () => {
    expect(momentAskFrom({ show: "moment", what: "mem", at: T0 })).toEqual({ what: "mem", at: T0 });
    for (const p of [null, { show: "moment", what: "x", at: 1 }, { show: "moment", what: "cpu", at: "x" }, { show: "caches" }]) expect(momentAskFrom(p)).toBeNull();
    expect(new Date(tomorrow(T0)).getHours()).toBe(8);
  });
});

describe("the Agent", () => {
  it("sees and sets limits, keeps them quiet, and is refused what makes no sense", async () => {
    const { h, ctx, go } = host();
    await go(30);
    expect((await seeLimits(ctx, h.now)).text).toMatch(/^Limits are off/);
    expect(await setLimits({ memoryGb: 1 }, ctx, h.now)).toMatchObject({ on: true, memoryGb: 1, processorPercent: null, diskGb: null });
    h.web = 2000; await go(20);
    expect(await seeLimits(ctx, h.now)).toMatchObject({ alerts: [{ what: "memory", to: null, mostly: "Web pages" }], text: expect.stringMatching(/^Limits are on: memory 1 GB\. Mini has used more than 1 GB/) });
    expect((await setLimits({ quietMinutes: 60 }, ctx, h.now)).quietUntil).toBe(h.now + HOUR);
    expect(await setLimits({ on: false }, ctx, h.now)).toMatchObject({ on: false, memoryGb: null });
    expect(await setLimits({ on: true }, ctx, h.now)).toMatchObject({ on: true, memoryGb: 1 });
    for (const bad of [{}, { memoryGb: 0 }, { memoryGb: null }, { on: false, diskGb: 3 }, { quietMinutes: -1 }]) await expect(setLimits(bad, ctx, h.now)).rejects.toMatchObject({ code: "invalid_input" });
    const fresh = host();
    expect(await setLimits({ on: true }, fresh.ctx, T0)).toMatchObject({ memoryGb: 4, processorPercent: 100, diskGb: 5 });
  });
});
