// Dashboard that writes itself, the Dashboard's rules (core/dashWrite.ts): which widgets are proposed and why, when a tile is offered
// for removal, Not now, and the tally. Nothing here changes a layout.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DashWriteHint, DashWritePart } from "@mini/types";
import {
  DISMISSALS_TO_DROP, IDLE_DAYS, MAX_ADDS, NOT_NOW_DAYS, SEEN_DAYS, addId, countAgain, dayLineId, dayOf, emptyLedger, forget, notNow, noteDay, notePress, parseHints, parseLedger, propose,
  removeId, rework, setAside, setLines, syncTiles,
  type DwLedger, type ProposeInput,
} from "../src/core/dashWrite";
import { MAX_ITEMS } from "../src/core/doc";
import type { Doc, Instance, WidgetDecl } from "../src/core/types";

const DAY = 86_400_000;
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const NOW = new Date(2026, 11, 9, 10, 0).getTime();
const decl = (appId: string, id: string, title: string, over: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId, appName: must(appId.split(".").pop(), "app name"), id, title, action: `${appId}.${id}.v1`, sizes: ["s", "m"], defaultSize: "m", refreshSec: 60, ...over });
const hint = (app: string, because: string, score = 10, over: Partial<DashWriteHint> = {}): DashWriteHint => ({ app, appName: app, because, evidence: ["Opened today at 9:00"], signals: ["opens"], score, ...over });
const inst = (id: string, ref: Instance["ref"]): Instance => ({ id, ref, size: "m" });
const doc = (...items: Instance[]): Doc => ({ v: 1, items, customs: {}, edited: true, seeded: [] });
const SCHED = decl("dev.mini.schedule", "next", "Up next"), NOTES = decl("dev.mini.notes", "pinned", "Pinned notes"), TERM = decl("dev.mini.terminal", "sessions", "Sessions");
const input = (over: Partial<ProposeInput> = {}): ProposeInput => ({ hints: [], doc: doc(), decls: [SCHED, NOTES, TERM], ledger: emptyLedger(), now: NOW, titleOf: (i) => i.title ?? i.id, ...over });
/** The Dashboard on screen on each of the last `n` days. */
const days = (n: number) => Array.from({ length: n }, (_, i) => dayOf(NOW - (n - 1 - i) * DAY));

describe("reading the shell's hints", () => {
  it("drops what is malformed, cleans the words and keeps known signals", () => {
    const hints = parseHints([null, { app: "a" }, { app: "a", appName: "A", because: "  You open A\u0007 most mornings ", evidence: ["x", 3, "y"], signals: ["opens", "spying"], score: "high" }]);
    expect(hints).toEqual([{ app: "a", appName: "A", because: "You open A most mornings", evidence: ["x", "y"], signals: ["opens"], score: 0 }]);
    expect(parseHints("nope")).toEqual([]);
  });
  it("cuts a because line to 80 characters", () => {
    const [h] = parseHints([{ app: "a", appName: "A", because: "x".repeat(200) }]);
    expect(Array.from(must(h, "hint").because).length).toBe(80);
  });
});

describe("add proposals", () => {
  it("proposes a widget of each hinted app, strongest first, at most two", () => {
    const p = propose(input({ hints: [hint(NOTES.appId, "Notes", 5), hint(SCHED.appId, "You open Schedule most mornings", 50), hint(TERM.appId, "Terminal", 20)] }));
    expect(p.map((x) => x.id)).toEqual([addId(SCHED.appId, "next"), addId(TERM.appId, "sessions")]);
    expect(p).toHaveLength(MAX_ADDS);
    expect(p[0]).toMatchObject({ kind: "add", because: "You open Schedule most mornings", evidence: ["Opened today at 9:00"] });
  });
  it("skips a widget already on the Dashboard and takes the app's next one", () => {
    const two = decl(SCHED.appId, "week", "This week");
    const p = propose(input({ decls: [SCHED, two], hints: [hint(SCHED.appId, "Schedule")], doc: doc(inst("a", { t: "app", app: SCHED.appId, widget: "next" })) }));
    expect(p.map((x) => x.id)).toEqual([addId(SCHED.appId, "week")]);
  });
  it("skips widgets that cannot go on the Dashboard, Library widgets and the Suggested shelf's cards", () => {
    const side = decl("a", "side", "Side", { placements: ["sidebar"] }), lib = decl("b", "lib", "Lib", { library: true });
    expect(propose(input({ decls: [side, lib, SCHED], hints: [hint("a", "A"), hint("b", "B"), hint(SCHED.appId, "S")], shelf: new Set([`${SCHED.appId}/next`]) }))).toEqual([]);
  });
  it("proposes nothing on a full dashboard, a fixed one, or with no doc", () => {
    const full = doc(...Array.from({ length: MAX_ITEMS }, (_, i) => inst(`b${i}`, { t: "builtin", id: "clock" })));
    expect(propose(input({ doc: full, hints: [hint(SCHED.appId, "S")] }))).toEqual([]);
    expect(propose(input({ fixed: true, hints: [hint(SCHED.appId, "S")] }))).toEqual([]);
    expect(propose(input({ doc: null, hints: [hint(SCHED.appId, "S")] }))).toEqual([]);
  });
});

describe("Not now", () => {
  const id = addId(SCHED.appId, "next");
  it("hides a proposal for two weeks, and for good the second time", () => {
    let l = notNow(emptyLedger(), id, NOW);
    expect(l.notNow[id]).toBe(NOW + NOT_NOW_DAYS * DAY);
    expect(propose(input({ ledger: l, hints: [hint(SCHED.appId, "S")] }))).toEqual([]);
    expect(propose(input({ ledger: l, now: NOW + (NOT_NOW_DAYS + 1) * DAY, hints: [hint(SCHED.appId, "S")] })).map((p) => p.id)).toEqual([id]);
    l = notNow(l, id, NOW + (NOT_NOW_DAYS + 1) * DAY);
    expect(l.dismissed[id]).toBe(DISMISSALS_TO_DROP);
    expect(propose(input({ ledger: l, now: NOW + 100 * DAY, hints: [hint(SCHED.appId, "S")] }))).toEqual([]);
  });
  it("drops snoozes that ran out", () => {
    const l = notNow({ ...emptyLedger(), notNow: { old: NOW - 1 } }, id, NOW);
    expect(Object.keys(l.notNow)).toEqual([id]);
  });
});

describe("remove proposals", () => {
  const old = NOW - (IDLE_DAYS + 2) * DAY;
  const pinned = inst("p", { t: "app", app: NOTES.appId, widget: "pinned" });
  const ledger = (over: Partial<DwLedger> = {}): DwLedger => ({ ...emptyLedger(), tiles: { p: { since: old } }, days: days(SEEN_DAYS), ...over });

  it("offers a tile nobody pressed for three weeks while the Dashboard was in use", () => {
    const [p] = propose(input({ doc: doc({ ...pinned, title: "Pinned notes" }), ledger: ledger() }));
    expect(p).toMatchObject({ kind: "remove", id: removeId("p"), inst: "p", title: "Pinned notes" });
    expect(p?.because).toBe(`Not pressed in 3 weeks, on ${SEEN_DAYS} days you had the Dashboard open`);
    expect(p?.evidence[0]).toMatch(/^Not pressed since Mini started counting on /);
  });
  it("waits while the Dashboard was hardly opened, the tile was pressed lately, or it is new to the count", () => {
    expect(propose(input({ doc: doc(pinned), ledger: ledger({ days: days(SEEN_DAYS - 1) }) }))).toEqual([]);
    expect(propose(input({ doc: doc(pinned), ledger: ledger({ tiles: { p: { since: old, press: NOW - 3 * DAY } } }) }))).toEqual([]);
    expect(propose(input({ doc: doc(pinned), ledger: ledger({ tiles: { p: { since: NOW - 5 * DAY } } }) }))).toEqual([]);
  });
  it("never offers a built-in widget, and only one tile at a time, the longest unpressed", () => {
    const clock = inst("c", { t: "builtin", id: "clock" }), mine = inst("m", { t: "custom", id: "x" });
    const p = propose(input({ doc: doc(clock, pinned, mine), ledger: ledger({ tiles: { c: { since: old - 9 * DAY }, p: { since: old }, m: { since: old - 5 * DAY } } }) }));
    expect(p.map((x) => x.id)).toEqual([removeId("m")]);
  });
  it("counts days from the last press", () => {
    const pressed = old - 2 * DAY;
    const [p] = propose(input({ doc: doc(pinned), ledger: ledger({ tiles: { p: { since: old - 30 * DAY, press: pressed } } }) }));
    expect(p?.evidence[0]).toMatch(/^Last pressed /);
  });
  it("respects Not now", () => {
    expect(propose(input({ doc: doc(pinned), ledger: notNow(ledger(), removeId("p"), NOW) }))).toEqual([]);
  });
});

describe("toggle what you did this week", () => {
  const opens: DashWritePart = {
    signal: "opens", because: "You open Schedule most mornings", score: 40,
    partial: { one: "You opened Schedule on 1 day that still counts", many: "You opened Schedule on {n} days that still count" },
    lines: [{ id: "opens:s:1", text: "Opened yesterday at 9:04" }, { id: "opens:s:2", text: "Opened Monday at 8:58" }, { id: "opens:s:3", text: "Opened Sunday at 9:15" }, { id: "opens:s:4", text: "Opened Friday at 9:00" }],
  };
  const events: DashWritePart = {
    signal: "schedule", because: "You have 2 events on Schedule today", score: 16,
    partial: { one: "You have 1 event on Schedule that still counts", many: "You have {n} events on Schedule that still count" },
    lines: [{ id: "event:s:1", text: "An event today at 14:00" }, { id: "event:s:2", text: "An event today at 16:00" }],
  };
  const sched = (over: Partial<DashWriteHint> = {}): DashWriteHint => hint(SCHED.appId, "You open Schedule most mornings", 56, { evidence: [...opens.lines, ...events.lines].map((l) => l.text), signals: ["opens", "schedule"], parts: [opens, events], ...over });
  const off = (...ids: string[]) => setLines(emptyLedger(), ids, false, NOW);

  it("reads the parts leniently: bad lines, repeated ids and parts with no line are dropped, six lines in all", () => {
    const [h] = parseHints([{
      app: "a", appName: "A", because: "B", evidence: [], signals: ["opens"], score: 1,
      parts: [
        { signal: "opens", because: "B", partial: { one: "o", many: "{n} m" }, score: 5, lines: [{ id: "x", text: "One" }, { id: "x", text: "Again" }, { id: 3, text: "No id" }, { id: "y", text: "" }, ...Array.from({ length: 8 }, (_, i) => ({ id: `l${i}`, text: `Line ${i}` }))] },
        { signal: "spying", because: "B", partial: { one: "o", many: "m" }, score: 5, lines: [{ id: "z", text: "Z" }] },
        { signal: "room", because: "B", partial: { one: "o" }, score: 5, lines: [{ id: "r", text: "R" }] },
        { signal: "schedule", because: "B", partial: { one: "o", many: "m" }, score: 5, lines: [] },
      ],
    }]);
    const parts = must(must(h, "hint").parts, "parts");
    expect(parts).toHaveLength(1);
    expect(parts[0]?.lines.map((l) => l.id)).toEqual(["x", "l0", "l1", "l2", "l3", "l4"]);
    expect(parseHints([{ app: "a", appName: "A", because: "B", parts: "no" }])[0]).not.toHaveProperty("parts");
  });

  it("a hint with every line on, or with no parts, is as the shell sent it", () => {
    expect(rework(sched(), emptyLedger())).toEqual(sched());
    const plain = hint(SCHED.appId, "S");
    expect(rework(plain, off("opens:s:1"))).toBe(plain);
  });

  it("works a hint out again from the lines left on: fewer lines, weaker, and a because line that says how many still count", () => {
    const r = must(rework(sched(), off("opens:s:1", "opens:s:2")), "reworked hint");
    expect(r.because).toBe("You opened Schedule on 2 days that still count");
    expect(r.score).toBe(40 / 2 + 16);
    expect(r.evidence).toEqual(["Opened Sunday at 9:15", "Opened Friday at 9:00", "An event today at 14:00", "An event today at 16:00"]);
    // The events rule is stronger now and keeps its own words, since all its lines are on.
    expect(must(rework(sched(), off("opens:s:1", "opens:s:2", "opens:s:3")), "hint").because).toBe("You have 2 events on Schedule today");
    expect(must(rework(sched(), off("event:s:1")), "hint").because).toBe("You open Schedule most mornings");
    expect(must(rework(sched(), off("opens:s:1", "opens:s:2", "opens:s:3", "opens:s:4", "event:s:2")), "hint").because).toBe("You have 1 event on Schedule that still counts");
  });

  it("withdraws a hint when every line behind it is off", () => {
    const all = [...opens.lines, ...events.lines].map((l) => l.id);
    expect(rework(sched(), off(...all))).toBeNull();
    expect(propose(input({ hints: [sched()], ledger: off(...all) }))).toEqual([]);
  });

  it("shows every line as a switch, and re-ranks proposals by what still counts", () => {
    const notes = hint(NOTES.appId, "You open Notes most days", 30, { parts: [{ ...opens, because: "You open Notes most days", score: 30, lines: [{ id: "opens:n:1", text: "Opened today at 9:00" }] }] });
    const [first] = propose(input({ hints: [sched(), notes], ledger: off("opens:s:1") }));
    expect(first?.kind === "add" && first.lines.map((l) => [l.id, l.on])).toEqual([["opens:s:1", false], ["opens:s:2", true], ["opens:s:3", true], ["opens:s:4", true], ["event:s:1", true], ["event:s:2", true]]);
    const ranked = propose(input({ hints: [sched(), notes], ledger: off("opens:s:1", "opens:s:2", "opens:s:3", "event:s:1") }));
    expect(ranked.map((p) => p.id)).toEqual([addId(NOTES.appId, "pinned"), addId(SCHED.appId, "next")]);
  });

  it("remembers switches per line, Count everything again puts them back, and old notes are dropped", () => {
    let l = setLines(emptyLedger(), ["a", "b"], false, NOW);
    expect(l.off).toEqual({ a: NOW, b: NOW });
    expect(setLines(l, ["a"], false, NOW + 1)).toBe(l);
    l = setLines(l, ["a"], true, NOW);
    expect(l.off).toEqual({ b: NOW });
    expect(setLines(l, ["c"], false, NOW + 61 * DAY).off).toEqual({ c: NOW + 61 * DAY });
    expect(countAgain({ ...l, off: { a: 1, b: 2 } }, ["a"]).off).toEqual({ b: 2 });
    expect(countAgain({ ...l, off: { a: 1, b: 2 } }).off).toEqual({});
    const none = emptyLedger();
    expect(countAgain(none)).toBe(none);
    expect(parseLedger(setLines(emptyLedger(), ["opens:s:1"], false, NOW)).off).toEqual({ "opens:s:1": NOW });
  });

  it("counts what the switches set aside", () => {
    const all = [...opens.lines, ...events.lines].map((l) => l.id);
    expect(setAside(input({ hints: [sched()], ledger: off(...all) }))).toBe(1);
    expect(setAside(input({ hints: [sched()], ledger: off("opens:s:1") }))).toBe(0);
    expect(setAside(input({ hints: [sched()] }))).toBe(0);
  });

  it("keeps the switches and the rewritten because line still under reduced motion", () => {
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    expect(css).toContain(':root[data-motion="reduced"] .dw-because.dw-changed { animation: none; }');
    expect(css).toContain('@media (prefers-reduced-motion: reduce) { :root:not([data-motion="full"]) .dw-because.dw-changed { animation: none; } }');
    // The switches are the kit's Toggle: the kit stops their knobs under either form of reduced motion.
    const kit = readFileSync(new URL("../../../ui/kit/src/tokens.css", import.meta.url), "utf8");
    expect(kit).toContain(':root[data-motion="reduced"] .mini-switch, :root[data-motion="reduced"] .mini-switch > span,');
    expect(kit).toContain(':root:not([data-motion="full"]) .mini-switch, :root:not([data-motion="full"]) .mini-switch > span,');
  });

  describe("a widget's removal offer counts only the days left on", () => {
    const old = NOW - (IDLE_DAYS + 2) * DAY;
    const pinned = inst("p", { t: "app", app: NOTES.appId, widget: "pinned" });
    const ledger = (n: number, over: Partial<DwLedger> = {}): DwLedger => ({ ...emptyLedger(), tiles: { p: { since: old } }, days: days(n), ...over });
    it("lists each day as a switch, newest first", () => {
      const [p] = propose(input({ doc: doc(pinned), ledger: ledger(SEEN_DAYS) }));
      expect(p?.lines.map((l) => l.id)).toEqual(days(SEEN_DAYS).reverse().map(dayLineId));
      expect(p?.lines[0]?.text).toMatch(/^Dashboard open /);
      expect(p?.lines.every((l) => l.on)).toBe(true);
    });
    it("says how many days still count, and withdraws the offer below five", () => {
      const seven = days(SEEN_DAYS + 2);
      const [p] = propose(input({ doc: doc(pinned), ledger: setLines(ledger(SEEN_DAYS + 2), [dayLineId(must(seven[0], "day"))], false, NOW) }));
      expect(p?.because).toBe(`Not pressed in 3 weeks, on ${SEEN_DAYS + 1} days you had the Dashboard open`);
      expect(p?.lines.filter((l) => !l.on).map((l) => l.id)).toEqual([dayLineId(must(seven[0], "day"))]);
      expect(propose(input({ doc: doc(pinned), ledger: setLines(ledger(SEEN_DAYS), [dayLineId(must(days(SEEN_DAYS)[0], "day"))], false, NOW) }))).toEqual([]);
      expect(setAside(input({ doc: doc(pinned), ledger: setLines(ledger(SEEN_DAYS), [dayLineId(must(days(SEEN_DAYS)[0], "day"))], false, NOW) }))).toBe(1);
    });
  });
});

describe("the tally", () => {
  it("notes each day once", () => {
    const l = noteDay(emptyLedger(), NOW);
    expect(l.days).toEqual([dayOf(NOW)]);
    expect(noteDay(l, NOW + 1000)).toBe(l);
  });
  it("notes a press, starting the count if needed", () => {
    expect(notePress(emptyLedger(), "a", NOW).tiles.a).toEqual({ since: NOW, press: NOW });
    expect(notePress({ ...emptyLedger(), tiles: { a: { since: 5 } } }, "a", NOW).tiles.a).toEqual({ since: 5, press: NOW });
  });
  it("starts new tiles and forgets gone ones, returning the same ledger when nothing changed", () => {
    const l = syncTiles({ ...emptyLedger(), tiles: { gone: { since: 1 }, kept: { since: 2 } } }, doc(inst("kept", { t: "builtin", id: "clock" }), inst("new", { t: "builtin", id: "clock" })), NOW);
    expect(l.tiles).toEqual({ kept: { since: 2 }, new: { since: NOW } });
    expect(syncTiles(l, doc(inst("kept", { t: "builtin", id: "clock" }), inst("new", { t: "builtin", id: "clock" })), NOW + 1)).toBe(l);
    expect(syncTiles(l, null, NOW)).toBe(l);
  });
  it("forgets the tally, and the switched-off lines (each names a moment), but keeps the person's Not now answers", () => {
    const l = forget({ notNow: { x: NOW + 1 }, dismissed: { x: 1 }, tiles: { a: { since: 1 } }, days: ["2026-12-01"], off: { "day:2026-12-01": NOW } });
    expect(l).toEqual({ notNow: { x: NOW + 1 }, dismissed: { x: 1 }, tiles: {}, days: [], off: {} });
  });
  it("reads a saved ledger leniently", () => {
    expect(parseLedger(null)).toEqual(emptyLedger());
    expect(parseLedger({ notNow: { a: 1, b: "x" }, dismissed: [], tiles: { t: { since: 3, press: "no" }, u: { press: 1 } }, days: ["2026-12-01", "bad", 4], off: { "opens:a:1": 5, bad: "x" } }))
      .toEqual({ notNow: { a: 1 }, dismissed: {}, tiles: { t: { since: 3 } }, days: ["2026-12-01"], off: { "opens:a:1": 5 } });
  });
});
