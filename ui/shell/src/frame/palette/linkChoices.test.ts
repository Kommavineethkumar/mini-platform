import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { ADDRESS_ID, SNOOZE_LINK, isLinkRow, linkOf, linkRows, linkVerb, pickForm, readLink, readUntil, rowFromPick, snoozeRows } from "./linkChoices";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
/** A Thursday. */
const NOW = at(2026, 12, 24, 11, 20);
const SNOOZE = { id: SNOOZE_LINK, appId: "dev.mini.browser", appName: "Browser", title: "Snooze a link", sideEffect: "local" } as unknown as ActionInfo;
const URL_ = "https://example.com/plans";
const rows = (typed: string, actions = [SNOOZE]) => { const ask = readLink(typed); return ask ? linkRows(ask, actions, NOW) : []; };
const titles = (typed: string, actions?: ActionInfo[]) => rows(typed, actions).map((r) => r.title);

describe("a link in the launcher", () => {
  it("is a web address alone, or a job and a web address", () => {
    expect(readLink(` ${URL_} `)).toEqual({ url: URL_, job: null, when: "" });
    expect(readLink(`snooze ${URL_}`)).toEqual({ url: URL_, job: "snooze", when: "" });
    expect(readLink(`Snooze ${URL_} until friday 9am`)).toEqual({ url: URL_, job: "snooze", when: "until friday 9am" });
  });
  it("is nothing else: a sentence with a link, another kind of address, a word", () => {
    for (const t of [`lunch tomorrow 1pm ${URL_}`, `${URL_} is nice`, "javascript:alert(1)", "file:///etc/hosts", "mini://open?app=x", "snooze", "snooze friday", "snooze javascript:alert(1)", "example.com"]) expect(readLink(t), t).toBeNull();
  });
  it("shows two choices when pasted, opening it first", () => {
    expect(titles(URL_)).toEqual(["Open example.com/plans", "Snooze until tomorrow at 9:00 AM"]);
    expect(rows(URL_)[0]).toMatchObject({ id: ADDRESS_ID, kind: "web", data: { url: URL_ } });
  });
  it("gives the action the link and the moment, and nothing more", () => {
    const r = linkOf(rows(URL_)[1]);
    expect(r).toMatchObject({ do: "run", action: SNOOZE, input: { url: URL_, until: new Date(at(2026, 12, 25, 9)).toISOString() }, made: { kind: "link", appId: "dev.mini.browser", made: "Snoozed until tomorrow at 9:00 AM: example.com/plans" } });
    expect(Object.keys(r?.do === "run" ? r.input : {})).toEqual(["url", "until"]);
  });
  it("only opens it when the Browser cannot snooze a link", () => {
    expect(titles(URL_, [])).toEqual(["Open example.com/plans"]);
    expect(titles(`snooze ${URL_} friday`, [])).toEqual(["Open example.com/plans"]);
  });
  it("lists every time after “snooze”, tomorrow first, then a time of one's own", () => {
    expect(titles(`snooze ${URL_}`)).toEqual(["Snooze until tomorrow at 9:00 AM", "Snooze until 8:00 PM", "Snooze until Saturday at 9:00 AM", "Snooze until Monday at 9:00 AM", "Choose when it comes back…", "Open example.com/plans"]);
  });
  it("offers one moment once: on a Friday the weekend is tomorrow", () => {
    const until = snoozeRows(URL_, [SNOOZE], at(2026, 12, 25, 10)).map((r) => linkOf(r)).flatMap((r) => (r?.do === "run" ? [r.until] : []));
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

describe("the time in plain words", () => {
  const on = (w: string) => readUntil(w, NOW);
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
  it("reads nothing out of other words, or out of a time that repeats", () => {
    for (const w of ["", "when it changes", "friday if it rains", "every day at 9", "every monday"]) expect(on(w), w).toBeNull();
  });
});

describe("choosing a time", () => {
  it("begins with tomorrow morning and makes the same row", () => {
    const { values } = pickForm(NOW);
    expect(values).toEqual({ day: "2026-12-25", time: "09:00" });
    const r = rowFromPick({ url: URL_, action: SNOOZE }, { day: "2027-01-04", time: "08:15" }, NOW);
    expect(typeof r === "string" ? r : r.title).toMatch(/^Snooze until .*8:15 AM$/);
  });
  it("says why a time cannot be used", () => {
    expect(rowFromPick({ url: URL_, action: SNOOZE }, { day: "2026-12-24", time: "09:00" }, NOW)).toBe("That time has already passed. Pick a later one.");
    expect(rowFromPick({ url: URL_, action: SNOOZE }, { day: "", time: "" }, NOW)).toBe("Choose a date and a time.");
  });
});
