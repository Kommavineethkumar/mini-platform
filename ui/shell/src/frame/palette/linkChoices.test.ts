import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { ADDRESS_ID, GET_LINK, SNOOZE_LINK, WATCH_LINK, type WatchRow, getFromForm, getQuestion, isLinkRow, linkOf, linkRows, linkVerb, pickForm, readLink, readUntil, readWatch, rowFromPick, snoozeRows, watchForm, watchFromForm, watchQuestion, watchRows } from "./linkChoices";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
/** A Thursday. */
const NOW = at(2026, 12, 24, 11, 20);
const SNOOZE = { id: SNOOZE_LINK, appId: "dev.mini.browser", appName: "Browser", title: "Snooze a link", sideEffect: "local" } as unknown as ActionInfo;
const WATCH = { id: WATCH_LINK, appId: "dev.mini.browser", appName: "Browser", title: "Watch a page", sideEffect: "external" } as unknown as ActionInfo;
const URL_ = "https://example.com/plans";
const rows = (typed: string, actions = [SNOOZE]) => { const ask = readLink(typed); return ask ? linkRows(ask, actions, NOW) : []; };
const titles = (typed: string, actions?: ActionInfo[]) => rows(typed, actions).map((r) => r.title);

it("reads an address typed without https", () => {
  for (const [t, url] of [["example.com", "https://example.com/"], ["www.bbc.co.uk/news", "https://www.bbc.co.uk/news"], ["docs.example.org/a?b=1", "https://docs.example.org/a?b=1"], ["localhost:3000", "http://localhost:3000/"], ["192.168.1.1/admin", "http://192.168.1.1/admin"]] as const) expect(new URL(readLink(t)?.url ?? "about:blank").href, t).toBe(url);
  for (const t of ["notes.md", "main.rs", "index.html", "node.js", "report.v2.pdf", "e.g.", "1.5", "192.168.1.1", "sam@example.com", "example.com is down", "a..com", "-x.com", "localhost"]) expect(readLink(t), t).toBeNull();
});

describe("a link in the launcher", () => {
  it("is a web address alone, or a job and a web address", () => {
    expect(readLink(` ${URL_} `)).toEqual({ url: URL_, job: null, rest: "" });
    expect(readLink(`snooze ${URL_}`)).toEqual({ url: URL_, job: "snooze", rest: "" });
    expect(readLink(`Snooze ${URL_} until friday 9am`)).toEqual({ url: URL_, job: "snooze", rest: "until friday 9am" });
  });
  it("is nothing else: another kind of address, a word", () => {
    for (const t of ["javascript:alert(1)", "file:///etc/hosts", "mini://open?app=x", "snooze", "snooze friday", "snooze javascript:alert(1)"]) expect(readLink(t), t).toBeNull();
  });
  it("is found in a message, without the punctuation around it", () => {
    for (const t of [`${URL_} is nice`, `Hi Sam, have a look at ${URL_}. Thanks!`, `[10:42] Ana: ${URL_}, tell me`, `the plans (${URL_}) are out`, `see <${URL_}> now`, `both ${URL_} and ${URL_}`]) expect(readLink(t), t).toEqual({ url: URL_, job: null, rest: "", amongWords: true });
    expect(readLink("about https://en.example.org/wiki/Mini_(car).")?.url).toBe("https://en.example.org/wiki/Mini_(car)");
  });
  it("is not guessed at: two links, or an address inside another word", () => {
    for (const t of [`${URL_} or https://example.org/`, "open xhttps://example.com now", "see javascript:alert(1) now"]) expect(readLink(t), t).toBeNull();
  });
  it("says the address on both rows when it stood among words, and is only opened when it may sign someone in", () => {
    expect(rows(`look at ${URL_} please`).map((r) => [r.title, r.sub])).toEqual([["Open example.com/plans", "In the Browser"], ["Snooze until tomorrow at 9:00 AM", "example.com/plans"]]);
    expect(rows(`your code: ${URL_}?token=abc123 bye`).map((r) => r.id)).toEqual([ADDRESS_ID]);
  });
  it("shows two choices when pasted, opening it first", () => {
    expect(titles(URL_)).toEqual(["Open example.com/plans", "Snooze until tomorrow at 9:00 AM"]);
    expect(rows(URL_)[0]).toMatchObject({ id: ADDRESS_ID, kind: "web", data: { url: URL_ } });
  });
  it("gives the action the link and the moment, and nothing more", () => {
    const r = linkOf(rows(URL_)[1]);
    expect(r).toMatchObject({ do: "snooze", action: SNOOZE, input: { url: URL_, until: new Date(at(2026, 12, 25, 9)).toISOString() }, made: { kind: "link", appId: "dev.mini.browser", made: "Snoozed until tomorrow at 9:00 AM: example.com/plans" } });
    expect(Object.keys(r?.do === "snooze" ? r.input : {})).toEqual(["url", "until"]);
  });
  it("only opens it when the Browser cannot snooze a link", () => {
    expect(titles(URL_, [])).toEqual(["Open example.com/plans"]);
    expect(titles(`snooze ${URL_} friday`, [])).toEqual(["Open example.com/plans"]);
  });
  it("lists every time after “snooze”, tomorrow first, then a time of one's own", () => {
    expect(titles(`snooze ${URL_}`)).toEqual(["Snooze until tomorrow at 9:00 AM", "Snooze until 8:00 PM", "Snooze until Saturday at 9:00 AM", "Snooze until Monday at 9:00 AM", "Choose when it comes back…", "Open example.com/plans"]);
  });
  it("offers one moment once: on a Friday the weekend is tomorrow", () => {
    const until = snoozeRows(URL_, [SNOOZE], at(2026, 12, 25, 10)).map((r) => linkOf(r)).flatMap((r) => (r?.do === "snooze" ? [r.until] : []));
    expect(new Set(until).size).toBe(until.length);
  });
  it("snoozes until the time that was typed, and asks when it could not read one", () => {
    expect(titles(`snooze ${URL_} until monday 14:30`)[0]).toBe("Snooze until Monday at 2:30 PM");
    const [odd] = rows(`snooze ${URL_} when the sale starts`);
    expect(odd?.title).toBe("Choose when it comes back…");
    expect(linkOf(odd)?.do).toBe("pick");
  });
  it("never offers to keep a link that may sign someone in, and says why when asked to", () => {
    for (const u of ["https://example.com/in?token=abc123", "https://example.com/cb#access_token=abc", "https://sam:pw@example.com/", "https://example.com/magic-link/9f3ab27c1d8e4f60aa", "https://example.com/reset/9f3ab27c1d8e4f60aa"]) {
      expect(rows(u).map((r) => r.id), u).toEqual([ADDRESS_ID]);
      expect(snoozeRows(u, [SNOOZE], NOW), u).toEqual([]);
      const [no] = rows(`snooze ${u} friday`);
      expect(linkOf(no), u).toMatchObject({ do: "say", says: "It may hold a sign-in code. You can still open it." });
    }
  });
  it("still keeps ordinary pages whose address looks a little like that", () => {
    for (const u of ["https://example.com/authors/jane-doe/10-best-cars-of-2024", "https://docs.example.com/document/d/1a2B3c4D5e6F7g8H9i0J/edit", "https://example.com/blog/token-economics-guide-2026", "https://example.com/search?q=login+token"]) expect(rows(u).length, u).toBe(2);
  });
  it("knows its own rows and what Return does with them", () => {
    const all = rows(`snooze ${URL_}`);
    expect(all.every(isLinkRow)).toBe(true);
    expect(isLinkRow({ id: "verb:note", kind: "verb", title: "" })).toBe(false);
    expect(all.flatMap((r) => { const l = linkOf(r); return l ? [linkVerb(l)] : []; })).toEqual(["snooze it", "snooze it", "snooze it", "snooze it", "choose a time"]);
  });
});

describe("a link that comes back again and again", () => {
  const RULES = { ...SNOOZE, input: { type: "object", properties: { url: {}, until: {}, repeat: {} } } } as unknown as ActionInfo;
  const of = (words: string) => linkOf(rows(`snooze ${URL_} ${words}`, [RULES])[0]);
  it("reads the days and the time as a reminder does, and says when it is there first", () => {
    const [first] = rows(`snooze ${URL_} every monday 9am`, [RULES]);
    expect(first).toMatchObject({ title: "Bring it back every Monday at 9:00 AM", sub: "As a tab, first Monday at 9:00 AM" });
    expect(linkOf(first)).toMatchObject({ do: "snooze", input: { url: URL_, until: new Date(at(2026, 12, 28, 9)).toISOString(), repeat: { at: "09:00", days: [1] } }, made: { made: "Comes back every Monday at 9:00 AM: example.com/plans" } });
    const reads: [string, object, number][] = [
      ["every day 8am", { at: "08:00" }, at(2026, 12, 25, 8)], ["every weekday at 5pm", { at: "17:00", days: [1, 2, 3, 4, 5] }, at(2026, 12, 24, 17)],
      ["every mon and thu 9am", { at: "09:00", days: [1, 4] }, at(2026, 12, 28, 9)], ["every month on the 1st at 9am", { at: "09:00", monthDay: 1 }, at(2027, 1, 1, 9)],
    ];
    for (const [words, repeat, until] of reads) expect(of(words), words).toMatchObject({ do: "snooze", repeat, until });
  });
  it("asks instead when a snooze cannot keep the rule, or the Browser here has none", () => {
    for (const w of ["every hour", "every 2 weeks", "every year", "every friday until june"]) expect(of(w)?.do, w).toBe("pick");
    expect(linkOf(rows(`snooze ${URL_} every monday 9am`)[0])?.do).toBe("pick");
  });
  it("can be chosen in the form, which starts at the rule's first time", () => {
    const { fields, values } = pickForm(NOW, RULES), r = { url: URL_, action: RULES };
    expect([fields.map((f) => f.key), values.repeat]).toEqual([["day", "time", "repeat"], "once"]);
    expect(pickForm(NOW, SNOOZE).fields.map((f) => f.key)).toEqual(["day", "time"]);
    const pick = (repeat: string) => { const x = rowFromPick(r, { day: "2026-12-26", time: "09:00", repeat }, NOW); return typeof x === "string" ? x : linkOf(x); };
    expect(pick("weekday")).toMatchObject({ until: at(2026, 12, 28, 9), repeat: { at: "09:00", days: [1, 2, 3, 4, 5] } });
    expect(pick("week")).toMatchObject({ until: at(2026, 12, 26, 9), repeat: { at: "09:00", days: [6] } });
    expect(pick("month")).toMatchObject({ repeat: { at: "09:00", monthDay: 26 } });
    expect(pick("once")).not.toHaveProperty("repeat");
  });
});

describe("watching a link", () => {
  const both = [SNOOZE, WATCH], of = (typed: string) => linkOf(rows(typed, both)[0]) as WatchRow;
  it("stands under opening it once the watcher is here; what this person uses more takes its place", () => {
    expect(titles(URL_, both)).toEqual(["Open example.com/plans", "Watch this page for changes"]);
    const ask = readLink(URL_);
    if (!ask) throw new Error("not a link");
    expect(linkRows(ask, both, NOW, new Map([[`action:${SNOOZE_LINK}`, 3], [`action:${WATCH_LINK}`, 1]])).map((r) => r.title)).toEqual(["Open example.com/plans", "Snooze until tomorrow at 9:00 AM"]);
  });
  it("reads what to look for and how often", () => {
    expect(readWatch("")).toEqual({ ask: "", every: "hour" });
    expect(readWatch("daily")).toEqual({ ask: "", every: "day" });
    expect(readWatch("when it says “Book now” every week")).toEqual({ ask: "when it says “Book now”", every: "week" });
    expect(readWatch("when every seat is sold")).toEqual({ ask: "when every seat is sold", every: "hour" });
    expect(of(`watch ${URL_} when it says "Sold out" every day`).input).toEqual({ url: URL_, ask: 'when it says "Sold out"', tell: "notice", every: "day" });
    expect(of(`watch ${URL_}`).input).toEqual({ url: URL_, every: "hour" });
  });
  it("says what will happen before it starts, and asks for the AI service only where it is needed", () => {
    const plain = watchQuestion(of(`watch ${URL_}`), null);
    expect(plain).toEqual({ sentence: "Mini looks at this page on example.com every hour, as a visitor who is not signed in, for 90 days or until you stop it in Watched pages. It tells you of anything new in the daily summary.", input: { url: URL_, every: "hour" } });
    const words = of(`watch ${URL_} when tickets go on sale`);
    expect(watchQuestion(words, { means: "Tells you when the page says “x”.", needsModel: false, modelReady: null })).toMatchObject({ input: words.input });
    const model = watchQuestion(words, { means: "Reads the page for “x”, with your AI service.", needsModel: true, modelReady: true });
    expect(model).toMatchObject({ sentence: expect.stringMatching(/The page’s text goes to that service\.$/), input: { ...words.input, allowModel: true } });
    expect(watchQuestion(words, { means: "x", needsModel: true, modelReady: false })).toMatch(/^This needs an AI service/);
    expect(watchQuestion(words, null)).toBe("Mini could not read what to look for. Try other words.");
  });
  it("takes both from the form too", () => {
    const r = of(`watch ${URL_}`);
    expect(watchForm(r).values).toEqual({ ask: "", every: "hour" });
    expect(linkOf(watchFromForm(r, { ask: " any news ", every: "month" }))).toMatchObject({ ask: "any news", every: "month", input: { url: URL_, ask: "any news", tell: "notice", every: "month" } });
  });
  it("never keeps a link that may sign someone in", () => {
    expect(watchRows(`${URL_}?token=abc`, both)).toEqual([]);
    expect(linkOf(rows(`watch ${URL_}?token=abc`, both)[0])?.do).toBe("say");
    expect(titles(`watch ${URL_}`, [SNOOZE])).toEqual(["Open example.com/plans"]);
  });
});

describe("the time in plain words", () => {
  const on = (w: string) => readUntil(w, NOW)?.until ?? null;
  it("reads the sidebar's own words as the sidebar does", () => {
    expect(on("tonight")).toBe(at(2026, 12, 24, 20));
    expect(on("until tomorrow")).toBe(at(2026, 12, 25, 9));
    expect(on("this weekend")).toBe(at(2026, 12, 26, 9));
    expect(on("till next week")).toBe(at(2026, 12, 28, 9));
  });
  it("reads a day, a time and a length", () => {
    expect(on("5pm")).toBe(at(2026, 12, 24, 17));
    expect(on("until tomorrow at 14:30")).toBe(at(2026, 12, 25, 14, 30));
    expect(on("for 2 hours")).toBe(NOW + 2 * 3_600_000);
    expect(on("in 3 days")).toBeGreaterThan(at(2026, 12, 27));
  });
  it("reads nothing out of other words", () => {
    for (const w of ["", "when it changes", "friday if it rains"]) expect(on(w), w).toBeNull();
  });
});

describe("one thing from a page", () => {
  const GET = { id: GET_LINK, appId: "dev.mini.browser", appName: "Browser", title: "Get one thing from a page", sideEffect: "external" } as unknown as ActionInfo;
  const all = [SNOOZE, WATCH, GET];
  it("is asked with “get”, a link and what is wanted", () => {
    const [first] = rows(`get ${URL_} price of a day pass`, all);
    expect(first).toMatchObject({ title: "Get from this page: price of a day pass", kind: "verb" });
    expect(linkOf(first)).toMatchObject({ do: "get", input: { url: URL_, ask: "price of a day pass" }, made: { made: "price of a day pass", kind: "answer", url: URL_ } });
    expect(getQuestion({ url: URL_ })).toBe("Mini reads this page on example.com once, as a visitor who is not signed in, and tells you only what you asked for.");
  });
  it("asks what is wanted when it was not said, and what it was given cannot be empty or endless", () => {
    expect(titles(`get ${URL_}`, all)).toEqual(["Get one thing from this page…", "Open example.com/plans"]);
    expect([linkOf(rows(`get ${URL_}`, all)[0])?.do, rows(`get ${URL_}`, all)[0]?.kind]).toEqual(["want", "view"]);
    const from = (ask: string) => getFromForm({ url: URL_, action: GET }, { ask });
    expect([from(" "), from("x".repeat(301))]).toEqual(["Say what you want from the page.", "Use fewer words."]);
    expect(from(" opening hours ")).toMatchObject({ title: "Get from this page: opening hours" });
  });
  it("adds no third row to a pasted link; it is there first for who uses it most", () => {
    expect(titles(URL_, all)).toEqual(["Open example.com/plans", "Watch this page for changes"]);
    const ask = readLink(URL_);
    expect(ask && linkRows(ask, all, NOW, new Map([[`action:${GET_LINK}`, 2]])).map((r) => r.title)).toEqual(["Open example.com/plans", "Get one thing from this page…"]);
  });
  it("is not offered before the Browser can do it, nor for a link that may sign someone in", () => {
    expect(titles(`get ${URL_} hours`, [SNOOZE])).toEqual(["Open example.com/plans"]);
    expect(titles(`get ${URL_}?token=abc123 hours`, all)[0]).toBe("Mini only opens this link");
  });
});

describe("choosing a time", () => {
  it("begins with tomorrow morning and makes the same row", () => {
    const { values } = pickForm(NOW, SNOOZE);
    expect(values).toEqual({ day: "2026-12-25", time: "09:00" });
    const r = rowFromPick({ url: URL_, action: SNOOZE }, { day: "2027-01-04", time: "08:15" }, NOW);
    expect(typeof r === "string" ? r : r.title).toMatch(/^Snooze until .*8:15 AM$/);
  });
  it("says why a time cannot be used", () => {
    expect(rowFromPick({ url: URL_, action: SNOOZE }, { day: "2026-12-24", time: "09:00" }, NOW)).toBe("That time has already passed. Pick a later one.");
    expect(rowFromPick({ url: URL_, action: SNOOZE }, { day: "", time: "" }, NOW)).toBe("Choose a date and a time.");
  });
});
