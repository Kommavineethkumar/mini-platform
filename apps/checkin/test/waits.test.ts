import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { Need } from "../src/askHelp";
import type { CheckinDay } from "../src/checkinDays";
import type { Handover, Row } from "../src/handover";
import type { RoundEntry } from "../src/round";
import { type Ended, type Looked, readLooked, waitAsked, waitId, waitsOf } from "../src/waits";
import { checkinWidget } from "../src/widget";

const NOW = Date.parse("2026-12-16T09:00Z"), HOUR = 3_600_000, DAY = 24 * HOUR, today = "2026-12-16";
const looked: Looked = { who: "me1", at: NOW - 1000, canWrite: true };
const base = { me: "me1", now: NOW, today, zone: "UTC", looked };
const need = (key: string, name = "Rico", text = "API keys"): Need => ({ b: { key, name, text } as Need["b"], at: NOW - HOUR, others: [] });
const row = (id: string, state: Row["state"] = "waits", mine = true): Row => ({ id, n: 1, text: `Line ${id}`, state, to: { id: mine ? "me1" : "u9", name: "x", mine } });
const hand = (rows: Row[], o: Partial<Handover> = {}): Handover => ({ who: "u2", name: "Asha", mine: false, back: "2026-12-21", at: NOW - HOUR, over: false, unsent: false, rows, ...o });
const ended: Ended = { b: { key: "k9", text: "Legal review" }, over: { title: "Planning", end: NOW - HOUR } };
const day: CheckinDay = { day: today, from: NOW - 9 * HOUR, to: NOW + 15 * HOUR, by: NOW + 2 * HOUR, opens: NOW - 20 * HOUR };
const round = (o: Partial<RoundEntry> = {}): RoundEntry => ({ id: "round", seq: 1, by: "u3", at: NOW - 5000, value: { kind: "round", id: "r1", since: 0, stops: [{ id: "u3", name: "Cara" }], at: 0, far: 0, name: "Cara" }, ...o });
const widget = (w: ReturnType<typeof waitsOf>) => checkinWidget({ shared: true, now: NOW, feed: [], waits: w });

describe("what waits for one person", () => {
  it("says who and what, and puts what holds others up before what is one's own", () => {
    const all = waitsOf({ ...base, needs: [need("k1")], ended: [ended], hands: [hand([row("a"), row("b"), row("c", "have"), row("d", "waits", false)])], round: round(), day });
    expect(all.map(w => [w.id, w.title, w.more])).toEqual([
      ["round", "Cara started going round the check-ins", "Open to join"],
      ["need:k1", "Rico needs you", "API keys"],
      ["hand:u2", "Asha hands you 2 things until Monday", "Line a, and 1 more"],
      ["sorted:k9", "Was it sorted out in Planning?", "Legal review"],
      ["day", expect.stringMatching(/^Check in by 11:00/), "It is a check-in day, and you have not checked in yet"],
    ]);
    const w = widget(all);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map(i => i.id)).toEqual(["round", "need:k1", "hand:u2"]);
    expect(w.items?.map(i => i.open.params?.waits)).toEqual(["round", "need:k1", "hand:u2"]);
    expect(w.items?.every(i => i.action === undefined)).toBe(true);
    expect(w.footer?.text).toBe("2 more wait for you");
    expect(w.glance?.text).toBe("5 things wait for you");
  });

  it("asks what came of a handover once its writer is back, and stops when that is said, or it is not mine", () => {
    expect(waitsOf({ ...base, hands: [hand([row("a", "have"), row("b", "done")], { over: true, back: today })] })).toMatchObject([{ title: "Asha is back. Say what came of 1 thing", more: "Line a" }]);
    for (const h of [hand([row("a", "done")], { over: true }), hand([row("a", "have")]), hand([row("a", "cant")]), hand([row("a", "waits", false)]), hand([row("a")], { mine: true })]) expect(waitsOf({ ...base, hands: [h] })).toEqual([]);
  });

  it("asks nobody into a round they lead, joined or left, or that has not moved for a while", () => {
    expect(waitsOf({ ...base, looked: null, round: round() })).toHaveLength(1);
    for (const o of [{ round: round({ by: "me1" }) }, { round: round({ at: NOW - 60_000 }) }, { round: round({ value: { ...round().value, over: true } }) }, { round: round(), looked: { ...looked, round: "r1" } }]) expect(waitsOf({ ...base, ...o })).toEqual([]);
  });

  it("asks somebody who can only read for nothing they cannot do", () => {
    expect(waitsOf({ ...base, looked: { ...looked, canWrite: false }, needs: [need("k")], hands: [hand([row("a")])], ended: [ended], day, round: round() }).map(w => w.id)).toEqual(["round"]);
    // Whether they are counted on a check-in day is the page's word, and without it nothing is said.
    for (const l of [null, { ...looked, uncounted: true as const }]) expect(waitsOf({ ...base, looked: l, day })).toEqual([]);
    expect(waitsOf({ ...base, day: { ...day, by: NOW - 1 } })[0]?.title).toBe("You can still check in");
  });

  it("says how old the copy is once that is another day, and long words never push that out", () => {
    const old = { ...looked, at: NOW - 3 * DAY };
    const items = widget(waitsOf({ ...base, looked: old, needs: [need("k", "Rico", "x ".repeat(900))], day })).items ?? [];
    expect(items[0]?.subtitle).toMatch(/… · as of \p{L}+$/u);
    expect(items[0]?.subtitle.length).toBeLessThanOrEqual(120);
    // The check-ins are read fresh.
    expect(items[1]?.subtitle).not.toContain("as of");
  });

  it("names nobody's absence and no meeting in the glance, which others may see", () => {
    expect(widget(waitsOf({ ...base, hands: [hand([row("a")])] })).glance?.text).toBe("1 thing waits for you");
    expect(widget(waitsOf({ ...base, ended: [ended] })).glance?.text).toBe("1 thing waits for you");
    expect(widget(waitsOf({ ...base, day })).glance?.text).toMatch(/^Check in by 11:00/);
  });

  it("reads only its own link and its own note", () => {
    for (const id of [waitId("round"), waitId("day"), waitId("need", "k1"), waitId("hand", "u:2~x")]) { const a = waitAsked({ waits: id }); expect(a && waitId(a.kind, a.of)).toBe(id); }
    for (const p of [null, {}, { waits: 3 }, { waits: "need:" }, { waits: "round:x" }, { waits: "other:k" }, { waits: `need:${"k".repeat(300)}` }]) expect(waitAsked(p)).toBeNull();
    expect(readLooked({ ...looked, zone: "Asia/Kolkata", extra: 1 }, "me1")).toEqual({ ...looked, zone: "Asia/Kolkata" });
    for (const v of [null, "x", { ...looked, at: "now" }, { ...looked, who: "u2" }, { ...looked, canWrite: 1 }]) expect(readLooked(v, "me1")).toBeNull();
  });
});
