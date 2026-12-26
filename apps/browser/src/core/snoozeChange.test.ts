import { describe, expect, it } from "vitest";
import { backLine, changedWords, changeLine, defaultLatest, firstLook, GIVE_UP_MS, isSnoozeBack, markText, mayWait, nextLook, nextStep, OPEN_ENDED_MS, QUICK_MS, saidIn, snoozeSaid, stuckKeepsDate, untilWords, type Look, type Wait } from "./snoozeChange";
import { sameSnoozeState, snoozeStateOf } from "./snooze";
import { emptyTabs, restoreTabs, tabsReducer, type TabAction } from "./tabs";
import type { Tab, TabsState } from "./types";

const MIN = 60_000, NOW = new Date(2026, 11, 24, 10).getTime();
const body = Array.from({ length: 12 }, (_, i) => `Paragraph ${"abcdefghijkl"[i]} says something of its own about the concert hall.`);
const page = (...more: string[]) => [...body, ...more];
let t = NOW;
const look = (lines: readonly string[], via = "fetch"): Look => { t += MIN; return { lines, at: t, via }; };
const away = (lines: readonly string[]): Wait => firstLook(NOW, look(lines));
/** The page as it is at each look after the first, until something comes of it. */
function watchIt(first: readonly string[], ...then: (readonly string[])[]) {
  let wait = away(first);
  for (const [i, lines] of then.entries()) {
    const r = nextLook(wait, look(lines));
    if (r.news || r.restless) return { ...r, looks: i + 1 };
    wait = r.wait;
  }
  return { wait, looks: then.length, news: undefined, restless: undefined };
}

describe("what brings a page back", () => {
  it("is a change that two looks in a row agree on, against the page as it was put away", () => {
    const r = watchIt(page("Sold out"), page("Sold out"), page("Buy tickets"), page("Buy tickets"));
    expect(r.looks).toBe(3);
    expect(r.news).toEqual({ changes: [{ kind: "now", text: "Buy tickets", was: "Sold out" }] });
  });

  it("is not a page that never changes, its clock, a counter, or a paragraph that moved", () => {
    const at = (time: string, n: number) => [...page(`Updated ${time}`), `${n} people are looking at this page`];
    expect(watchIt(at("10:01", 3), at("10:02", 5), at("11:30", 9), at("yesterday", 1)).news).toBeUndefined();
    const moved = [...body.slice(3), ...body.slice(0, 3)];
    expect(watchIt(body, moved, moved, moved).news).toBeUndefined();
    expect(watchIt(body, page("Follow"), page("Follow"), page("Follow")).news).toBeUndefined(); // a word on a button, alone
  });

  it("is a price, a new paragraph or one that went", () => {
    expect(watchIt(page("€22"), page("€24"), page("€24")).news).toEqual({ changes: [{ kind: "now", text: "€24", was: "€22" }] });
    const more = "A second concert has been added on the twelfth of January.";
    expect(watchIt(body, page(more), page(more)).news).toEqual({ changes: [{ kind: "new", text: more }] });
    expect(watchIt(body, body.slice(0, -1), body.slice(0, -1)).news).toEqual({ changes: [{ kind: "gone", text: body[11] }] });
  });

  it("is not a block that says something else at each look, and still is a change beside it", () => {
    const also = (n: number) => `You may also like story number ${"one two three four five six".split(" ")[n]} of our archive.`;
    const at = (n: number, ticket = "Sold out") => [...body.slice(0, 6), ticket, ...body.slice(6), also(n)];
    const quiet = watchIt(at(0), at(1), at(2), at(3), at(4));
    expect(quiet.news).toBeUndefined();
    expect(quiet.wait.moving).toEqual([{ from: 13, to: 14 }]);
    expect(watchIt(at(0), at(1), at(2), at(3), at(4, "Buy tickets"), at(5, "Buy tickets")).news).toEqual({ changes: [{ kind: "now", text: "Buy tickets", was: "Sold out" }] });
  });

  it("leaves out what comes and goes, such as a banner that is there at every other look", () => {
    const banner = "Subscribe today and get three months for the price of one.";
    expect(watchIt(body, page(banner), body, page(banner), page(banner), body).news).toBeUndefined();
  });

  it("is never a page that is different all over at every look: that is said instead", () => {
    const fresh = (n: number) => Array.from({ length: 12 }, (_, i) => `Headline ${"abcdefghijkl"[i]} of edition ${"red green blue"[n]} ${["about the river", "on the harbour", "from the hills"][n]} today.`);
    expect(watchIt(fresh(0), fresh(1), fresh(2))).toMatchObject({ restless: true, looks: 2 });
  });

  it("starts again when the page had to be read in another way", () => {
    const r = nextLook(away(body), look(page("Something else entirely stands here now."), "page"));
    expect(r.news).toBeUndefined();
    expect(r.wait).toMatchObject({ via: "page", looks: 1, since: NOW });
  });

  it("keeps a few changes and says how many there are", () => {
    const many = Array.from({ length: 30 }, (_, i) => `New paragraph ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))} about the spring programme.`);
    const news = watchIt(body, page(...many), page(...many)).news;
    expect(news?.changes).toHaveLength(12);
    expect(news?.more).toBe(18);
    expect(isSnoozeBack({ why: "changed", at: NOW, ...news })).toBe(true);
  });
});

describe("what comes next for a page that is away", () => {
  const open = { since: NOW, latest: false }, dated = { since: NOW, latest: true };
  const wait = { ...firstLook(NOW, { lines: body, at: NOW, via: "fetch" }) };
  const ok = { lastOkAt: NOW, fails: 0 };

  it("begins, judges the first look, and looks again soon to learn what moves by itself", () => {
    expect(nextStep(open, undefined, undefined, NOW)).toEqual({ do: "begin" });
    expect(nextStep(open, undefined, { fails: 0 }, NOW)).toEqual({ do: "look" }); // the first look had to wait
    expect(nextStep(open, undefined, ok, NOW)).toEqual({ do: "judge" });
    expect(nextStep(open, wait, ok, NOW + 1000)).toEqual({ do: "rest" });
    expect(nextStep(open, wait, ok, NOW + QUICK_MS)).toEqual({ do: "look" });
    expect(nextStep(open, { ...wait, looks: 2 }, ok, NOW + QUICK_MS)).toEqual({ do: "rest" });
    expect(nextStep(open, { ...wait, looks: 2 }, { ...ok, lastOkAt: NOW + 60 * MIN }, NOW + 60 * MIN)).toEqual({ do: "judge" });
    expect(nextStep(open, { ...wait, looks: 9, pending: [{ from: 1, to: 2, added: ["x"] }] }, ok, NOW + QUICK_MS)).toEqual({ do: "look" });
    expect(nextStep(open, { ...wait, looks: 9, quick: 5, pending: [{ from: 1, to: 2, added: ["x"] }] }, ok, NOW + QUICK_MS)).toEqual({ do: "rest" });
  });

  it("says at once that a page cannot be looked at, and later only when it stays so", () => {
    const signIn = (fails: number) => ({ fails, problem: { code: "sign_in", since: NOW, at: NOW } });
    expect(nextStep(open, undefined, signIn(1), NOW)).toEqual({ do: "stuck", why: "signin" });
    expect(nextStep(open, wait, signIn(1), NOW)).toEqual({ do: "rest" });
    expect(nextStep(open, wait, signIn(1), NOW + 10 * MIN)).toEqual({ do: "look" });
    expect(nextStep(open, wait, signIn(2), NOW)).toEqual({ do: "stuck", why: "signin" });
    expect(nextStep(open, wait, { fails: 2, problem: { code: "gone", since: NOW, at: NOW } }, NOW)).toEqual({ do: "stuck", why: "gone" });
    expect(nextStep(open, undefined, { fails: 1, problem: { code: "gone", since: NOW, at: NOW } }, NOW)).toEqual({ do: "stuck", why: "unreadable" });
    expect(nextStep(dated, wait, { fails: 2, problem: { code: "moved", since: NOW, at: NOW } }, NOW)).toEqual({ do: "stuck", why: "moved" });
    expect(stuckKeepsDate(dated, "moved")).toBe(false);
    expect(stuckKeepsDate(dated, "signin")).toBe(true);
    expect(stuckKeepsDate(open, "signin")).toBe(false);
    expect(stuckKeepsDate(dated, "gone")).toBe(false);
  });

  it("waits out a site that is down, but not for good when no latest day was chosen", () => {
    const down = { fails: 9, problem: { code: "offline", since: NOW, at: NOW } };
    expect(nextStep(open, wait, down, NOW + GIVE_UP_MS - 1)).toEqual({ do: "rest" });
    expect(nextStep(open, wait, down, NOW + GIVE_UP_MS)).toEqual({ do: "stuck", why: "unreadable" });
    expect(nextStep(dated, wait, down, NOW + GIVE_UP_MS)).toEqual({ do: "rest" });
    // The computer was offline all that time: the page did nothing wrong.
    expect(nextStep(open, wait, { fails: 0, problem: { code: "no_connection", since: NOW, at: NOW } }, NOW + 9 * GIVE_UP_MS)).toEqual({ do: "rest" });
  });
});

describe("on a tab", () => {
  const run = (s: TabsState, ...a: TabAction[]) => a.reduce(tabsReducer, s);
  const tab = (s: TabsState, id = "a"): Tab => { const x = s.tabs.find((y) => y.id === id); if (!x) throw new Error(id); return x; };
  const opened = () => run(emptyTabs(), { type: "open", id: "a", url: "https://a.example/tickets", now: NOW }, { type: "open", id: "b", url: "https://b.example/", now: NOW });
  const until = defaultLatest(NOW), spot = { x: 0, y: 900, near: "Sold out", nearTop: 12, at: NOW };
  const gone = () => run(opened(), { type: "snooze", id: "a", until, now: NOW, change: { latest: true }, spot });
  const back = { why: "changed" as const, at: NOW + 5, changes: [{ kind: "now" as const, text: "Buy tickets", was: "Sold out" }] };

  it("is an ordinary snooze with a latest day, and comes back with its reason", () => {
    expect(new Date(until).getHours()).toBe(9);
    expect(tab(gone())).toMatchObject({ snoozedUntil: until, snoozeChange: { since: NOW, latest: true }, snoozeSpot: spot });
    const s = run(gone(), { type: "snoozeChanged", items: [{ id: "a", since: NOW, back }], now: NOW + 9 });
    expect(tab(s)).toMatchObject({ snoozedUntil: null, snoozeBack: back, lastActive: back.at });
    expect(tab(s).snoozeChange).toBeUndefined();
    expect(s.activeId).toBe("b"); // it does not push itself in front
    expect(tab(run(s, { type: "snoozeSeen", id: "a", what: "snoozeBack" })).snoozeBack).toBeUndefined();
    expect(tab(run(s, { type: "snooze", id: "a", until, now: NOW + 10 })).snoozeBack).toBeUndefined();
  });

  it("comes back on the latest day when nothing changed, and says so", () => {
    expect(tab(run(gone(), { type: "wakeDue", now: until }))).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "date", at: until } });
    expect(tab(run(opened(), { type: "snooze", id: "a", until, now: NOW }, { type: "wakeDue", now: until })).snoozeBack).toBeUndefined();
  });

  it("goes on to its day alone when Mini cannot tell, and leaves a tab the person took back", () => {
    const kept = tab(run(gone(), { type: "snoozeChanged", items: [{ id: "a", since: NOW }], now: NOW }));
    expect(kept.snoozedUntil).toBe(until);
    expect(kept.snoozeChange).toBeUndefined();
    const again = run(gone(), { type: "snooze", id: "a", until, now: NOW + 50, change: { latest: true } });
    expect(run(again, { type: "snoozeChanged", items: [{ id: "a", since: NOW, back }], now: NOW + 60 })).toBe(again);
    const openedEarly = run(gone(), { type: "activate", id: "a", now: NOW + 50 });
    expect(tab(openedEarly).snoozeChange).toBeUndefined();
    expect(run(openedEarly, { type: "snoozeChanged", items: [{ id: "a", since: NOW, back }], now: NOW + 60 })).toBe(openedEarly);
  });

  it("is undone as a whole", () => {
    const before = opened(), s = gone(), was = snoozeStateOf(tab(before)), expected = snoozeStateOf(tab(s));
    const undone = tab(run(s, { type: "undoSnooze", id: "a", was, expected, now: NOW + 9 }));
    expect(undone.snoozedUntil).toBeNull();
    expect(undone.snoozeChange).toBeUndefined();
    const again = run(s, { type: "snooze", id: "a", until, now: NOW + 9, change: { latest: true } });
    expect(sameSnoozeState(snoozeStateOf(tab(again)), expected)).toBe(false);
    expect(run(again, { type: "undoSnooze", id: "a", was, expected, now: NOW + 10 })).toBe(again);
  });

  it("survives a restart, and a wrong value in storage is left out", () => {
    const s = run(gone(), { type: "snoozeChanged", items: [{ id: "a", since: NOW, back }], now: NOW });
    expect(tab(restoreTabs(JSON.parse(JSON.stringify(s)), "shared")).snoozeBack).toEqual(back);
    const raw = JSON.parse(JSON.stringify(gone()));
    Object.assign(raw.tabs.find((x: Tab) => x.id === "a"), { snoozeChange: { since: "then" }, snoozeBack: { why: "magic", at: 1 }, snoozeSpot: { x: -1 } });
    const odd = tab(restoreTabs(raw, "shared"));
    expect(odd.snoozedUntil).toBe(until);
    for (const k of ["snoozeChange", "snoozeBack", "snoozeSpot"] as const) expect(odd[k]).toBeUndefined();
  });

  it("is offered for pages Mini may look at by itself", () => {
    const of = (url: string, more: Partial<Tab> = {}) => mayWait({ url, private: false, agent: false, ...more });
    expect(of("https://a.example/tickets")).toBe(true);
    for (const url of ["mini://newtab", "about:blank", "https://mail.google.com/mail/u/0", "https://shop.example/account", "https://netbank.example.com/"]) expect(of(url)).toBe(false);
    expect(of("https://a.example/", { private: true })).toBe(false);
    expect(of("https://a.example/", { agent: true })).toBe(false);
  });
});

describe("the words", () => {
  const change = (latest: boolean) => ({ snoozedUntil: NOW + OPEN_ENDED_MS, snoozeChange: { since: NOW, latest } });
  it("name the wait, with a latest day only when the person chose one", () => {
    expect(snoozeSaid(change(false), NOW)).toBe("When it changes");
    expect(untilWords(change(false), NOW)).toBe("it changes");
    expect(untilWords({ ...change(true), snoozedUntil: defaultLatest(NOW) }, NOW)).toMatch(/^it changes, or Jan 23 9:00.AM at the latest$/);
    expect(untilWords({ snoozedUntil: NOW + 3 * 3_600_000 }, NOW)).toMatch(/^Today 1:00.PM$/);
  });
  it("quote the page, and lead with what is on it now", () => {
    const changes = [{ kind: "gone" as const, text: "Doors open at eight." }, { kind: "now" as const, text: "Buy tickets", was: "Sold out" }];
    const b = { why: "changed" as const, at: NOW, changes };
    expect(changedWords("Hall", b)).toBe("Hall changed: “Buy tickets”");
    expect(changedWords("Hall", { ...b, changes: changes.slice(0, 1) })).toBe("Hall no longer says “Doors open at eight.”");
    expect(backLine(b)).toBe("2 things changed while this page was away.");
    expect(backLine({ ...b, changes: changes.slice(1) })).toBe("This page now says “Buy tickets”");
    expect(changes.map(changeLine)).toEqual(["Gone: “Doors open at eight.”", "Now “Buy tickets”, was “Sold out”"]);
    expect(changes.map(markText)).toEqual([null, "Buy tickets"]);
  });
});

describe("what a watch of the same page found", () => {
  const now = (text: string, was: string) => ({ kind: "now" as const, text, was });
  it("is the same change when all that is new was new there, however its lines are cut", () => {
    expect(saidIn([now("Status Out for delivery", "Status Packed")], { added: ["Out for delivery"], gone: ["Packed"] })).toBe(true);
    expect(saidIn([now("₹999", "₹1,299")], { added: ["Lamp ₹999", "Ships today"], gone: ["Lamp ₹1,299"] })).toBe(true);
    expect(saidIn([{ kind: "gone", text: "Doors open at eight." }], { gone: ["Doors open at eight."] })).toBe(true);
    expect(saidIn([{ kind: "new", text: "A second concert is planned for the summ…" }], { quote: "A second concert is planned for the summer." })).toBe(true);
  });
  it("is another change when something is new that was not there", () => {
    expect(saidIn([now("Status Out for delivery", "Status Packed"), { kind: "new", text: "Bring your passport." }], { added: ["Out for delivery"], gone: ["Packed"] })).toBe(false);
    expect(saidIn([{ kind: "gone", text: "Doors open at eight." }], { added: ["Doors open at nine."] })).toBe(false);
    expect(saidIn(undefined, { added: ["x"] })).toBe(false);
    expect(saidIn([{ kind: "new", text: "Tickets" }], {})).toBe(false);
  });
  it("may be more than the few lines that were kept of it", () => {
    const added = ["one", "two", "three", "four", "five", "six"];
    expect(saidIn([{ kind: "new", text: "two" }, { kind: "new", text: "seven" }], { added })).toBe(true);
    expect(saidIn([{ kind: "new", text: "seven" }], { added })).toBe(false);
  });
});
