// @vitest-environment happy-dom
// Journal (state/journal.ts): the pure model. Drafts from rooms, titles and times; gaps for private windows; dissolve at
// midnight; the keep ladder; Not this.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import {
  DAY_MS, MAX_ENTRIES, SHORT_MS, asItWasPlan, defaultPrefs, dissolve, draft, draftAgain, emptyJournal, entryLine, isQuiet, keepEntry, keptUntil, listWords, noteText, notThis, parseJournal, parsePrefs,
  entryColumns, quietKeyOf, redoPane, sameArrangement, sentenceOf, serializeJournal, setKeepAll, setKeepFor, snapshotOf, splitByDay, startOfDay, tapeMomentFor, undoNotThis, unkeepEntry,
  type AsItWasEnv, type JournalEntry, type JournalPrefs, type JournalState, type Snapshot,
} from "./journal";
import { BROWSER_APP } from "./savedLayouts";
import type { SbEntry } from "./sidebarModel";

const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const e = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: `${appId} ${id}`, ...extra });
const NAMES: Record<string, string> = { docs: "Docs", mail: "Mail", browser: "Browser", term: "Terminal" };
const T0 = new Date(2026, 11, 9, 11, 25).getTime();
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const clock = (t: number) => { const d = new Date(t); return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}`; };
const env = (o: Partial<Parameters<typeof snapshotOf>[2]> = {}) => ({ maxCols: 3 as const, now: T0, appName: (a: string) => NAMES[a] ?? a, ...o });
const prefs: JournalPrefs = defaultPrefs();
let n = 0;
const ids = () => `jr_${String(++n).padStart(8, "0")}`;

const split: ShellLayout = { mode: 2, items: [v("d", "docs"), v("m", "mail")] };
const rows = [
  e("docs", "plan", { title: "Weekly plan", url: "https://docs.example/plan?x=1#top", state: { active: true } }),
  e("mail", "in", { title: "Inbox", state: { active: true } }),
];
const snap = (o: Partial<Snapshot> = {}, l: ShellLayout = split, es: SbEntry[] = rows, at = T0): Snapshot => ({ ...snapshotOf(l, es, env({ now: at, focusedId: "d" })), ...o });
const room = { id: "rm_weekly01", name: "Weekly plan" };

describe("snapshots", () => {
  it("reads each pane's app, active title and address (origin and path only)", () => {
    const s = snapshotOf(split, rows, env({ focusedId: "d", room }));
    expect(s.private).toBe(false);
    expect(s.roomId).toBe(room.id);
    expect(s.panes).toEqual([
      { app: "docs", view: "main", appName: "Docs", title: "Weekly plan", address: "https://docs.example/plan", focus: true },
      { app: "mail", view: "main", appName: "Mail", title: "Inbox" },
    ]);
    expect(s.sig).toBe("2|docs:main,mail:main|");
    // The arrangement is kept without params, so Reopen can rebuild it.
    expect(s.layout?.panes?.map((p) => [p.col, p.appId, "params" in p])).toEqual([[0, "docs", false], [1, "mail", false]]);
  });

  it("a pane showing a private row makes the whole snapshot private, with nothing about the panes", () => {
    const priv = [rows[0]!, e("mail", "secret", { title: "Secret", private: true, state: { active: true } })];
    const s = snapshotOf(split, priv, env({ room }));
    expect(s).toEqual({ at: T0, panes: [], sig: "", private: true });
    const redacted = snapshotOf(split, [e("docs", "x", { redacted: true, state: { active: true } }), rows[1]!], env());
    expect(redacted.private).toBe(true);
  });

  it("falls back to the pane's own title and reads the dock", () => {
    const l: ShellLayout = { mode: 1, items: [v("b", "browser"), v("t", "term", "dock")] };
    const s = snapshotOf(l, [], env({ paneTitle: (i) => (i.appId === "term" ? "zsh" : "") }));
    expect(s.panes.map((p) => [p.appName, p.title, !!p.dock])).toEqual([["Browser", "", false], ["Terminal", "zsh", true]]);
  });
});

describe("sentences", () => {
  it("lists words plainly", () => {
    expect(listWords([])).toBe("");
    expect(listWords(["A"])).toBe("A");
    expect(listWords(["A", "B"])).toBe("A and B");
    expect(listWords(["A", "B", "C"])).toBe("A, B and C");
  });

  it("says where you were from the room, apps and titles", () => {
    const s = snap({ roomName: "Weekly plan", roomId: room.id });
    expect(sentenceOf(s)).toBe("Weekly plan with Docs and Mail side by side");
    expect(entryLine({ at: T0, sentence: sentenceOf(s) }, clock)).toBe("11:25 · Weekly plan with Docs and Mail side by side");
    expect(sentenceOf(snap())).toBe("Weekly plan beside Inbox");
    const one = snap({}, { mode: 1, items: [v("d", "docs")] });
    expect(sentenceOf(one)).toBe("Weekly plan in Docs");
    expect(sentenceOf(snap({}, { mode: 1, items: [v("t", "term")] }, []))).toBe("Opened Terminal");
    const two = snap({ roomName: "Reading" }, { mode: 2, items: [v("a", "browser"), v("b", "browser")] }, []);
    expect(sentenceOf(two)).toBe("Reading with 2 Browser panes side by side");
    const docked = snap({ roomName: "Build" }, { mode: 1, items: [v("d", "docs"), v("t", "term", "dock")] }, []);
    expect(sentenceOf(docked)).toBe("Build with Docs, Terminal below");
  });

  it("never contains a dash", () => {
    for (const s of [snap({ roomName: "Weekly plan" }), snap(), snap({}, { mode: 1, items: [v("t", "term")] }, [])]) expect(sentenceOf(s)).not.toMatch(/[–—-]/);
  });
});

describe("drafting", () => {
  it("coalesces one entry per room visit and arrangement; a draft takes the newest titles", () => {
    let s = draft(emptyJournal(), snap({ roomId: room.id, roomName: room.name }), prefs, ids);
    expect(s.entries).toHaveLength(1);
    expect(s.entries[0]).toMatchObject({ kind: "room", state: "draft", at: T0, roomId: room.id });
    const later = [rows[0]!, e("mail", "in2", { title: "Re: plan", state: { active: true } })];
    s = draft(s, snap({ roomId: room.id, roomName: room.name, at: T0 + 60_000 }, split, later, T0 + 60_000), prefs, ids);
    expect(s.entries).toHaveLength(1);
    expect(s.entries[0]!.at).toBe(T0);
    expect(s.entries[0]!.until).toBe(T0 + 60_000);
    expect(s.entries[0]!.panes[1]!.title).toBe("Re: plan");
    // Another arrangement is another entry, newest first.
    const one: ShellLayout = { mode: 1, items: [v("d", "docs")] };
    s = draft(s, snap({}, one, rows, T0 + 5 * 60_000), prefs, ids);
    expect(s.entries.map((x) => x.kind)).toEqual(["open", "room"]);
  });

  it("a kept entry stays as it was kept when the same moment goes on", () => {
    let s = draft(emptyJournal(), snap(), prefs, ids);
    s = keepEntry(s, s.entries[0]!.id, prefs, T0 + 1);
    s = draft(s, snap({}, split, [rows[0]!, e("mail", "z", { title: "Other", state: { active: true } })], T0 + 30_000), prefs, ids);
    expect(s.entries).toHaveLength(1);
    expect(s.entries[0]!.panes[1]!.title).toBe("Inbox");
    expect(s.entries[0]!.until).toBe(T0 + 30_000);
  });

  it("a room passed through briefly does not stay as a line", () => {
    const one: ShellLayout = { mode: 1, items: [v("d", "docs")] };
    let s = draft(emptyJournal(), snap(), prefs, ids);
    s = draft(s, snap({}, one, rows, T0 + SHORT_MS - 1), prefs, ids);
    expect(s.entries).toHaveLength(1);
    expect(s.entries[0]!.kind).toBe("open");
    s = draft(s, snap({}, split, rows, T0 + 3 * SHORT_MS), prefs, ids);
    expect(s.entries).toHaveLength(2);
  });

  it("private windows leave one gap, never a line, and break the visit", () => {
    let s = draft(emptyJournal(), snap(), prefs, ids);
    s = draft(s, { at: T0 + 60_000, panes: [], sig: "", private: true }, prefs, ids);
    s = draft(s, { at: T0 + 120_000, panes: [], sig: "", private: true }, prefs, ids);
    expect(s.entries.map((x) => x.kind)).toEqual(["gap", "split"]);
    expect(s.entries[0]).toMatchObject({ panes: [], sentence: "", sig: "", until: T0 + 120_000 });
    expect(JSON.stringify(s.entries[0])).not.toMatch(/Secret|docs|mail/);
    s = draft(s, snap({}, split, rows, T0 + 180_000), prefs, ids);
    expect(s.entries.map((x) => x.kind)).toEqual(["split", "gap", "split"]);
  });

  it("an empty screen drafts nothing", () => {
    const s = draft(emptyJournal(), snap({}, { mode: 1, items: [] }, []), prefs, ids);
    expect(s.entries).toEqual([]);
  });

  it("Keep my entries keeps each new entry for the chosen time", () => {
    const s = draft(emptyJournal(), snap(), { keepAll: true, keepFor: 30 }, ids);
    expect(s.entries[0]).toMatchObject({ state: "kept", keepFor: 30, keptBy: "auto", keptAt: T0 });
  });

  it("caps the list, letting drafts go before kept lines", () => {
    let s: JournalState = emptyJournal();
    const l1: ShellLayout = { mode: 1, items: [v("d", "docs")] };
    for (let k = 0; k < MAX_ENTRIES + 10; k++) s = draft(s, snap({}, k % 2 ? split : l1, rows, T0 + k * SHORT_MS * 2), prefs, ids);
    expect(s.entries).toHaveLength(MAX_ENTRIES);
  });
});

describe("dissolving and the keep ladder", () => {
  const base = () => {
    let s = draft(emptyJournal(), snap(), prefs, ids);
    s = draft(s, { at: T0 + 60_000, panes: [], sig: "", private: true }, prefs, ids);
    return draft(s, snap({}, { mode: 1, items: [v("d", "docs")] }, rows, T0 + 120_000), prefs, ids);
  };

  it("drafts and gaps are deleted at midnight; kept lines stay their time", () => {
    let s = base();
    s = keepEntry(s, s.entries[0]!.id, { keepAll: false, keepFor: 1 }, T0 + 130_000);
    expect(dissolve(s, T0 + 3_600_000)).toBe(s);
    const tomorrow = startOfDay(T0) + DAY_MS + 60_000;
    const next = dissolve(s, tomorrow);
    expect(next.entries.map((x) => x.state)).toEqual(["kept"]);
    expect(keptUntil(next.entries[0]!)).toBe(T0 + 130_000 + DAY_MS);
    expect(dissolve(next, T0 + 130_000 + DAY_MS).entries).toEqual([]);
  });

  it("Keep, its Undo, and a new time on the ladder for every kept line", () => {
    let s = base();
    const id = s.entries[2]!.id;
    s = keepEntry(s, id, prefs, T0);
    expect(s.entries[2]).toMatchObject({ state: "kept", keepFor: 7, keptBy: "you" });
    s = setKeepFor(s, 30);
    expect(s.entries[2]!.keepFor).toBe(30);
    expect(setKeepFor(s, 30)).toBe(s);
    s = unkeepEntry(s, id);
    expect(s.entries[2]).toMatchObject({ state: "draft" });
    expect(s.entries[2]!.keepFor).toBeUndefined();
    // A gap cannot be kept.
    const gap = s.entries[1]!.id;
    expect(keepEntry(s, gap, prefs, T0).entries[1]!.state).toBe("draft");
  });

  it("turning Keep my entries off takes back only the automatic ones", () => {
    let s = base();
    s = keepEntry(s, s.entries[2]!.id, prefs, T0);
    s = setKeepAll(s, true, prefs, T0 + 1);
    expect(s.entries.map((x) => `${x.kind}:${x.state}:${x.keptBy ?? ""}`)).toEqual(["open:kept:auto", "gap:draft:", "split:kept:you"]);
    s = setKeepAll(s, false, prefs, T0 + 2);
    expect(s.entries.map((x) => `${x.state}:${x.keptBy ?? ""}`)).toEqual(["draft:", "draft:", "kept:you"]);
    expect(setKeepAll(s, false, prefs, T0 + 3)).toBe(s);
  });
});

describe("Not this", () => {
  it("removes the entry and stops drafting about the room until Draft again; Undo puts both back", () => {
    let s = draft(emptyJournal(), snap({ roomId: room.id, roomName: room.name }), prefs, ids);
    const id = s.entries[0]!.id;
    const r = notThis(s, id, T0 + 1);
    expect(r.removed?.id).toBe(id);
    expect(r.state.entries).toEqual([]);
    expect(r.state.quiet).toEqual([{ key: `room:${room.id}`, name: "Weekly plan", at: T0 + 1 }]);
    s = r.state;
    const again = snap({ roomId: room.id, roomName: room.name, at: T0 + 10 * 60_000 }, split, rows, T0 + 10 * 60_000);
    expect(isQuiet(s, again)).toBe(true);
    expect(draft(s, again, prefs, ids)).toBe(s);
    // Undo
    const back = undoNotThis(s, r.removed!, r.index, r.rule);
    expect(back.entries.map((x) => x.id)).toEqual([id]);
    expect(back.quiet).toEqual([]);
    // Draft again
    const freed = draftAgain(s, quietKeyOf({ roomId: room.id, sig: "" }));
    expect(freed.quiet).toEqual([]);
    expect(draft(freed, again, prefs, ids).entries).toHaveLength(1);
  });

  it("on a loose arrangement it silences that arrangement", () => {
    const s = draft(emptyJournal(), snap(), prefs, ids);
    const r = notThis(s, s.entries[0]!.id, T0);
    expect(r.state.quiet[0]).toMatchObject({ key: "sig:2|docs:main,mail:main|", name: "Docs and Mail" });
    expect(draft(r.state, snap({}, split, rows, T0 + 3_600_000), prefs, ids).entries).toEqual([]);
  });
});

describe("actions", () => {
  it("Redo picks the focused pane with an address", () => {
    const s = draft(emptyJournal(), snap(), prefs, ids);
    expect(redoPane(s.entries[0]!)).toMatchObject({ app: "docs", address: "https://docs.example/plan" });
    expect(redoPane({ panes: [{ app: "mail", view: "main", appName: "Mail", title: "" }] })?.app).toBe("mail");
    expect(redoPane({ panes: [] })).toBeNull();
  });

  it("Into a note quotes the entry with its links", () => {
    const s = draft(emptyJournal(), snap({ roomId: room.id, roomName: room.name }), prefs, ids);
    expect(noteText(s.entries[0]!, clock)).toBe("> 11:25 · Weekly plan with Docs and Mail side by side\n\n- Weekly plan: https://docs.example/plan");
  });

  it("splits today from earlier kept lines", () => {
    let s = draft(emptyJournal(), snap(), prefs, ids);
    s = keepEntry(s, s.entries[0]!.id, prefs, T0);
    const tomorrow = T0 + DAY_MS;
    s = draft(s, snap({}, { mode: 1, items: [v("d", "docs")] }, rows, tomorrow), prefs, ids);
    const d = splitByDay(s.entries, tomorrow);
    expect(d.today).toHaveLength(1);
    expect(d.earlier).toHaveLength(1);
  });
});

describe("parsing", () => {
  it("round-trips and drops what is not valid", () => {
    let s = draft(emptyJournal(), snap({ roomId: room.id, roomName: room.name }), prefs, ids);
    s = draft(s, { at: T0 + 60_000, panes: [], sig: "", private: true }, prefs, ids);
    s = keepEntry(s, s.entries[1]!.id, prefs, T0);
    s = notThis(draft(s, snap({}, { mode: 1, items: [v("d", "docs")] }, rows, T0 + 120_000), prefs, ids), "nope", T0).state;
    const back = parseJournal(serializeJournal(s));
    expect(back).toEqual(s);
    expect(parseJournal("not json")).toEqual(emptyJournal());
    expect(parseJournal({ v: 2, entries: [] })).toEqual(emptyJournal());
    const bad = parseJournal({ v: 1, entries: [{ id: "a", at: 1, kind: "room", panes: [] }, { id: "b", at: 2, kind: "gap", panes: [{ app: "x" }], sentence: "leak" }, { id: "b", at: 3, kind: "gap" }], quiet: [{ key: "evil", name: "x" }] });
    expect(bad.entries).toEqual([{ id: "b", at: 2, until: 2, kind: "gap", panes: [], sig: "", sentence: "", state: "draft" }]);
    expect(bad.quiet).toEqual([]);
  });

  it("drops a query or fragment that slipped into a stored address", () => {
    const back = parseJournal({ v: 1, entries: [{ id: "a", at: 1, kind: "open", panes: [{ app: "b", view: "main", title: "T", address: "https://x.example/p?token=1#f" }] }], quiet: [] });
    expect(back.entries[0]!.panes[0]!.address).toBe("https://x.example/p");
    expect(back.entries[0]!.sentence).toBe("T in b");
  });

  it("serializes under a size cap by dropping the oldest", () => {
    let s: JournalState = emptyJournal();
    for (let k = 0; k < 20; k++) s = draft(s, snap({}, k % 2 ? split : { mode: 1, items: [v("d", "docs")] }, rows, T0 + k * SHORT_MS * 2), prefs, ids);
    const out = serializeJournal(s, 4000);
    expect(out.length).toBeLessThanOrEqual(4000);
    expect(parseJournal(out).entries[0]!.id).toBe(s.entries[0]!.id);
  });

  it("reads preferences with Keep my entries off by default", () => {
    expect(parsePrefs(null)).toEqual({ keepAll: false, keepFor: 7 });
    expect(parsePrefs('{"keepAll":"yes","keepFor":3}')).toEqual({ keepAll: false, keepFor: 7 });
    expect(parsePrefs({ keepAll: true, keepFor: 30 })).toEqual({ keepAll: true, keepFor: 30 });
  });
});

// ---------------------------------------------------------------- reopen as it was

describe("Reopen as it was", () => {
  const entryOf = (o: Partial<JournalEntry> = {}): JournalEntry => {
    const s = snap();
    return { id: "jr_asit0001", at: T0, until: T0 + 10 * 60_000, kind: "split", panes: s.panes, sig: s.sig, sentence: sentenceOf(s), state: "draft", ...(s.layout ? { layout: s.layout } : {}), ...o };
  };
  const base: AsItWasEnv = { fromTape: false, installed: () => true, onScreen: () => false, room: null, clock };

  it("knows the column each pane stood in, the dock last", () => {
    const l: ShellLayout = { mode: 3, items: [v("d", "docs", "pane", { col: 0 }), v("m", "mail", "pane", { col: 2 }), v("t", "term", "dock")] };
    const s = snapshotOf(l, rows, env({ focusedId: "d" }));
    const e = { panes: s.panes, layout: s.layout };
    expect(entryColumns(e).map((c) => [c.pane.app, c.col])).toEqual([["docs", 0], ["mail", 2], ["term", null]]);
    expect(entryColumns({ panes: s.panes }).map((c) => c.col)).toEqual([0, 1, null]);
  });

  it("tells one arrangement from another by views and columns, not sizes", () => {
    const a = must(snap().layout, "snapshot layout");
    expect(sameArrangement(a, { ...a, weights: [0.7, 0.3] })).toBe(true);
    expect(sameArrangement(a, snap({}, { mode: 2, items: [v("m", "mail"), v("d", "docs")] }).layout)).toBe(false);
    expect(sameArrangement(a, undefined)).toBe(false);
  });

  it("says what opens and what can't be restored, private content always named", () => {
    const p = asItWasPlan(entryOf(), base);
    expect(p.ok).toBe(true);
    expect(p.via).toBe("journal");
    expect(p.opens).toBe("Opens the 11:25 desk: Docs and Mail side by side.");
    expect(p.notRestored[0]).toBe("Private tabs and windows are never reopened.");
    expect(p.notRestored).toContain("Docs and Mail open fresh, not on what they showed.");
    expect(p.notRestored.at(-1)).toBe("Pages load live, at the top: where you were in them isn't kept.");
  });

  it("names a Browser page by its address, and the views already open keep what they show", () => {
    const panes = [{ app: BROWSER_APP, view: "main", appName: "Browser", title: "PR 12", address: "https://www.github.com/mini/pull/12" }, { app: "mail", view: "main", appName: "Mail", title: "" }];
    const p = asItWasPlan(entryOf({ panes, layout: undefined }), { ...base, onScreen: (a) => a === "mail" });
    expect(p.opens).toBe("Opens the 11:25 desk: Browser at github.com/mini/pull/12 and Mail side by side.");
    expect(p.notRestored).toContain("Mail is already open, so it keeps what it shows now.");
    expect(p.notRestored.join(" ")).not.toContain("open fresh");
  });

  it("from the Tape: a pane that was private stays empty and is said to", () => {
    const p = asItWasPlan(entryOf(), { ...base, fromTape: true, blankCols: [1] });
    expect(p.via).toBe("tape");
    expect(p.opens).toBe("Opens the 11:25 desk: Docs.");
    expect(p.notRestored[0]).toBe("A pane that was private stays empty, and private tabs and windows are never reopened.");
    expect(p.notRestored.join(" ")).not.toContain("open fresh");
  });

  it("leaves out apps that aren't installed, and says nothing can open when none can", () => {
    const p = asItWasPlan(entryOf(), { ...base, installed: (a) => a === "docs" });
    expect(p.opens).toBe("Opens the 11:25 desk: Docs.");
    expect(p.notRestored).toContain("Mail isn't installed here, so it stays out.");
    const none = asItWasPlan(entryOf(), { ...base, installed: () => false });
    expect(none.ok).toBe(false);
    expect(none.opens).toBe("Nothing from the 11:25 desk can be opened here.");
  });

  it("enters a room that still keeps that arrangement, and never rewrites one that changed", () => {
    const e = entryOf({ kind: "room", roomId: room.id, roomName: room.name });
    const same = asItWasPlan(e, { ...base, room: { name: room.name, state: "same" } });
    expect(same.via).toBe("room");
    expect(same.opens).toBe("Opens Weekly plan as it was at 11:25: Docs and Mail side by side.");
    const changed = asItWasPlan(e, { ...base, room: { name: room.name, state: "changed" } });
    expect(changed.via).toBe("journal");
    expect(changed.opens).toBe("Opens the 11:25 desk from Weekly plan: Docs and Mail side by side.");
    expect(changed.notRestored).toContain("Weekly plan stays as you have arranged it since; this desk opens outside the room.");
    const gone = asItWasPlan(e, { ...base, room: { name: room.name, state: "gone" } });
    expect(gone.notRestored).toContain("The room Weekly plan is gone, so this desk opens on its own.");
  });

  it("finds the Tape's moment for an entry: same room and time, same apps in the same columns", () => {
    const e = entryOf();
    const m = (o: Partial<Parameters<typeof tapeMomentFor>[1][number]> = {}) => ({ at: T0 - 60_000, until: T0 + 5 * 60_000, workspace: "w", panes: [{ col: 0, appId: "docs" }, { col: 1, appId: "mail" }], ...o });
    const good = m();
    const longer = m({ at: T0, until: T0 + 9 * 60_000 });
    expect(tapeMomentFor(e, [good, longer], "w")).toBe(longer);
    expect(tapeMomentFor(e, [m({ panes: [{ col: 0, appId: "docs" }, { col: 1, appId: "mail", blank: true }] })], "w")).not.toBeNull();
    expect(tapeMomentFor(e, [m({ at: T0 - DAY_MS, until: T0 - DAY_MS + 1 })], "w")).toBeNull();
    expect(tapeMomentFor(e, [m({ workspace: "other" })], "w")).toBeNull();
    expect(tapeMomentFor(e, [m({ room: "Weekly plan" })], "w")).toBeNull();
    expect(tapeMomentFor(e, [m({ panes: [{ col: 0, appId: "docs" }, { col: 1, appId: "term" }] })], "w")).toBeNull();
    expect(tapeMomentFor(e, [m({ panes: [{ col: 0, appId: "docs" }, { col: 1, appId: "mail" }, { col: 2, appId: "term", blank: true }] })], "w")).toBeNull();
    expect(tapeMomentFor(e, [m({ dock: { appId: "term" } })], "w")).toBeNull();
  });
});
