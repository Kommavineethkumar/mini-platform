import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorProblem, readingProblem } from "./core/health";
import { failed, settle } from "./core/step";
import { problemWords, seenWords, troubleNotice, troubleOf, worthNotice } from "./core/trouble";
import { DAY, HOUR, MINUTE, type Memory, type ProblemCode, type Reading, type Watch } from "./core/types";
import { WATCH_KV } from "./store";
import { TICK_ACTION, watchActions, type Ctx } from "./worker";
import { NEVER_KV_KEY } from "../core/lookAgain";

const T0 = new Date(2026, 11, 24, 9, 0, 0).getTime();
const watch = (more: Partial<Watch> = {}): Watch => ({
  id: "w_1", url: "https://shop.example/tickets?key=secret", title: "Tickets", ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "notice", allowModel: false,
  owner: { kind: "person" }, status: "on", createdAt: T0, updatedAt: T0, until: T0 + 90 * DAY, nextAt: T0 + HOUR, lastAt: T0, lastOkAt: T0, fails: 0, matches: 0, met: false, ...more,
});
const prose = Array.from({ length: 14 }, (_, i) => `Line ${"abcdefghijklmn"[i]} says something of its own about the concert hall and all of its many rooms.`);
const page = (lines: string[], more: Partial<Reading> = {}): Reading => ({ url: "https://shop.example/tickets", title: "Tickets", lines, extra: [], data: [], password: false, via: "fetch", ...more });
const was = (more: Partial<Memory> = {}): Memory => ({ lines: prose, at: T0, via: "fetch", url: "https://shop.example/tickets", ...more });
/** The watch after failing with these reasons, one each time it is due. */
const failing = (codes: ProblemCode[], w = watch()): Watch => codes.reduce((x, code) => failed(x, code, { now: x.nextAt ?? T0, ms: 1 }).watch, w);

describe("what stands in the way", () => {
  const asked = "https://shop.example/tickets";
  it("is another page only when the address used to stay where it was", () => {
    const other = page(["A wholly different page about boats and nothing else", ...prose.map((l) => l.replace("concert hall", "harbour"))], { url: "https://shop.example/boats" });
    expect(readingProblem(other, asked, was())).toBe("moved");
    expect(readingProblem(other, asked, was({ url: "https://shop.example/yesterday" }))).toBeNull(); // "latest" leads on every time: news
    expect(readingProblem(page(prose, { url: "https://tickets.example/hall" }), asked, was())).toBeNull(); // the same page, moved house
    expect(readingProblem(other, asked)).toBeNull(); // a first look has nothing to go by
  });
  it("is not a page that speaks of errors, sign-ins or robots, or has a small form on it", () => {
    const long = [...prose, ...prose.map((l) => `${l} Again.`)];
    for (const title of ["404 ways to say hello", "Page not found: a history", "Are you a robot?"]) expect(readingProblem(page(long, { title }), asked)).toBeNull();
    expect(readingProblem(page(long, { check: "box", password: true }), asked)).toBeNull();
    expect(readingProblem(page(prose, { check: "page", password: true }), asked, was())).toBeNull(); // all of it is there
  });
  it("is told from the host's own words when no answer came", () => {
    const e = (code: string, message = "", reason?: string) => errorProblem({ code, message, ...(reason ? { detail: { reason } } : {}) });
    expect([
      e("timeout"), e("upstream_error", "could not reach `a.example`: no such address"), e("upstream_error", "could not reach `a.example`: io: Connection refused"),
      e("upstream_error", "bad certificate", "certificate"), e("upstream_error", "the response is larger than 10 MB"), e("forbidden", "`a` resolves to a private network address"),
      e("denied_by_rule"), e("capability_not_granted"), e("internal"), errorProblem(undefined),
    ]).toEqual(["slow", "no_site", "offline", "unsafe", "too_large", "not_public", "not_allowed", "not_allowed", "mini_error", "mini_error"]);
  });
});

describe("the words", () => {
  const codes: ProblemCode[] = ["no_connection", "offline", "no_site", "unsafe", "slow", "site_error", "gone", "moved", "refused", "human_check", "slow_down", "sign_in", "not_a_page", "too_large", "empty", "looks_wrong", "part_gone", "not_public", "never_kept", "blocked", "not_allowed", "mini_error", "no_model", "model_failed"];
  it("say for every reason what happened and what to do, short and without a code", () => {
    for (const code of codes) {
      const t = troubleOf({ code }, "https://www.shop.example/tickets");
      for (const s of [t.title, t.says, t.todo]) {
        expect(s).not.toMatch(/[_{}!—]|\b[45]\d\d\b|undefined/);
        expect(s.split(" ").length).toBeLessThanOrEqual(18);
      }
      expect(t.says).toBe(problemWords(code));
      expect(t.says).toMatch(/\.$/);
    }
    expect(troubleOf({ code: "sign_in" }, "https://www.shop.example/a").title).toBe("shop.example asks for a sign-in");
  });
  it("name where a page moved to, without what the address carries", () => {
    expect(troubleOf({ code: "moved", to: "https://shop.example/new/tickets?session=abc#x" }, "https://shop.example/a")).toMatchObject({ says: "The address leads to shop.example/new/tickets now.", fix: { do: "follow", label: "Watch the new page" } });
    expect(troubleOf({ code: "moved" }, "https://shop.example/a").fix).toEqual({ do: "open", label: "Open page" });
  });
});

describe("when the page was last really seen", () => {
  it("is on every watch, also one that fails", () => {
    expect(seenWords(watch({ lastOkAt: undefined }), T0)).toEqual({ checkedSays: "Not checked yet" });
    expect(seenWords(watch(), T0 + 5 * MINUTE)).toEqual({ checkedSays: "Checked 5 min ago" });
    expect(seenWords(failing(["gone", "gone"]), T0 + 2 * DAY)).toEqual({ checkedSays: "Last checked 2 days ago" });
    expect(seenWords(watch({ status: "paused" }), T0 + 30 * HOUR)).toEqual({ checkedSays: "Last checked yesterday" });
  });
  it("says why nothing was checked while the computer was asleep, and afterwards when that was", () => {
    const morning = T0 + 22 * HOUR;
    expect(seenWords(watch(), T0 + 2 * HOUR).note).toBeUndefined();
    expect(seenWords(watch(), morning)).toEqual({ checkedSays: "Last checked 22 h ago", note: "Mini was closed or locked, background work was paused, or the computer was asleep." });
    expect(seenWords(watch(), morning, "data").note).toBe("Checks go on tomorrow. Today’s data for them is used up.");
    const back = settle(watch(), { verdict: { met: false } }, page(prose), { met: false }, { now: morning, ms: 1 }).watch;
    expect(back.gap).toEqual({ from: T0, to: morning });
    expect(seenWords(back, morning + MINUTE)).toMatchObject({ checkedSays: "Checked 1 min ago", note: expect.stringMatching(/^Not checked between .+ and .+\.$/) });
    // Pausing is the person's own choice, not a gap.
    expect(settle(watch({ updatedAt: morning - MINUTE }), { verdict: { met: false } }, page(prose), { met: false }, { now: morning, ms: 1 }).watch.gap).toBeUndefined();
  });
});

describe("when it is worth a notice", () => {
  it("at the second look for what will not pass, within the hour", () => {
    const once = failing(["sign_in"]), twice = failing(["sign_in", "sign_in"]);
    expect(worthNotice(once, once.lastAt as number)).toBe(false);
    expect(worthNotice(twice, twice.lastAt as number)).toBe(true);
    expect((twice.lastAt as number) - (once.lastAt as number)).toBeLessThanOrEqual(HOUR);
    expect(worthNotice(failing(["blocked"]), T0 + HOUR)).toBe(true); // the organization's word needs no second look
  });
  it("after a few hours for what may pass, whatever the reason was each time", () => {
    const w = failing(["offline", "site_error", "slow"]), first = w.problem?.first as number;
    expect(worthNotice(w, first + 3 * HOUR)).toBe(false);
    expect(worthNotice(w, first + 4 * HOUR)).toBe(true);
    expect(worthNotice(failing(["offline", "offline", "offline"], watch({ every: 10080 })), T0 + HOUR + DAY)).toBe(true); // a weekly one within a day
  });
  it("never for a lost connection, a watch that tells nobody or a paused one", () => {
    const lost = failing(Array<ProblemCode>(20).fill("no_connection"));
    expect(lost.fails).toBe(0);
    expect(worthNotice(lost, T0 + 5 * DAY)).toBe(false);
    for (const more of [{ tell: "quiet" }, { tell: "off" }, { status: "paused" }] as Partial<Watch>[]) expect(worthNotice({ ...failing(["gone", "gone"]), ...more }, T0 + 5 * DAY)).toBe(false);
  });
  it("once, once more a week later, and then no more", () => {
    let w = failing(["gone", "gone"]);
    w = { ...w, noticed: { at: T0, lasting: true, times: 1 } };
    expect([1, 6, 7, 30].map((d) => worthNotice(w, T0 + d * DAY))).toEqual([false, false, true, true]);
    expect(worthNotice({ ...w, noticed: { at: T0, lasting: true, times: 2 } }, T0 + 60 * DAY)).toBe(false);
  });
  it("again at once when the site was only down before and now the page is gone", () => {
    const down = { ...failing(["offline", "offline", "offline"]), noticed: { at: T0, lasting: false, times: 1 } };
    expect(worthNotice(down, T0 + DAY)).toBe(false);
    expect(worthNotice(failing(["gone", "gone"], down), T0 + DAY)).toBe(true);
  });
  it("names one page and its reason, or counts them", () => {
    const one = failing(["sign_in", "sign_in"]);
    expect(troubleNotice([one])).toBe("Mini can’t check “Tickets”. shop.example asks for a sign-in.");
    expect(troubleNotice([one, { ...one, title: "Say “yes” now" }, { ...one, title: "" }, one])).toBe("Mini can’t check 4 pages you watch: “Tickets”, “Say \"yes\" now”, “shop.example” and more.");
  });
});

// ------------------------------------------------------------------ over a day, through the worker

let clock = T0;
type Site = { status?: number; body?: string; url?: string } | { code: string; message?: string };
const good = (inner = "") => ({ body: `<html><head><title>Page</title></head><body>${prose.map((l) => `<p>${l}</p>`).join("")}${inner}</body></html>` });
const DEAD = { code: "upstream_error", message: "could not reach" };
function mini(sites: Record<string, Site>, policy?: Ctx["policy"]) {
  const kv = new Map<string, unknown>(), toasts: any[] = [], asked: string[] = [];
  const cap = async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/compareExchangeMany": for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v)); return { swapped: true };
      case "net.fetch/request": {
        asked.push(args.url);
        const site = sites[new URL(args.url).hostname] as Site;
        if ("code" in site) throw Object.assign(new Error(site.message), { code: site.code });
        return { status: 200, url: args.url, headers: { "content-type": "text/html" }, size: 1000, ...site };
      }
      case "schedule/list": return { schedules: [] };
      case "schedule/set": return {};
      case "notify/toast": toasts.push({ at: clock, ...args }); return {};
      default: throw Object.assign(new Error("not here"), { code: "unsupported_role" });
    }
  };
  const ctx: Ctx = { cap, actor: { kind: "user" }, ...(policy ? { policy } : {}) };
  const watches = () => (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches;
  return {
    kv, toasts, asked, sites, ctx, watches, code: () => watches().map((w) => w.problem?.code),
    watchAll: async (every = 60, tell?: string) => { for (const host of Object.keys(sites)) await watchActions["browser.watch.create.v1"]({ url: `https://${host}/page`, every, ...(tell ? { tell } : {}) }, ctx); },
    /** The host's own schedule, every 15 minutes. */
    run: async (hours: number) => { for (let i = 0; i < hours * 4; i++) { clock += 15 * MINUTE; await watchActions[TICK_ACTION]({}, ctx); } },
    list: async () => (await watchActions["browser.watch.list.v1"]({}, ctx)).watches,
  };
}
const hosts = (n: number, site: () => Site) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}.example`, site()]));

describe("a bad day", () => {
  beforeEach(() => { clock = T0; vi.spyOn(Date, "now").mockImplementation(() => clock); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("ten pages that ask for a sign-in are one notice", async () => {
    const m = mini(hosts(10, good));
    await m.watchAll();
    for (const h of Object.keys(m.sites)) m.sites[h] = { status: 401, body: "" };
    await m.run(24);
    expect(m.toasts).toHaveLength(1);
    expect(m.toasts[0].text).toBe("Mini can’t check 10 pages you watch: “Page”, “Page”, “Page” and more.");
  });
  it("a site put on the list Mini never keeps is not asked again or spoken of, and one a page leads to is said once", async () => {
    const m = mini(hosts(2, good));
    await m.watchAll();
    m.kv.set(NEVER_KV_KEY, { v: 1, hosts: ["s0.example", "diary.example"] });
    m.sites["s1.example"] = { status: 302, url: "https://s1.example/page", headers: { location: "https://diary.example/x" }, body: "" } as Site;
    m.sites["diary.example"] = good();
    m.asked.length = 0;
    await m.run(24);
    expect(m.code()).toEqual(["never_kept", "never_kept"]);
    expect(m.asked).not.toContain("https://s0.example/page");
    expect(m.toasts.map((t) => t.text)).toEqual(["Mini can’t check “Page”. This page leads to a site Mini never keeps."]);
  });
  it("a night without a connection is no notice, no mark against any page, and no lost change", async () => {
    const m = mini(hosts(5, good));
    await m.watchAll(60, "notice");
    for (const h of Object.keys(m.sites)) m.sites[h] = DEAD;
    await m.run(10);
    expect(m.toasts).toEqual([]);
    expect(new Set(m.code().filter(Boolean))).toEqual(new Set(["no_connection"]));
    expect(m.watches().every((w) => w.fails === 0)).toBe(true);
    expect((await m.list()).find((w) => w.problem)?.trouble?.title).toBe("No connection");
    for (const h of Object.keys(m.sites)) m.sites[h] = good("<p>An extra show was added on Friday evening</p>");
    await m.run(1);
    expect(m.code()).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(m.toasts.map((t) => t.text)).toEqual([expect.stringContaining("5 pages you watch changed")]);
  });
  it("a page that breaks at night is told of when quiet hours end, though its own next look is at night again", async () => {
    clock = new Date(2026, 11, 24, 23, 0, 0).getTime();
    const m = mini(hosts(1, good)), woken: unknown[] = [], cap = m.ctx.cap;
    m.ctx.cap = async (c, op, args) => { if (c === "schedule" && op === "set" && args?.id === "watch.updates") woken.push(args.cron); return cap(c, op, args); };
    await m.watchAll();
    m.sites["s0.example"] = { status: 404, body: "" };
    await m.run(6);
    expect(m.toasts).toEqual([]);
    const eight = new Date(2026, 11, 25, 8, 0, 0);
    expect(woken.at(-1)).toBe(`${eight.getUTCMinutes()} ${eight.getUTCHours()} * * *`);
    clock = eight.getTime();
    await watchActions["browser.watch.updates.tell.v1"]({}, m.ctx);
    expect(m.toasts.map((t) => t.text)).toEqual([expect.stringMatching(/^Mini can’t check “Page”/)]);
  });
  it("one dead site among good ones is that site's trouble, said after some hours", async () => {
    const m = mini(hosts(3, good));
    await m.watchAll();
    m.sites["s1.example"] = DEAD;
    await m.run(3);
    expect(m.code()).toEqual([undefined, "offline", undefined]);
    expect(m.toasts).toEqual([]);
    await m.run(20);
    expect(m.toasts.map((t) => t.text)).toEqual(["Mini can’t check “Page”. s1.example did not answer."]);
    expect(m.toasts[0].view.params).toEqual({ url: "https://s1.example/page" });
  });
  it("pages that break one after another in a bad hour do not make a notice each", async () => {
    const m = mini(hosts(4, good));
    await m.watchAll(15);
    for (const h of Object.keys(m.sites)) { m.sites[h] = { status: 404, body: "" }; await m.run(0.5); }
    await m.run(10);
    expect(m.toasts.length).toBeLessThan(4);
    for (let i = 1; i < m.toasts.length; i++) expect(m.toasts[i].at - m.toasts[i - 1].at).toBeGreaterThanOrEqual(HOUR);
    expect(m.watches().every((w) => w.noticed?.times === 1)).toBe(true); // each was named once
  });
  it("a page that comes and goes all day is said once that day", async () => {
    const m = mini({ "a.example": good() });
    await m.watchAll();
    for (let i = 0; i < 5; i++) {
      m.sites["a.example"] = { status: 401, body: "" };
      await m.run(3);
      m.sites["a.example"] = good();
      // The next look is a day away once the reason is sure, so the person looks.
      await watchActions["browser.watch.check.v1"]({ id: m.watches()[0]?.id }, m.ctx);
      expect(m.code()).toEqual([undefined]);
    }
    expect(m.toasts).toHaveLength(1);
  });
  it("a check for people is asked for again an hour later, then once a day, and never opened out of sight", async () => {
    const m = mini({ "a.example": good() });
    await m.watchAll();
    m.sites["a.example"] = { status: 403, body: "<html><script>window._cf_chl_opt={}</script><p>Just a moment</p></html>" };
    m.asked.length = 0;
    await m.run(72);
    expect(m.code()).toEqual(["human_check"]);
    expect(m.asked.length).toBeLessThanOrEqual(4);
    expect(m.toasts).toHaveLength(1);
  });
  it("a page the organisation blocks is never asked for, and is back when it allows it", async () => {
    const m = mini({ "a.example": good() });
    await m.watchAll();
    m.asked.length = 0;
    m.ctx.policy = { browser: { blockedDomains: ["a.example"] } };
    await m.run(6);
    expect(m.code()).toEqual(["blocked"]);
    expect(m.asked).toEqual([]);
    expect(m.toasts.map((t) => t.text)).toEqual(["Mini can’t check “Page”. Your organisation does not allow this page."]);
    m.ctx.policy = {};
    await m.run(2);
    expect(m.code()).toEqual([undefined]);
  });
  it("a check that breaks inside Mini, or that it may not make, is a reason like any other", async () => {
    const m = mini(hosts(2, good));
    await m.watchAll();
    Object.assign(m.sites, { "s0.example": { code: "internal" }, "s1.example": { code: "denied_by_rule" } });
    await m.run(2);
    expect(m.code()).toEqual(["mini_error", "not_allowed"]);
  });
});
