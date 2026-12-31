import { describe, expect, it } from "vitest";
import { recordLook, lookBack } from "../src/timeline/actions";
import { csvName, toCsv } from "../src/timeline/csv";
import { partName } from "../src/timeline/parts";
import { besideUsual, compareWords, dayWord, highest, rangesFor, runs, timeTicks, unusualIn, usualOf, windowOf } from "../src/timeline/read";
import { DAY, emptyRecord, fold, HOUR, MINUTE, midOf, pack, type Sample, type UseRecord, unpack } from "../src/timeline/record";
import { clear, keepSchedule, load, look, RECORD_KEY, turn, WRITE_BACKGROUND } from "../src/timeline/store";

const MB = 1024 ** 2, T0 = new Date(2026, 2, 3, 12, 0).getTime();
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const reading = (t: number, mem = 600, cpu = 4, web = 400): Sample => ({ t, cpu, mem: mem * MB, g: { host: [1, (mem - web) * MB], webview: [cpu - 1, web * MB] } });
/** One reading every five minutes from `from` to `to`, as the background takes them. */
const looks = (from: number, to: number, f: (t: number) => Sample = (t) => reading(t)) => { const out: Sample[] = []; for (let t = from; t <= to; t += 5 * MINUTE) out.push(f(t)); return out; };
const grown = (samples: Sample[]) => samples.reduce((r, s) => fold(r, [s], s.t), emptyRecord());

describe("the record", () => {
  it("stays small over weeks: fine for the last day, coarser for older, nothing past a week", () => {
    const r = grown(looks(T0 - 16 * DAY, T0));
    expect(r.slots.length).toBeLessThan(800);
    expect(must(r.slots[0]).from).toBeGreaterThan(T0 - 7 * DAY - 2 * HOUR);
    const step = (a: number, b: number) => { const s = r.slots.filter((x) => x.to >= T0 - a && x.to <= T0 - b); return (must(s[s.length - 1]).to - must(s[0]).to) / (s.length - 1); };
    expect(step(2 * HOUR, 0)).toBeCloseTo(5 * MINUTE, -4);
    expect(step(5 * DAY, 3 * DAY)).toBeCloseTo(30 * MINUTE, -4);
    expect(JSON.stringify(pack(r)).length).toBeLessThan(150_000);
  });
  it("averages by the time a reading stands for and keeps the highest", () => {
    // Half an hour of quiet looks with one busy one, seen again days later as one slot.
    const r = fold(grown(looks(T0, T0 + 25 * MINUTE, (t) => reading(t, t === T0 + 10 * MINUTE ? 1200 : 600))), [], T0 + 2 * DAY);
    expect(r.slots).toHaveLength(1);
    expect(must(r.slots[0]).mem / MB).toBeCloseTo((1200 * 5 + 600 * 21) / 26, 0);
    expect(must(r.slots[0]).memTop).toBe(1200 * MB);
  });
  it("adds a reading once, whoever brings it, and survives being kept", () => {
    const s = looks(T0, T0 + HOUR), once = fold(emptyRecord(), s, T0 + HOUR), twice = fold(once, s, T0 + HOUR);
    expect(twice.slots).toEqual(once.slots);
    const back = must(unpack(JSON.parse(JSON.stringify(pack(once)))));
    expect(back.slots.map((x) => [x.from, Math.round(x.mem / MB)])).toEqual(once.slots.map((x) => [x.from, 600]));
    expect(back.slots[0]?.parts.map((p) => p.name)).toEqual(["Web pages", "Mini"]);
  });
  it("marks the time nobody looked, tells a closed Mini from a sleeping computer, and never joins across it", () => {
    const before = grown(looks(T0, T0 + HOUR)), later = T0 + 9 * HOUR;
    expect(fold(before, [reading(later)], later, { startedAt: later - 5000 }).gaps).toEqual([{ from: T0 + HOUR, to: later, closed: true }]);
    const slept = fold(before, [reading(later)], later, { startedAt: T0 - DAY });
    expect(slept.gaps[0]?.closed).toBe(false);
    expect(runs(slept.slots, slept.gaps)).toHaveLength(2);
    // A gap of a quarter of an hour inside one half hour is still two slots days later.
    const short = grown([...looks(T0, T0 + 5 * MINUTE), reading(T0 + 20 * MINUTE), reading(T0 + 25 * MINUTE)]);
    const old = fold(short, [], T0 + 3 * DAY);
    expect(old.slots).toHaveLength(2);
    expect(runs(old.slots, old.gaps)).toHaveLength(2);
  });
  it("goes on after the clock was put back", () => {
    const r = grown(looks(T0, T0 + 5 * HOUR)), t = T0 + HOUR + 7 * MINUTE;
    expect(must(fold(r, [reading(t)], t).slots.at(-1)).to).toBe(t);
  });
  it("leaves out rows it cannot read, and reads nothing from something else", () => {
    const k = pack(grown(looks(T0, T0 + HOUR)));
    expect(must(unpack({ ...k, slots: [null, ["x"], ...k.slots] })).slots).toHaveLength(k.slots.length);
    for (const v of [null, 3, "x", {}, { v: 2 }]) expect(unpack(v)).toBeNull();
  });
  it("names parts without an address, a file or an id", () => {
    expect(["host", "webview", "webview:dev.mini.agent", "service:dev.mini.browser/abc", "engine:dev.mini.engine.chromium", "terminal", "other"].map(partName))
      .toEqual(["Mini", "Web pages", "Agent pages", "Browser helper", "Chromium engine", "Terminals", "Helper programs"]);
    expect(partName("webview:https://bank.example/me")).not.toMatch(/bank|http/);
  });
});

describe("reading it", () => {
  const spike = (t: number) => t >= T0 - 3 * HOUR && t <= T0 - 2 * HOUR;
  const day = grown(looks(T0 - DAY, T0, (t) => (spike(t) ? reading(t, 1500, 4, 1300) : reading(t, 600 + ((t / MINUTE) % 40)))));
  it("says what is usual only after some hours, and is not moved by one spike", () => {
    expect(usualOf(grown(looks(T0, T0 + HOUR)).slots, "mem")).toBeNull();
    const u = must(usualOf(day.slots, "mem"));
    expect(u.high / MB).toBeLessThan(700);
    expect([besideUsual(1500 * MB, u, "mem"), besideUsual(610 * MB, u, "mem"), besideUsual(300 * MB, u, "mem")]).toEqual(["much more than usual", "about usual", "less than usual"]);
  });
  it("finds the unusual hour, its highest point and the part that did it, and nothing in an ordinary day", () => {
    const odd = unusualIn(day.slots, day.gaps, "mem", usualOf(day.slots, "mem"));
    expect(odd).toHaveLength(1);
    expect(odd[0]).toMatchObject({ mostly: "Web pages" });
    expect(must(odd[0]).to - must(odd[0]).from).toBeCloseTo(HOUR, -5);
    expect(midOf(must(highest(day.slots, "mem")))).toBeLessThan(T0 - HOUR);
    expect(unusualIn(day.slots, day.gaps, "cpu", usualOf(day.slots, "cpu"))).toEqual([]);
  });
  it("compares two moments in plain words, the earlier one first whichever was chosen first", () => {
    const quiet = must(day.slots.at(-1)), busy = must(day.slots.find((s) => spike(s.to)));
    const words = compareWords(quiet, busy, T0);
    expect(words).toBe(compareWords(busy, quiet, T0));
    expect(words).toMatch(/^12:00 PM: \d+ MB less memory than 9:0\d AM, mostly Web pages\. It was 6\d\d MB, down from 1\.46 GB\. The processor was about as busy\.$/);
    expect(compareWords(quiet, must(day.slots.at(-3)), T0)).toMatch(/about the same memory at both times/);
  });
  it("offers a longer range once there is more to see, fills the width while young, and moves within the record", () => {
    const young = grown(looks(T0 - 30 * MINUTE, T0));
    expect(rangesFor(young, T0)).toEqual(["hour"]);
    expect(windowOf(young, "hour", null, T0)).toEqual({ from: T0 - 30 * MINUTE, to: T0 });
    expect(rangesFor(day, T0)).toEqual(["hour", "day"]);
    const first = must(day.slots[0]).from;
    expect(windowOf(day, "hour", first - DAY, T0)).toEqual({ from: first, to: first + HOUR });
    expect(windowOf(day, "hour", T0 + DAY, T0).to).toBe(T0);
    expect(timeTicks({ from: T0 - DAY, to: T0 }, 8).map((k) => new Date(k.t).getHours())).toEqual([12, 15, 18, 21, 0, 3, 6, 9, 12]);
  });
  it("says yesterday by the calendar, also when the clocks change", () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      // The clocks go forward on Sunday 8 March 2026, and back on Sunday 1 November.
      const at = (m: number, d: number, h: number, min = 0) => new Date(2026, m - 1, d, h, min).getTime();
      expect([dayWord(at(3, 8, 12), at(3, 9, 0, 30)), dayWord(at(3, 7, 23, 45), at(3, 9, 0, 30))]).toEqual(["yesterday", "Saturday"]);
      expect(dayWord(at(10, 31, 12), at(11, 1, 23, 30))).toBe("yesterday");
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
  it("writes a spreadsheet table with gaps named and no cell that runs", () => {
    const r: UseRecord = { ...fold(day, [reading(T0 + 9 * HOUR)], T0 + 9 * HOUR, { startedAt: T0 + 9 * HOUR - 1 }) };
    must(r.slots[0]).parts.push({ name: "=cmd()", cpu: 1, mem: MB });
    const lines = toCsv(r).slice(0, -2).split("\r\n");
    expect(lines).toHaveLength(r.slots.length + 2);
    expect(lines[0]).toMatch(/^\ufeffFrom,To,Minutes,Memory \(MB\)/);
    expect(new Set(lines.map((l) => l.split(",").length)).size).toBe(1);
    expect(lines.filter((l) => l.endsWith("Nothing recorded: Mini was closed"))).toHaveLength(1);
    expect(lines[0]).toContain("'=cmd()");
    expect(csvName(T0)).toBe("mini-use-2026-03-03.csv");
  });
});

/** What the host's calls take here. */
interface Args { keys: string[]; checks: Record<string, { present: boolean; value?: unknown }>; entries: Record<string, unknown>; since?: number; every?: number }
/** The host: its last 150 readings, the app's storage and the schedule. */
function host() {
  const kv = new Map<string, unknown>(), calls: string[] = [];
  const h = { kv, calls, now: T0, ring: [] as Sample[], schedules: [] as Record<string, unknown>[], refuse: false, started: T0 - DAY, lose: 0,
    cap: (async (c: string, op: string, a: Args) => {
      calls.push(`${c}/${op}`);
      if (c === "storage.kv" && op === "getMany") return { values: Object.fromEntries(a.keys.filter((k: string) => kv.has(k)).map((k: string) => [k, structuredClone(kv.get(k))])) };
      if (op === "compareExchangeMany") {
        if (h.lose-- > 0) { kv.set("use.turn", ((kv.get("use.turn") as number) ?? 0) + 1); return { swapped: false }; }
        for (const [k, v] of Object.entries(a.checks)) if (v.present !== kv.has(k) || (v.present && v.value !== kv.get(k))) return { swapped: false };
        for (const [k, v] of Object.entries(a.entries)) kv.set(k, structuredClone(v));
        return { swapped: true };
      }
      if (c === "schedule") { if (op === "set") h.schedules = [{ ...a, enabled: true, spec: { kind: "every", minutes: a.every } }]; if (op === "remove") h.schedules = []; return { schedules: h.schedules }; }
      if (h.refuse) throw Object.assign(new Error("no"), { code: "capability_not_granted" });
      if (op === "history") { h.ring = [...h.ring, reading(h.now)].slice(-150); return { samples: h.ring.filter((s) => s.t > (a.since ?? 0)).map((s) => ({ t: s.t, cpu: s.cpu, rssBytes: s.mem, g: s.g })) }; }
      if (op === "snapshot") return { t: h.now, uptimeMs: h.now - h.started };
      if (op === "disk") return { scannedAt: h.now, totalBytes: 2048 * MB };
      return {};
    }) as never,
  };
  const ctx = { actor: { kind: "app", appId: "dev.mini.sysmon" }, settings: {}, cap: h.cap } as never;
  return { h, ctx, tick: (minutes = 5) => { h.now += minutes * MINUTE; return recordLook(ctx, h.now); } };
}

describe("recording while the page is closed", () => {
  it("looks every five minutes but writes twice an hour, and never walks the folders more than every few hours", async () => {
    const { h, tick } = host();
    let wrote = 0;
    for (let i = 0; i < 12 * 6; i++) { const r = await tick(); if (r.recorded) wrote++; else expect(r.nothingToDo).toBe(true); }
    expect(wrote).toBeGreaterThanOrEqual(12);
    expect(wrote).toBeLessThanOrEqual(13);
    expect(h.calls.filter((c) => c === "host.metrics/disk").length).toBeLessThanOrEqual(3);
    expect(h.calls).not.toContain("host.metrics/snapshot");
    const r = must((await load(h.cap)).record);
    expect(r.gaps).toEqual([]);
    expect(r.slots.at(-1)?.disk).toBe(2048 * MB);
  });
  it("writes sooner when Mini is about to forget readings, and says Mini was closed after a restart", async () => {
    const { h, tick } = host();
    await tick();
    h.ring = Array.from({ length: 150 }, (_, i) => reading(h.now + (i + 1) * 1000));
    expect((await tick()).recorded).toBe(true);
    h.ring = []; h.started = h.now + 8 * HOUR;
    expect((await tick(8 * 60 + 5)).recorded).toBe(true);
    expect(must((await load(h.cap)).record).gaps).toMatchObject([{ closed: true }]);
  });
  it("a night's sleep is not taken for Mini being closed, though Mini's count of how long it runs stands still meanwhile", async () => {
    const { h, tick } = host();
    // Started an hour before the lid was closed.
    h.started = h.now - HOUR;
    while (!(await tick()).recorded) { /* until the last reading is written */ }
    h.started += 8 * HOUR;
    expect((await tick(8 * 60 + 5)).recorded).toBe(true);
    expect(must((await load(h.cap)).record).gaps).toMatchObject([{ closed: false }]);
  });
  it("goes on when the computer's clock is put back", async () => {
    const { h, tick } = host();
    for (let i = 0; i < 8; i++) await tick();
    // Set a day ahead for a while, and put right.
    h.now += DAY;
    // The last look before that wrote everything it knew.
    while (!(await tick()).recorded || must((await load(h.cap)).record).last < h.now) { /* once more */ }
    h.now -= DAY;
    const right = h.now;
    for (let i = 0; i < 8; i++) await tick();
    const r = must((await load(h.cap)).record);
    expect(must(r.slots.at(-1)).to).toBeGreaterThan(right);
    expect(r.slots.every((s) => s.to <= h.now)).toBe(true);
  });
  it("takes its turn again when another window wrote first", async () => {
    const { h, tick } = host();
    h.lose = 1;
    expect((await tick()).recorded).toBe(true);
    expect(h.kv.has(RECORD_KEY)).toBe(true);
  });
  it("stops its schedule when recording is off or Mini's resource use was taken back, and is only for itself", async () => {
    const off = host();
    await turn(off.h.cap, false, T0);
    await keepSchedule(off.h.cap, true);
    expect(off.h.schedules).toMatchObject([{ id: "record", action: "sysmon.record.v1", every: 5 }]);
    expect(await off.tick()).toEqual({ recorded: false, nothingToDo: true });
    expect(off.h.schedules).toEqual([]);
    expect(off.h.calls).not.toContain("host.metrics/history");
    const lost = host();
    await keepSchedule(lost.h.cap, true);
    lost.h.refuse = true;
    await expect(lost.tick()).rejects.toMatchObject({ code: "capability_not_granted" });
    expect(lost.h.schedules).toEqual([]);
    // A press of the person's own, in Remote or the command bar, is one more look.
    await expect(recordLook({ actor: { kind: "user" }, settings: {}, cap: off.h.cap, log: () => {} } as never, off.h.now)).resolves.toHaveProperty("recorded");
    await expect(recordLook({ actor: { kind: "agent", appId: "dev.mini.sysmon" }, settings: {}, cap: lost.h.cap } as never)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("leaves out what Mini used while recording was off, and forgets everything when it is cleared", async () => {
    const { h, tick } = host();
    for (let i = 0; i < 7; i++) await tick();
    const end = must((await load(h.cap)).record).slots.at(-1)?.to;
    for (let i = 0; i < 6; i++) { h.now += 5 * MINUTE; h.ring.push(reading(h.now, 2000)); }
    await turn(h.cap, true, h.now);
    h.now += 5 * MINUTE;
    const r = (await look(h.cap, { now: h.now, every: 0, disk: null })).record;
    expect(Math.max(...r.slots.map((s) => s.memTop))).toBe(600 * MB);
    expect(r.gaps).toMatchObject([{ from: end, closed: false }]);
    await clear(h.cap, h.now);
    h.now += 5 * MINUTE;
    expect((await look(h.cap, { now: h.now, every: WRITE_BACKGROUND })).record.slots).toHaveLength(1);
  });
  it("answers the Agent in words, and says so when there is nothing", async () => {
    const { h, ctx, tick } = host();
    expect((await lookBack({}, ctx, h.now)).text).toMatch(/Nothing is recorded yet/);
    for (let i = 0; i < 12 * 5; i++) await tick();
    const a = await lookBack({ days: 1 }, ctx, h.now);
    expect(a.text).toMatch(/^Mini usually uses about 600 MB of memory\./);
    expect(a.highest?.parts[0]?.name).toBe("Web pages");
    await expect(lookBack({ days: 30 }, ctx, h.now)).rejects.toMatchObject({ code: "invalid_input" });
  });
});
