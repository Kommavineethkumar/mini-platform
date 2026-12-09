// @vitest-environment happy-dom
// Half-remembered's record (state/layoutRecall.ts): what an entry keeps (and never keeps), de-duplication, the 90 days
// and the cap, reading time words, and searching by app, time, room and workspace.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import {
  NOT_IT_MAX, RECALL_DAYS, RECALL_MAX, RECALL_MERGE_GAP_MS, captureRecall, cluesFromQuery, emptyRecall, entryInTime, isPrivateView, markNotIt, noteRecall,
  parseNotIt, parseRecall, parseTimeWords, pruneRecall, rankRecall, recallChoices, recallParams, recallToSaved, recallWhen, searchRecall, touchRecall, whenFit,
  clueKey, clueLevel, clueLine, pruneClueLevels, setClueLevel, clueName, loosenClue, loosenOffer, loosenedLine, pickedClueKeys, weakestClue,
  type RecallEntry, type RecallRecord,
} from "./layoutRecall";

const NAMES: Record<string, string> = { browser: "Browser", notes: "Notes", term: "Terminal", atlas: "Atlas Notes" };
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const name = (i: ViewItem) => NAMES[i.appId] ?? i.appId;
let n = 0;
const cap = (l: ShellLayout, now: number, where: { workspace?: string; workspaceName?: string; room?: string } = {}) =>
  captureRecall(l, { maxCols: 3, now, where: { workspace: "ws", ...where }, name, id: `e${++n}` })!;
// Wednesday 9 December 2026, 15:00 local time.
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const split = (a: string, b: string, extra: Partial<ViewItem> = {}): ShellLayout => ({ mode: 2, items: [v("p1", a, "pane", extra), v("p2", b)] });

describe("capturing a layout", () => {
  it("keeps the apps, their columns, the split, the dock, workspace and room, and the time", () => {
    const l: ShellLayout = { mode: 2, items: [v("a", "browser", "pane", { size: 2 }), v("b", "notes", "pane", { size: 1 }), v("d", "term", "dock", { size: 300 })] };
    const e = cap(l, at(8, 9), { workspaceName: "Atlas", room: "Write" });
    expect(e.panes.map((p) => [p.col, p.appId, p.app])).toEqual([[0, "browser", "Browser"], [1, "notes", "Notes"]]);
    expect(e.weights[0]).toBeGreaterThan(e.weights[1]!);
    expect(e.dock).toMatchObject({ appId: "term", app: "Terminal", size: 300, span: "first" });
    expect(e).toMatchObject({ at: at(8, 9), until: at(8, 9), workspace: "ws", workspaceName: "Atlas", room: "Write", mode: 2 });
  });

  it("keeps no page text, titles or searches, and nothing but ids for a private view", () => {
    const l = split("browser", "notes", { params: { url: "https://example.test/a", title: "Bank statement", text: "secret", selection: "x", query: "q", tabId: 7 } });
    const e = cap(l, NOW);
    expect(e.panes[0]!.params).toEqual({ url: "https://example.test/a", tabId: 7 });
    expect(JSON.stringify(e)).not.toMatch(/Bank statement|secret/);
    const priv = cap(split("browser", "notes", { params: { url: "https://private.test", private: true, title: "Private tab" } }), NOW);
    expect(priv.panes[0]).toEqual({ col: 0, appId: "browser", viewId: "main", app: "Browser" });
    expect(isPrivateView({ viewId: "incognito", params: {} })).toBe(true);
    expect(recallParams({ viewId: "private-window", params: { url: "https://x.test" } })).toBeUndefined();
    expect(recallParams({ viewId: "main", params: { nested: { url: "x" }, big: "y".repeat(5000) } })).toBeUndefined();
  });

  it("records nothing for an empty screen or one with only a sidebar panel", () => {
    expect(captureRecall({ mode: 1, items: [] }, { maxCols: 3, now: NOW, where: { workspace: "" }, name, id: "x" })).toBeNull();
    expect(captureRecall({ mode: 1, items: [v("s", "notes", "sidebar-panel")] }, { maxCols: 3, now: NOW, where: { workspace: "" }, name, id: "x" })).toBeNull();
  });
});

describe("keeping the record", () => {
  it("merges a near-identical layout seen again soon into the newest entry, and adds a different one", () => {
    let r: RecallRecord = emptyRecall;
    r = noteRecall(r, cap(split("browser", "notes"), at(9, 9)), at(9, 9));
    // Same apps and split, other view ids, a slightly different size and other params: the same layout.
    const again = cap({ mode: 2, items: [v("x", "browser", "pane", { size: 1.02, params: { url: "https://b.test" } }), v("y", "notes", "pane", { size: 1 })] }, at(9, 9, 20));
    r = noteRecall(r, again, at(9, 9, 20));
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ at: at(9, 9), until: at(9, 9, 20) });
    expect(r.entries[0]!.panes[0]!.params).toEqual({ url: "https://b.test" });
    r = noteRecall(r, cap(split("notes", "browser"), at(9, 10)), at(9, 10));
    expect(r.entries).toHaveLength(2);
    // The same layout again, but after more than the merge gap: a new entry (it is a different time it stood).
    r = noteRecall(r, cap(split("notes", "browser"), at(9, 12)), at(9, 10) + RECALL_MERGE_GAP_MS + 60_000);
    expect(r.entries).toHaveLength(3);
  });

  it("a different workspace or room is a different layout", () => {
    let r = noteRecall(emptyRecall, cap(split("browser", "notes"), NOW), NOW);
    r = noteRecall(r, cap(split("browser", "notes"), NOW, { workspace: "other" }), NOW);
    r = noteRecall(r, cap(split("browser", "notes"), NOW, { workspace: "other", room: "Write" }), NOW);
    expect(r.entries).toHaveLength(3);
  });

  it("extends the newest entry when its layout leaves the screen", () => {
    const e = cap(split("browser", "notes"), at(9, 9));
    let r = noteRecall(emptyRecall, e, at(9, 9));
    r = touchRecall(r, e.sig, at(9, 11));
    expect(r.entries[0]!.until).toBe(at(9, 11));
    expect(touchRecall(r, "other", at(9, 12))).toBe(r);
  });

  it("drops entries older than 90 days and keeps at most the cap", () => {
    const old = { ...cap(split("browser", "notes"), NOW - (RECALL_DAYS + 1) * 86_400_000) };
    const fresh = cap(split("term", "notes"), NOW - 86_400_000);
    expect(pruneRecall({ entries: [old, fresh] }, NOW).entries.map((e) => e.id)).toEqual([fresh.id]);
    const many: RecallEntry[] = Array.from({ length: RECALL_MAX + 10 }, (_, k) => ({ ...fresh, id: `m${k}`, at: NOW - 1000 + k, until: NOW - 1000 + k }));
    const p = pruneRecall({ entries: many }, NOW);
    expect(p.entries).toHaveLength(RECALL_MAX);
    expect(p.entries[0]!.id).toBe("m10");
  });

  it("reads a stored record defensively and re-applies the privacy rules", () => {
    const e = cap(split("browser", "notes"), NOW);
    const stored = JSON.parse(JSON.stringify({ entries: [{ ...e, panes: [{ ...e.panes[0], params: { title: "Leak", url: "u" } }, e.panes[1]] }, { junk: true }, null, { ...e, id: "bad", panes: [{ col: 0, appId: "../x", viewId: "main" }] }] }));
    const r = parseRecall(stored);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]!.panes[0]!.params).toEqual({ url: "u" });
    expect(parseRecall("nope")).toEqual(emptyRecall);
  });

  it("turns into a bundle the saved-layout code applies", () => {
    const e = cap({ mode: 2, items: [v("a", "browser", "pane", { params: { url: "https://a.test" } }), v("b", "notes"), v("d", "term", "dock")] }, NOW);
    const s = recallToSaved(e);
    expect(s).toMatchObject({ kind: "bundle", mode: 2, dock: { appId: "term", viewId: "main" } });
    expect(s.panes!.map((p) => p.appId)).toEqual(["browser", "notes"]);
    expect(s.panes![0]!.params).toEqual({ url: "https://a.test" });
  });
});

describe("time words", () => {
  it("reads today, yesterday, this and last week, weekdays and parts of the day", () => {
    const { clues, rest } = parseTimeWords("Notes yesterday morning", NOW);
    expect(rest).toEqual(["notes"]);
    expect(clues.map((c) => c.word)).toEqual(["yesterday", "morning"]);
    expect(clues[0]).toMatchObject({ from: at(8, 0), to: at(9, 0) });
    const lw = parseTimeWords("last week", NOW).clues[0]!;
    expect(lw.word).toBe("last week");
    expect(new Date(lw.from!).getDay()).toBe(1); // a Monday
    expect(lw.to! - lw.from!).toBe(7 * 86_400_000);
    expect(lw.to).toBe(at(7, 0)); // this week started Monday 7 December
    // Today is a Wednesday: "monday" is two days ago, "wednesday" a week ago, "last tue" yesterday.
    expect(parseTimeWords("monday", NOW).clues[0]).toMatchObject({ from: at(7, 0), to: at(8, 0) });
    expect(parseTimeWords("wednesday", NOW).clues[0]).toMatchObject({ from: at(2, 0) });
    expect(parseTimeWords("last tue", NOW).clues[0]).toMatchObject({ word: "tuesday", from: at(8, 0) });
    expect(parseTimeWords("this week", NOW).clues[0]).toMatchObject({ from: at(7, 0), to: at(10, 0) });
  });

  it("matches an entry that stood during the time named", () => {
    const e = { ...cap(split("browser", "notes"), at(8, 9)), until: at(8, 18) };
    expect(entryInTime(e, { word: "yesterday", from: at(8, 0), to: at(9, 0) })).toBe(true);
    expect(entryInTime(e, { word: "today", from: at(9, 0), to: at(10, 0) })).toBe(false);
    expect(entryInTime(e, { word: "morning", hours: [5, 12] })).toBe(true);
    expect(entryInTime(e, { word: "afternoon", hours: [12, 17] })).toBe(true); // stood across it
    expect(entryInTime(e, { word: "night", hours: [22, 5] })).toBe(false);
  });
});

describe("searching", () => {
  const rec = (): RecallRecord => {
    let r: RecallRecord = emptyRecall;
    const add = (l: ShellLayout, t: number, where = {}) => { r = noteRecall(r, cap(l, t, where), t); };
    add(split("browser", "atlas"), at(1, 10), { workspaceName: "Launch" }); // last week (Tuesday 1 Dec)
    add(split("term", "notes"), at(8, 9), { room: "Write" }); // yesterday morning
    add(split("browser", "notes"), at(8, 16)); // yesterday afternoon
    add(split("browser", "notes"), at(9, 11)); // today, the same layout again
    return r;
  };

  it("finds layouts by app name, newest first, one row per distinct layout", () => {
    const hits = searchRecall(rec(), "browser", NOW);
    expect(hits.map((h) => h.entry.panes.map((p) => p.appId).join("+"))).toEqual(["browser+notes", "browser+atlas"]);
    expect(hits[0]!.entry.at).toBe(at(9, 11));
    expect(searchRecall(rec(), "brow", NOW)).toHaveLength(2); // a word's beginning is enough
  });

  it("narrows by time words", () => {
    const y = searchRecall(rec(), "browser yesterday", NOW);
    expect(y).toHaveLength(1);
    expect(y[0]!.entry.at).toBe(at(8, 16));
    expect(searchRecall(rec(), "yesterday morning", NOW).map((h) => h.entry.panes[0]!.appId)).toEqual(["term"]);
    expect(searchRecall(rec(), "layouts I had last week", NOW).map((h) => h.entry.panes[1]!.appId)).toEqual(["atlas"]);
    expect(searchRecall(rec(), "tuesday", NOW)).toHaveLength(2); // yesterday's two layouts
    expect(searchRecall(rec(), "notes last week", NOW)).toHaveLength(1); // "Atlas Notes"
  });

  it("finds by room and workspace name, and every word must be read", () => {
    expect(searchRecall(rec(), "write", NOW).map((h) => h.entry.room)).toEqual(["Write"]);
    expect(searchRecall(rec(), "launch", NOW)).toHaveLength(1);
    expect(searchRecall(rec(), "browser spreadsheet", NOW)).toEqual([]);
    expect(searchRecall(rec(), "layouts", NOW)).toEqual([]);
    expect(searchRecall(rec(), "", NOW)).toEqual([]);
  });

  it("uses an app's current name when it has one", () => {
    expect(searchRecall(rec(), "web", NOW, { appName: (id, r) => (id === "browser" ? "Web" : r) })).toHaveLength(2);
  });

  it("says when in local words", () => {
    expect(recallWhen(at(9, 11), NOW, "en-US")).toMatch(/^Today, 11:00/);
    expect(recallWhen(at(8, 9, 40), NOW, "en-US")).toMatch(/^Yesterday, 9:40/);
    expect(recallWhen(at(7, 9), NOW, "en-US")).toMatch(/^Monday, /);
    expect(recallWhen(at(1, 9), NOW, "en-US")).toMatch(/^Dec 1, |^1 Dec, /);
  });
});

describe("the clue form: chips and fuzzy ranking", () => {
  const rec = () => {
    let r: RecallRecord = emptyRecall;
    const add = (l: ShellLayout, t: number, where = {}) => { r = noteRecall(r, cap(l, t, where), t); };
    add(split("browser", "atlas"), at(1, 10), { workspaceName: "Launch" }); // Tuesday 1 Dec: earlier
    add(split("term", "notes"), at(8, 9), { room: "Write" }); // yesterday morning
    add(split("browser", "notes"), at(8, 16)); // yesterday afternoon
    add({ mode: 1, items: [v("x", "browser")] }, at(9, 11)); // today, the Browser alone
    return r;
  };
  const apps = (h: { entry: RecallEntry }) => [...h.entry.panes.map((p) => p.appId), ...(h.entry.dock ? [h.entry.dock.appId] : [])].join("+");

  it("offers the apps and rooms seen, most recent first", () => {
    const c = recallChoices(rec(), (id, r) => (id === "browser" ? "Web" : r));
    expect(c.apps.map((a) => a.id)).toEqual(["browser", "notes", "term", "atlas"]);
    expect(c.apps[0]!.name).toBe("Web");
    expect(c.rooms).toEqual(["Write"]);
  });

  it("starts from the typed words", () => {
    expect(cluesFromQuery("browser yesterday", rec(), NOW)).toEqual({ apps: ["browser"], when: "yesterday" });
    expect(cluesFromQuery("notes in write this week", rec(), NOW)).toEqual({ apps: ["notes", "atlas"], when: "week", room: "Write" });
    expect(cluesFromQuery("last week", rec(), NOW)).toEqual({ apps: [], when: "earlier" });
    expect(cluesFromQuery("layouts I had", rec(), NOW)).toEqual({ apps: [] });
  });

  it("reads a time chip with a fuzzy edge of one day", () => {
    const e = rec().entries[1]!; // yesterday morning
    expect(whenFit(e, "yesterday", NOW)).toBe(1);
    expect(whenFit(e, "today", NOW)).toBe(0.5);
    expect(whenFit(e, "week", NOW)).toBe(1);
    expect(whenFit(e, "earlier", NOW)).toBe(0);
    expect(whenFit(rec().entries[0]!, "earlier", NOW)).toBe(1);
  });

  it("with no clue lists the newest distinct layouts", () => {
    expect(rankRecall(rec(), { apps: [] }, NOW).map(apps)).toEqual(["browser", "browser+notes", "term+notes", "browser+atlas"]);
  });

  it("ranks by how many maybe clues fit, keeps near misses lower, and says why", () => {
    const r = rankRecall(rec(), { apps: ["browser", "notes"], when: "yesterday" }, NOW);
    // Maybe clues only rank: the layout from Tuesday 1 Dec (half the apps, not yesterday) stays, last.
    expect(r.map(apps)).toEqual(["browser+notes", "term+notes", "browser", "browser+atlas"]);
    expect(r[0]).toMatchObject({ fit: 1, fits: ["Browser and Notes", "yesterday"], misses: [], sure: [], maybeFits: ["Browser and Notes", "yesterday"] });
    // term+notes: half the apps, the right day: 0.75. The Browser alone today: half the apps, a day off: 0.5.
    expect(r[1]!.fit).toBeCloseTo(0.75);
    expect(r[1]!.misses).toEqual(["no Browser"]);
    expect(r[2]!.fit).toBeCloseTo(0.5);
    expect(r[2]!.misses).toEqual(["no Notes", "a day off yesterday"]);
    expect(r[3]!.fit).toBeCloseTo(0.25);
    // A maybe room puts the layout in that room first and keeps the rest; a sure room leaves only it.
    expect(rankRecall(rec(), { apps: [], room: "Write" }, NOW).map(apps)[0]).toBe("term+notes");
    expect(rankRecall(rec(), { apps: [], room: "Write" }, NOW)).toHaveLength(4);
    expect(rankRecall(rec(), { apps: [], room: "Write", sure: ["room"] }, NOW).map(apps)).toEqual(["term+notes"]);
  });

  it("how sure: a sure clue filters, a maybe clue only ranks, and each result says which", () => {
    // Sure of the Browser, maybe yesterday: every layout without the Browser leaves; yesterday's split leads.
    const r = rankRecall(rec(), { apps: ["browser"], when: "yesterday", sure: [clueKey.app("browser")] }, NOW);
    expect(r.map(apps)).toEqual(["browser+notes", "browser", "browser+atlas"]);
    expect(r[0]).toMatchObject({ sure: ["Browser"], maybeFits: ["yesterday"], maybeMisses: [] });
    expect(clueLine(r[0]!)).toBe("Sure: Browser. Maybe, fits: yesterday.");
    expect(clueLine(r[1]!)).toBe("Sure: Browser. Maybe, missed: a day off yesterday.");
    expect(clueLine(r[2]!)).toBe("Sure: Browser. Maybe, missed: not yesterday.");
    // Sure of yesterday too: a day off is no longer close enough.
    const both = rankRecall(rec(), { apps: ["browser"], when: "yesterday", sure: [clueKey.app("browser"), clueKey.when] }, NOW);
    expect(both.map(apps)).toEqual(["browser+notes"]);
    expect(clueLine(both[0]!)).toBe("Sure: Browser, yesterday.");
    // Sure of one app, maybe another: the sure one must be there, the maybe one only ranks.
    const mixed = rankRecall(rec(), { apps: ["notes", "term"], sure: [clueKey.app("notes")] }, NOW);
    expect(mixed.map(apps)).toEqual(["term+notes", "browser+notes"]);
    expect(clueLine(mixed[1]!)).toBe("Sure: Notes. Maybe, missed: no Terminal.");
    // Nothing fits a sure clue: an empty list, not a near miss.
    expect(rankRecall(rec(), { apps: [], when: "today", room: "Write", sure: ["when", "room"] }, NOW)).toEqual([]);
  });

  it("keeps levels only for picked clues", () => {
    const c = setClueLevel({ apps: ["browser"], when: "today" }, clueKey.app("browser"), "sure");
    expect(clueLevel(c, clueKey.app("browser"))).toBe("sure");
    expect(clueLevel(c, clueKey.when)).toBe("maybe");
    expect(setClueLevel(c, clueKey.app("browser"), "maybe")).toEqual({ apps: ["browser"], when: "today" });
    // Unpicking the Browser forgets that it was sure.
    expect(pruneClueLevels({ ...c, apps: [] })).toEqual({ apps: [], when: "today" });
    expect(pruneClueLevels(c)).toBe(c);
  });

  it("hides what was marked Not it in this search, and ranks earlier marks lower", () => {
    const r0 = rec();
    const clues = { apps: ["notes"] };
    const top = rankRecall(r0, clues, NOW)[0]!;
    expect(apps(top)).toBe("browser+notes");
    expect(rankRecall(r0, clues, NOW, { hidden: new Set([top.entry.sig]) }).map(apps)).not.toContain("browser+notes");
    const marks = markNotIt({}, top.entry.sig, NOW);
    const next = rankRecall(r0, clues, NOW, { notIt: marks });
    expect(next.map(apps).slice(0, 2)).toEqual(["term+notes", "browser+notes"]); // lower, not gone
    expect(next[1]).toMatchObject({ notIt: 1 });
    expect(next[1]!.fit).toBeCloseTo(0.6);
  });

  it("keeps Not it marks capped and reads them defensively", () => {
    let m = {};
    for (let k = 0; k < NOT_IT_MAX + 5; k++) m = markNotIt(m, `s${k}`, k);
    expect(Object.keys(m)).toHaveLength(NOT_IT_MAX);
    expect(m).not.toHaveProperty("s0");
    expect(markNotIt(markNotIt({}, "a", 1), "a", 2)).toEqual({ a: { n: 2, at: 2 } });
    const r = rec();
    const sig = r.entries[0]!.sig;
    expect(parseNotIt({ [sig]: { n: 2, at: 5 }, gone: { n: 1, at: 1 }, bad: { n: "x" } }, r)).toEqual({ [sig]: { n: 2, at: 5 } });
    expect(parseNotIt([1, 2])).toEqual({});
    expect(parseNotIt(null)).toEqual({});
  });
});

describe("round thirteen: loosening the weakest clue when nothing is left", () => {
  const rec = () => {
    let r: RecallRecord = emptyRecall;
    const add = (l: ShellLayout, t: number, where = {}) => { r = noteRecall(r, cap(l, t, where), t); };
    add(split("browser", "atlas"), at(1, 10)); // earlier
    add(split("term", "notes"), at(8, 9), { room: "Write" }); // yesterday morning
    add(split("browser", "notes"), at(8, 16)); // yesterday afternoon
    add({ mode: 1, items: [v("x", "browser")] }, at(9, 11)); // today, the Browser alone
    return r;
  };
  const apps = (h: { entry: RecallEntry }) => h.entry.panes.map((p) => p.appId).join("+");
  const sigOf = (r: RecallRecord, a: string) => r.entries.find((e) => e.panes.map((p) => p.appId).join("+") === a)!.sig;

  it("turns a sure clue into a maybe and drops a maybe clue", () => {
    const c = { apps: ["browser", "notes"], when: "yesterday" as const, sure: [clueKey.app("browser"), clueKey.when] };
    expect(loosenClue(c, clueKey.when)).toEqual({ apps: ["browser", "notes"], when: "yesterday", sure: [clueKey.app("browser")] });
    expect(loosenClue(c, clueKey.app("notes"))).toEqual({ apps: ["browser"], when: "yesterday", sure: [clueKey.app("browser"), clueKey.when] });
    expect(loosenClue({ apps: [], room: "Write" }, clueKey.room)).toEqual({ apps: [] });
    expect(pickedClueKeys({ ...c, room: "Write" })).toEqual(["app:browser", "app:notes", "when", "room"]);
    expect(clueName(c, clueKey.when)).toBe("yesterday");
    expect(clueName({ apps: [], room: "Write" }, clueKey.room)).toBe("room Write");
    expect(clueName(c, clueKey.app("browser"), (id) => NAMES[id] ?? id)).toBe("Browser");
  });

  it("after Not it on every result, offers the sure clue that ruled out the most layouts", () => {
    const r = rec();
    const clues = { apps: ["browser"], when: "yesterday" as const, sure: [clueKey.app("browser"), clueKey.when] };
    expect(rankRecall(r, clues, NOW).map(apps)).toEqual(["browser+notes"]);
    const hidden = new Set([sigOf(r, "browser+notes")]);
    expect(rankRecall(r, clues, NOW, { hidden })).toEqual([]);
    // "yesterday" alone left out two of the three layouts still shown; Browser only one.
    const l = weakestClue(r, clues, NOW, { hidden })!;
    expect(l).toMatchObject({ key: clueKey.when, to: "maybe", ruledOut: 2, back: 2 });
    expect(rankRecall(r, l.clues, NOW, { hidden }).map(apps)).toEqual(["browser", "browser+atlas"]);
    expect(loosenOffer(clueName(clues, l.key))).toBe("Nothing left. Loosen “yesterday”?");
    expect(loosenedLine("yesterday", l.to)).toBe("Made “yesterday” a maybe.");
    expect(loosenedLine("Notes", "drop")).toBe("Dropped “Notes”.");
  });

  it("offers a maybe first only when dropping it brings something back, then a sure clue", () => {
    const r = rec();
    // Sure of the Browser, maybe yesterday; every Browser layout said Not it. Dropping "yesterday" brings nothing back.
    const clues = { apps: ["browser"], when: "yesterday" as const, sure: [clueKey.app("browser")] };
    const hidden = new Set(["browser+notes", "browser", "browser+atlas"].map((a) => sigOf(r, a)));
    const l = weakestClue(r, clues, NOW, { hidden })!;
    expect(l).toMatchObject({ key: clueKey.app("browser"), to: "maybe", back: 1 });
    expect(rankRecall(r, l.clues, NOW, { hidden }).map(apps)).toEqual(["term+notes"]);
  });

  it("offers nothing when no loosening brings a layout back, or there is no clue", () => {
    const r = rec();
    const all = new Set(r.entries.map((e) => e.sig));
    expect(weakestClue(r, { apps: ["browser"], sure: [clueKey.app("browser")] }, NOW, { hidden: all })).toBeNull();
    expect(weakestClue(r, { apps: [] }, NOW, { hidden: all })).toBeNull();
    // Sure of today and room Write: nothing fits either; loosening "today" brings back the Write layout from yesterday.
    const l = weakestClue(r, { apps: [], when: "today", room: "Write", sure: ["when", "room"] }, NOW)!;
    expect(l.key).toBe("when");
    expect(rankRecall(r, l.clues, NOW).map(apps)).toEqual(["term+notes"]);
  });
});
