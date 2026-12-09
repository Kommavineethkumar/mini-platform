// Dashboard that writes itself, the Dashboard's rules (core/dashWrite.ts): which widgets are proposed and why, when a tile is offered
// for removal, Not now, and the tally. Nothing here changes a layout.
import { describe, expect, it } from "vitest";
import type { DashWriteHint } from "@mini/types";
import {
  DISMISSALS_TO_DROP, IDLE_DAYS, MAX_ADDS, NOT_NOW_DAYS, SEEN_DAYS, addId, dayOf, emptyLedger, forget, notNow, noteDay, notePress, parseHints, parseLedger, propose, removeId, syncTiles,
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
  it("forgets the tally but keeps the person's answers", () => {
    const l = forget({ notNow: { x: NOW + 1 }, dismissed: { x: 1 }, tiles: { a: { since: 1 } }, days: ["2026-12-01"] });
    expect(l).toEqual({ notNow: { x: NOW + 1 }, dismissed: { x: 1 }, tiles: {}, days: [] });
  });
  it("reads a saved ledger leniently", () => {
    expect(parseLedger(null)).toEqual(emptyLedger());
    expect(parseLedger({ notNow: { a: 1, b: "x" }, dismissed: [], tiles: { t: { since: 3, press: "no" }, u: { press: 1 } }, days: ["2026-12-01", "bad", 4] }))
      .toEqual({ notNow: { a: 1 }, dismissed: {}, tiles: { t: { since: 3 } }, days: ["2026-12-01"] });
  });
});
