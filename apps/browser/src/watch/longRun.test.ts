// Watched pages over days, in a second: the real worker against a host whose clock runs as fast as it can. The host's schedule is the
// real one's rules (crates/mini-host/src/schedule.rs) in a few lines: a wake at each minute, an interval counted from its last run, a run
// missed by more than two minutes left out unless it catches up. The pages follow a written plan, so what each watch should say is known.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitEvents } from "./core/eventRoom";
import { WATCH_KV } from "./store";
import type { Watch, WatchEvent } from "./core/types";
import { TICK_ACTION, watchActions, type Ctx } from "./worker";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, KV_MAX = 1024 * 1024;
const prose = (about: string) => Array.from({ length: 8 }, (_, i) => `<p>${about}, paragraph ${"abcdefgh"[i]}: a plain sentence that stays as it is from one day to the next.</p>`).join("");
const html = (title: string, inner: string) => `<html><head><title>${title}</title></head><body><main>${prose(title)}${inner}</main></body></html>`;
type Answer = { status?: number; body?: string; headers?: Record<string, string> } | null;

/** One computer with Mini on it. `pages`: what each address answers at a time; null is no answer at all. */
function computer(start: number, pages: Record<string, (now: number) => Answer>) {
  let clock = start;
  const kv = new Map<string, unknown>(), schedules = new Map<string, { action: string; minutes?: number; cron?: string; next: number }>();
  const notices: { at: number; text: string }[] = [], asked: Record<string, number[]> = {}, errors: string[] = [];
  let most = 0;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  const keep = (k: string, v: unknown) => { const size = Buffer.byteLength(JSON.stringify(v)); if (size > KV_MAX) throw Object.assign(new Error("value too large"), { code: "invalid_input" }); most = Math.max(most, size); kv.set(k, structuredClone(v)); };
  const nextOf = (s: { minutes?: number; cron?: string }, from: number): number => {
    if (s.minutes) return Math.floor(from / MIN) * MIN + s.minutes * MIN;
    const [m, h] = String(s.cron).split(" ").map(Number), d = Math.floor(from / DAY) * DAY + ((h ?? 0) * 60 + (m ?? 0)) * MIN;
    return d > from ? d : d + DAY;
  };
  const cap = async (capability: string, op: string, a: any = {}): Promise<unknown> => {
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(a.key)) ?? null };
      case "storage.kv/getMany": return { values: Object.fromEntries(a.keys.map((k: string) => [k, structuredClone(kv.get(k))])) };
      case "storage.kv/set": keep(a.key, a.value); return {};
      case "storage.kv/compareExchangeMany":
        if (!Object.entries(a.checks).every(([k, c]: [string, any]) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined))) return { swapped: false };
        for (const [k, v] of Object.entries(a.entries)) keep(k, v);
        for (const k of a.deleteKeys ?? []) kv.delete(k);
        return { swapped: true };
      case "net.fetch/request": {
        clock += 400;
        asked[a.url] = [...(asked[a.url] ?? []), clock];
        const r = pages[a.url]?.(clock);
        if (!r) throw Object.assign(new Error("connection refused"), { code: "upstream_error" });
        return { status: 200, url: a.url, size: 1000, ...r, headers: { "content-type": "text/html; charset=utf-8", ...r.headers } };
      }
      case "schedule/list": return { schedules: [...schedules].map(([id, s]) => ({ id, enabled: true, spec: s.cron ? { kind: "cron", expr: s.cron } : { kind: "every", minutes: s.minutes } })) };
      case "schedule/set": { const s = a.cron ? { cron: a.cron } : { minutes: Number.parseInt(a.every, 10) }; schedules.set(a.id, { ...s, action: a.action, next: nextOf(s, clock) }); return {}; }
      case "schedule/remove": schedules.delete(a.id); return {};
      case "notify/toast": notices.push({ at: clock, text: a.text }); return {};
      case "notify/dnd": return { on: false, until: null };
      case "model/models": return { models: [] };
      case "actions.invoke/list": return { actions: [] };
      default: throw Object.assign(new Error(`${capability}/${op}`), { code: "not_found" });
    }
  };
  const ctx = (actor: Ctx["actor"] = { kind: "user" }): Ctx => ({ cap, actor, settings: {}, invoke: async () => ({}), log: (...x) => { errors.push(x.join(" ")); } });
  const due = async (id: string) => {
    const s = schedules.get(id), now = clock;
    if (!s || s.next > now + 1000) return;
    const missed = now - s.next, skip = missed > 2 * MIN && ((!s.cron && (s.minutes ?? 0) < 60) || missed > 18 * HOUR);
    s.next = nextOf(s, now + 1000);
    if (!skip) await (watchActions as any)[s.action]({}, ctx({ kind: "app", appId: "dev.mini.browser" }));
  };
  return {
    cap, keep, notices, asked, errors, now: () => clock, most: () => most,
    /** The computer is on for this long. */
    async on(ms: number) { for (const end = clock + ms; clock < end; ) { clock = Math.max(clock + 1, Math.floor(clock / MIN) * MIN + MIN + 200); for (const id of [...schedules.keys()]) await due(id); } },
    /** Asleep, or Mini closed; or the clock is put on or back. */
    jump(ms: number) { clock += ms; if (ms < 0) for (const s of schedules.values()) if (s.next > nextOf(s, clock + 1000)) s.next = nextOf(s, clock); },
    watch: (input: Record<string, unknown>) => watchActions["browser.watch.create.v1"](input, ctx()),
    events: (ref?: string) => ((kv.get(WATCH_KV.events) as { events: WatchEvent[] } | undefined)?.events ?? []).filter((e) => !ref || e.watch.ref === ref),
    get: (ref: string) => (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches.find((w) => w.ref === ref) as Watch,
  };
}
const zone = process.env.TZ;
beforeEach(() => { process.env.TZ = "Europe/Berlin"; });
afterEach(() => { vi.restoreAllMocks(); if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
const gaps = (at: readonly number[] = []) => at.slice(1).map((t, i) => Math.round((t - (at[i] ?? 0)) / MIN));
const at = (iso: string) => new Date(iso).getTime(), clockOf = (t: number) => new Date(t).toString().slice(0, 21), u = (n: string) => `https://${n}.example/page`;
const steady = () => ({ body: html("Steady", "<p>The same words all day long.</p>") });

describe("over days", () => {
  it("keeps the pace that was asked for, wherever the host's rounds fall between the marks", async () => {
    for (const start of ["2026-10-20T08:00:05Z", "2026-10-20T08:03:20Z", "2026-10-20T08:14:59Z"]) {
      const c = computer(at(start), { [u("a")]: steady, [u("b")]: steady, [u("c")]: steady });
      for (const [n, every] of [["a", "15m"], ["b", "30m"], ["c", "hour"]] as const) await c.watch({ url: u(n), every });
      await c.on(6 * HOUR);
      for (const [n, every] of [["a", 15], ["b", 30], ["c", 60]] as const) {
        const [first = 0, ...rest] = gaps(c.asked[u(n)]);
        expect(first - every).toBeLessThan(5); // from the first look to the first round
        expect(new Set(rest)).toEqual(new Set([every]));
      }
      const alone = computer(at(start), { [u("c")]: steady });
      await alone.watch({ url: u("c"), every: "hour" });
      await alone.on(6 * HOUR);
      expect(new Set(gaps(alone.asked[u("c")]).slice(1))).toEqual(new Set([60]));
    }
  });

  it("looks every morning, also after a look late in the evening, on the day the clocks change and after a trip", async () => {
    const c = computer(at("2026-10-23T08:03:20Z"), { [u("a")]: steady });
    await c.watch({ url: u("a"), every: "day", at: "08:00", ref: "a" });
    await c.on(HOUR);
    c.jump(34 * HOUR); // asleep until Saturday, 21:03
    await c.on(3 * DAY);
    expect(c.asked[u("a")]?.map(clockOf)).toEqual(["Fri Oct 23 2026 10:03", "Sat Oct 24 2026 21:20", "Sun Oct 25 2026 08:05", "Mon Oct 26 2026 08:05", "Tue Oct 27 2026 08:05"]);
    process.env.TZ = "Asia/Kolkata";
    await c.on(2 * DAY);
    expect(c.asked[u("a")]?.slice(5).map(clockOf)).toEqual(["Wed Oct 28 2026 08:05", "Thu Oct 29 2026 08:05"]);
  });

  it("is not silent until the wrong day comes when the clock was a month ahead and is put right", async () => {
    let word = "Closed";
    const c = computer(at("2026-10-20T08:03:20Z"), { [u("a")]: () => ({ body: html("Hall", `<p>${word} for the public today</p>`) }), [u("b")]: steady });
    await c.watch({ url: u("a"), ask: 'when it says "Open"', once: false, tell: "notice", ref: "a", days: 20 });
    await c.watch({ url: u("b"), every: "day", at: "08:00", ref: "b" });
    c.jump(30 * DAY);
    await c.on(90 * MIN);
    expect(c.get("b").status).toBe("on"); // ninety days
    expect(c.get("a").status).toBe("ended"); // twenty: over by the wrong clock
    await watchActions["browser.watch.seen.v1"]({}, { cap: c.cap, actor: { kind: "user" }, settings: {} });
    c.jump(-30 * DAY);
    word = "Open";
    const before = c.now();
    await c.on(3 * HOUR);
    expect(c.get("a").status).toBe("on");
    expect(c.asked[u("a")]?.filter((t) => t >= before && t < before + 3 * HOUR).length).toBeGreaterThanOrEqual(3);
    expect(c.notices.map((n) => n.text)).toEqual(["Hall now says “Open for the public today”."]);
    for (const ref of ["a", "b"]) for (const t of [c.get(ref).lastAt, c.get(ref).createdAt, c.get(ref).nextAt]) expect(t).toBeLessThan(c.now() + DAY);
  });

  it("is back at its pace after a long evening without a connection, also when only one page is watched", async () => {
    let online = true;
    const c = computer(at("2026-10-20T15:03:20Z"), { [u("a")]: () => (online ? steady() : null) });
    await c.watch({ url: u("a"), every: "hour", tell: "notice", ref: "a" });
    online = false; await c.on(7 * HOUR); online = true;
    const back = c.now();
    await c.on(5 * HOUR);
    const looks = c.asked[u("a")]?.filter((t) => t > back) ?? [];
    expect((looks[0] ?? 0) - back).toBeLessThanOrEqual(75 * MIN);
    expect(looks.length).toBeGreaterThanOrEqual(4);
  });

  const downFor = (from: number, to: number, answer: Answer) => (now: number): Answer => (now >= from && now < to ? answer : { body: html("Shop", now >= to ? "<p>The long awaited winter sale has begun today.</p>" : "") });
  it.each([["says that it is down", { status: 503, body: "" }], ["gives no answer", null]] as const)("notices within a sixth of the time, and three hours at most, that a site that %s is back", async (_what, answer) => {
    for (const [every, hours, late, tries] of [["15m", 3, 45, 20], ["15m", 12, 135, 55], ["hour", 6, 75, 10], ["hour", 23, 195, 26], ["hour", 72, 195, 45]] as const) {
      const from = at("2026-12-02T10:20:00Z"), to = from + hours * HOUR, c = computer(at("2026-12-02T08:00:00Z"), { [u("shop")]: downFor(from, to, answer), [u("steady")]: steady });
      await c.watch({ url: u("shop"), ref: "shop", every, tell: "quiet" });
      await c.watch({ url: u("steady"), ref: "steady", every: "15m", tell: "quiet" });
      await c.on(to - c.now() + 5 * HOUR);
      const found = c.events("shop").filter((e) => e.kind === "match").map((e) => Math.round((e.at - to) / MIN)), asked = (c.asked[u("shop")] ?? []).filter((t) => t >= from && t < to).length;
      expect([every, hours, found.length, (found[0] ?? 9999) <= late, asked <= tries]).toEqual([every, hours, 1, true, true]);
      vi.restoreAllMocks();
    }
  });
  it("asks a site that stays down for a month a few times a day, and no more than that when nothing else tells it from a lost connection", async () => {
    const from = at("2026-12-01T08:00:00Z"), dead = (now: number) => (now < from + HOUR ? steady() : null);
    for (const [names, most] of [[["gone0"], 8], [["gone0", "steady"], 8], [["gone0", "gone1"], 24]] as const) {
      const c = computer(from, { [u("gone0")]: dead, [u("gone1")]: dead, [u("steady")]: steady });
      for (const n of names) await c.watch({ url: u(n), ref: n, every: "hour", tell: "quiet" });
      await c.on(30 * DAY);
      const aDay = names.filter((n) => n !== "steady").map((n) => (c.asked[u(n)] ?? []).filter((t) => t > from + 3 * DAY).length / 27);
      expect(aDay.map((n) => [Math.round(n), most])).toEqual(aDay.map(() => [most, most]));
      vi.restoreAllMocks();
    }
  }, 30_000);
  it("goes on when what was found fills the room there is for it", async () => {
    const TA = "சென்னையில் இன்று நடைபெற்ற கூட்டத்தில் புதிய திட்டங்கள் குறித்து விரிவாக விவாதிக்கப்பட்டது மேலும் பல முக்கிய முடிவுகள் எடுக்கப்பட்டன ".repeat(2).slice(0, 199);
    const old = Array.from({ length: 299 }, (_, i): WatchEvent => ({ seq: i + 1, kind: "match", at: at("2026-10-19T08:00:00Z") + i, watch: { id: `w_old${i % 30}`, url: u("old"), title: TA.slice(0, 119), ask: "" }, quote: TA, added: Array(6).fill(TA), gone: Array(6).fill(TA) }));
    let n = 0;
    const c = computer(at("2026-10-20T08:03:20Z"), { [u("a")]: () => ({ body: html("செய்திகள்", Array.from({ length: 6 }, (_, i) => `<p>${"கசடதப"[(n + i) % 5]?.repeat(3 + ((n * 5 + i) % 9))} ${TA}</p>`).join("")) }) });
    expect(() => c.keep("too much", { events: old })).toThrow("too large"); // what the host said of it
    c.keep(WATCH_KV.events, { v: 1, next: 300, events: fitEvents(old, new Set()) });
    await c.watch({ url: u("a"), every: "15m", ref: "a" });
    for (n = 1; n < 12; n++) await c.on(15 * MIN);
    expect(c.events("a").length).toBeGreaterThanOrEqual(10);
    expect(c.events().at(-1)?.added?.length).toBeGreaterThan(3); // the newest keeps its words
    expect(c.errors.filter((e) => /check failed/.test(e))).toEqual([]);
  });

  it("tells of each thing once, never at night, through a week of nights asleep, a lost connection and a page that fails", async () => {
    const start = at("2026-10-22T07:03:20Z"), h = (t: number) => (t - start) / HOUR; // Thursday, 9:03. The clocks change on Sunday.
    const news = (n: number) => `The ${["bridge", "harbour", "library", "orchard", "museum", "station"][n % 6]} ${["opens again", "gets a new roof", "closes early", "wins a prize"][n % 4]}, the council said on its page.`;
    let online = true;
    const page = (f: (t: number) => Answer) => (t: number) => (online ? f(t) : null);
    const c = computer(start, {
      [u("news")]: page((t) => ({ body: html("News", `<p>${news(Math.floor(h(t) / 26))}</p>`) })),
      [u("gig")]: page((t) => ({ body: html("Gig", `<p>${h(t) >= 60.5 ? "Book now, from 40 euros" : "Tickets are not here yet"}</p>`) })), // Saturday, 21:33
      [u("night")]: page((t) => ({ body: html("Night", `<p>${h(t) >= 38 ? "Results are out for everybody" : "No results so far"}</p>`) })), // Friday, 23:03
      [u("shop")]: page((t) => ({ body: html("Shop", `<p>${h(t) >= 100 ? "In stock" : "Sold out"}</p>`) })),
      [u("clock")]: page((t) => ({ body: html("Clock", `<p>It is ${new Date(t).toISOString().slice(11, 19)} now</p><p>${1000 + Math.floor(h(t) * 40)} visitors today</p>`) })),
      [u("down")]: page((t) => (h(t) > 30 && h(t) < 34 ? { status: 503, body: "busy" } : { body: html("Down", `<p>${news(h(t) > 32 ? 3 : 2)}</p>`) })),
      [u("gone")]: page((t) => (h(t) > 50 ? { status: 404, body: "Not found" } : { body: html("Gone", "<p>Here for now.</p>") })),
    });
    await c.watch({ url: u("news"), every: "15m", ref: "news" });
    await c.watch({ url: u("gig"), ask: 'when it says "Book now"', every: "15m", tell: "notice", ref: "gig" });
    await c.watch({ url: u("night"), ask: 'when it says "Results are out"', every: "15m", tell: "notice", ref: "night" });
    await c.watch({ url: u("shop"), ask: 'when it no longer says "Sold out"', every: "hour", tell: "notice", ref: "shop" });
    for (const n of ["clock", "down", "gone"]) await c.watch({ url: u(n), every: "30m", tell: "notice", ref: n });
    for (let day = 0; day < 7; day++) {
      await c.on(5 * HOUR);
      online = day !== 4; await c.on(2 * HOUR); online = true; // Monday afternoon without a connection
      await c.on(7 * HOUR + (day === 1 ? HOUR : 0));
      c.jump((day === 1 ? 8 : 9) * HOUR + 30 * MIN); // the night; Friday goes on past eleven
      await c.on(30 * MIN);
    }
    const count = (ref: string, kind = "match") => c.events(ref).filter((e) => e.kind === kind).length;
    expect({ news: count("news"), gig: count("gig"), night: count("night"), shop: count("shop"), clock: count("clock"), down: count("down"), gone: count("gone") }).toEqual({ news: 6, gig: 1, night: 1, shop: 1, clock: 0, down: 1, gone: 0 });
    expect({ clock: count("clock", "trouble"), gone: count("gone", "trouble") }).toEqual({ clock: 0, gone: 1 });
    for (const n of c.notices) { const hour = new Date(n.at).getHours(); expect(hour >= 8 && hour < 22, `${clockOf(n.at)} ${n.text}`).toBe(true); }
    const said = c.notices.map((n) => n.text), times = (re: RegExp) => said.filter((x) => re.test(x)).length;
    expect({ gig: times(/Gig now says/), night: times(/Night/), shop: times(/Shop no longer says/), clock: times(/Clock/), gone: times(/can’t check “Gone”/) }, said.join("\n")).toEqual({ gig: 1, night: 1, shop: 1, clock: 0, gone: 1 });
    expect(new Set(said).size).toBe(said.length);
    // The news is in one summary a day, and no more than that.
    expect(said.filter((x) => /News/.test(x)).length).toBeLessThanOrEqual(6);
    expect(c.errors.filter((e) => /failed/.test(e))).toEqual([]);
    expect(c.most()).toBeLessThan(100_000);
  });
});
