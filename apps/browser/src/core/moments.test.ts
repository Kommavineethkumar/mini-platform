import { describe, expect, it } from "vitest";
import { MOMENT_LIMITS, NO_MOMENTS, bounded, changeMoments, editMoment, momentAt, momentList, momentPageKey, momentTab, parseMoments, readMomentAnswer, saidAround, withoutMoments, type Moment, type MomentStore } from "./moments";
import { momentScript } from "./momentScript";
import type { Tab } from "./types";

const URL_ = "https://films.example/watch/harbour", KEY = momentPageKey(URL_) ?? "";
const m = (id: string, at: number, more: Partial<Moment> = {}): Moment => ({ id, at, made: at, ...more });
const add = (s: MomentStore, x: Moment, url = URL_, now = 1) => changeMoments(s, { url, title: "Harbour" }, now, (i) => [...i, x]);

describe("what is kept", () => {
  it("is one list for a page, in the order of the video, whatever time its address names", () => {
    let s = add(NO_MOMENTS, m("b", 300));
    s = add(s, m("a", 60), `${URL_}?utm_source=mail#t=60`);
    expect(Object.keys(s)).toEqual([KEY]);
    expect(s[KEY]).toMatchObject({ url: URL_, title: "Harbour", items: [{ id: "a" }, { id: "b" }] });
    expect(changeMoments(s, { url: URL_, title: "" }, 2, () => [])).toEqual({});
    expect(add(NO_MOMENTS, m("a", 1), "mini://history")).toBe(NO_MOMENTS);
    expect(momentAt(s[KEY]?.items ?? [], 60.9)?.id).toBe("a"); expect(momentAt(s[KEY]?.items ?? [], 63)).toBeUndefined();
  });
  it("lets the moments made first go when a page is full, and the pages used longest ago", () => {
    let s: MomentStore = NO_MOMENTS;
    const many = Array.from({ length: MOMENT_LIMITS.perPage + 3 }, (_, i) => m(`m${i}`, 1000 - i, { made: i }));
    s = changeMoments(s, { url: URL_, title: "" }, 1, () => many);
    expect(s[KEY]?.items).toHaveLength(MOMENT_LIMITS.perPage);
    expect(s[KEY]?.items.some((x) => x.made < 3)).toBe(false);
    const pages = Object.fromEntries(Array.from({ length: MOMENT_LIMITS.pages + 5 }, (_, i) => { const url = `https://a${i}.example/`; return [momentPageKey(url), { url, title: "", items: [m("a", 1)], used: i }]; })) as MomentStore;
    const left = bounded(pages);
    expect(Object.keys(left)).toHaveLength(MOMENT_LIMITS.pages);
    expect(Object.values(left).some((p) => p.used < 5)).toBe(false);
    const heavy = Object.fromEntries(Array.from({ length: 4 }, (_, i) => { const url = `https://b${i}.example/`; return [momentPageKey(url), { url, title: "", items: Array.from({ length: 200 }, (_x, k) => m(`m${k}`, k, { said: "w".repeat(200) })), used: i }]; })) as MomentStore;
    expect(Object.keys(bounded(heavy)).length).toBeLessThan(4);
  });
  it("reads only what it wrote", () => {
    const good = add(NO_MOMENTS, m("a", 60, { said: "Words", note: "Mine" }));
    expect(parseMoments(JSON.parse(JSON.stringify(good)))).toEqual(good);
    for (const bad of [null, 4, "x", [], { x: null }, { [KEY]: { url: "javascript:alert(1)", items: [m("a", 1)] } }, { other: { url: URL_, items: [m("a", 1)] } }, { [KEY]: { url: URL_, items: [{ id: "<b>", at: 1 }, { id: "a", at: -4 }, { id: "a", at: "5" }, 7] } }]) expect(parseMoments(bad)).toEqual({});
    const long = parseMoments({ [KEY]: { url: URL_, title: "t".repeat(900), used: 1, items: [{ id: "a", at: 5.8, said: `one\u202e  two ${"word ".repeat(200)}`, note: "n".repeat(900) }] } })[KEY];
    expect(long?.title.length).toBeLessThanOrEqual(MOMENT_LIMITS.title);
    expect(long?.items[0]?.at).toBe(5);
    expect(long?.items[0]?.said?.startsWith("one two word")).toBe(true); expect(long?.items[0]?.said?.length).toBeLessThanOrEqual(MOMENT_LIMITS.said);
    expect(long?.items[0]?.note?.length).toBeLessThanOrEqual(MOMENT_LIMITS.note);
  });
  it("changes one moment, and takes an empty note away", () => {
    const items = [m("a", 60, { note: "Mine" }), m("b", 90)];
    expect(editMoment("a", { at: 55 })(items)[0]).toMatchObject({ at: 55, note: "Mine" });
    expect(editMoment("a", { note: "  " })(items)[0]).not.toHaveProperty("note");
    expect(editMoment("zz", { note: "x" })(items)).toBe(items);
  });
  it("forgets by site and by time", () => {
    const s = add(add(NO_MOMENTS, m("a", 1), URL_, 100), m("b", 1), "https://www.radio.example/x", 500);
    expect(Object.values(withoutMoments(s, { origins: ["https://films.example"] })).map((p) => p.url)).toEqual(["https://www.radio.example/x"]);
    expect(Object.values(withoutMoments(s, { origins: ["https://radio.example"], since: 600 }))).toHaveLength(2);
    expect(Object.values(withoutMoments(s, { since: 200 })).map((p) => p.url)).toEqual([URL_]);
    expect(withoutMoments(s, {})).toEqual({});
  });
});

describe("what is said there", () => {
  const cues = [{ start: 10, text: "First line." }, { start: 20, text: "Yes." }, { start: 24, text: "The tide turns at noon today, they say." }, { start: 90, text: "Later." }];
  it("takes the line at the time, a short one with the line before", () => {
    expect(saidAround(cues, 12)).toBe("First line.");
    expect(saidAround(cues, 21)).toBe("First line. Yes. The tide turns at noon today, they say.");
    expect(saidAround(cues, 5)).toBeUndefined(); expect(saidAround(cues, 70)).toBeUndefined(); expect(saidAround([], 5)).toBeUndefined();
  });
});

describe("the list for a note", () => {
  it("is a line a moment, each starting with its link, and takes out what a page's words could pass off as a link", () => {
    const l = momentList(`${URL_}?a=(1)`, [m("b", 309, { said: "Go [here](https://evil.example) <img src=x>", note: "Ask Rosa" }), m("a", 73)]);
    expect(l.text).toBe(`- [1:13](${URL_}?a=%281%29#t=73)\n- [5:09](${URL_}?a=%281%29#t=309) Go here (https://evil.example) img src=x\n  - Ask Rosa`);
    expect(l.html).toContain("Go [here](https://evil.example) &lt;img src=x&gt;"); expect(l.html).toContain("<ul><li>Ask Rosa</li></ul>");
    expect(l).toMatchObject({ count: 2, cut: 0 });
  });
  it("keeps whole moments up to its limit, and says how many are left out", () => {
    expect(momentList(URL_, [m("a", 1), m("b", 2), m("c", 3)], 110)).toMatchObject({ count: 2, cut: 1 });
  });
});

describe("the tab a link belongs to", () => {
  const tab = (id: string, url: string, more: Partial<Tab> = {}): Tab => ({ id, url, title: id, pinned: false, private: false, agent: false, lastActive: 1, ...more });
  it("is the person's own, with the same page or the same YouTube video, the one used last", () => {
    const yt = "https://www.youtube.com/watch?v=abcdefghijk";
    const all = [tab("p", URL_, { private: true }), tab("g", URL_, { agent: true }), tab("z", URL_, { snoozedUntil: 9e15 }), tab("old", `${URL_}#t=4`), tab("new", URL_, { lastActive: 5 }), tab("work", URL_, { profile: "project:x", lastActive: 9 }), tab("yt", `${yt}&list=PL1&index=2&t=30s`)];
    expect(momentTab(`${URL_}#t=60`, all, null)?.id).toBe("new");
    expect(momentTab(`${URL_}#t=60`, all, "project:x")?.id).toBe("work");
    expect(momentTab(`${URL_}#t=60`, all.slice(0, 3), null)).toBeUndefined();
    expect(momentTab("https://youtu.be/abcdefghijk?t=60", all, null)?.id).toBe("yt");
    expect(momentTab("https://youtu.be/kkkkkkkkkkk?t=60", all, null)).toBeUndefined();
  });
});

describe("the page script", () => {
  /** A made-up player: enough of a media element for the script, with what a real one says. */
  const player = (o: Record<string, unknown> = {}, tag = "video") => {
    const e = document.createElement(tag);
    const has = { currentTime: 0, duration: 900, paused: true, ended: false, muted: false, volume: 1, readyState: 4, preload: "auto", currentSrc: "https://films.example/a.mp4", textTracks: [], ...o };
    for (const [k, v] of Object.entries(has)) Object.defineProperty(e, k, { value: v, writable: true, configurable: true });
    const size = (o.size as number | undefined) ?? 100;
    e.getBoundingClientRect = () => ({ width: size, height: size }) as DOMRect;
    document.body.append(e);
    return e as HTMLMediaElement;
  };
  const run = (to?: number) => { const r = readMomentAnswer(new Function(`return ${momentScript(to)}`)()); document.querySelectorAll("video,audio").forEach((x) => { x.remove(); }); return r; };
  it("answers for the player the person would mean, and never moves it unasked", () => {
    player({ paused: false, muted: true, currentTime: 5, size: 900 });
    const heard = player({ paused: false, currentTime: 73.4, textTracks: [{ mode: "showing", kind: "captions", activeCues: [{ text: "<i>The tide</i> turns" }] }] });
    expect(run()).toEqual({ found: true, at: 73.4, length: 900, live: false, on: true, said: "The tide turns" });
    expect(heard.currentTime).toBe(73.4);
    player({}, "audio"); expect(run()).toMatchObject({ found: true, at: 0, on: false });
    expect(run()).toMatchObject({ found: false });
    player({ currentSrc: "" }); expect(run()).toMatchObject({ found: false });
  });
  it("moves it to a time it has, also one that has loaded nothing yet, and never a live one", () => {
    const v = player({ paused: true }); expect(run(754)).toMatchObject({ at: 754 }); expect(v.currentTime).toBe(754);
    const short = player({ duration: 20 }); run(754); expect(short.currentTime).toBe(0);
    const idle = player({ duration: Number.NaN, readyState: 0, preload: "none" }); run(754); expect(idle.currentTime).toBe(754); expect(idle.preload).toBe("metadata");
    const live = player({ duration: Infinity, currentTime: 40 }); expect(run(754)).toMatchObject({ found: true, live: true }); expect(live.currentTime).toBe(40);
  });
  it("is read field by field", () => {
    for (const bad of [null, 4, {}, { found: "yes" }]) expect(readMomentAnswer(bad)).toBeNull();
    expect(readMomentAnswer({ found: true, at: Number.NaN, length: -1, said: 7, live: "x" })).toEqual({ found: true, at: 0, live: false, on: false });
  });
});
