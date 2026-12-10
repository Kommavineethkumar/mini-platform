// @vitest-environment happy-dom
// Desk Tape's record (state/deskTape.ts): what a moment keeps and never keeps, the blank for private panes and while locked
// or Presenting, addresses cut to scheme, host and path, the 30 days and the cap, forgetting an hour or a day, restoring
// without anything private, the Rewind the desk steps and the time ribbon.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import {
  NOW_STEP, TAPE_DAYS, TAPE_MAX, TAPE_MERGE_GAP_MS, addressLabel, captureMoment, emptyTape, forgetBetween, forgetSpan, momentApps, momentToSaved, momentWords, noteMoment,
  parseTape, pruneTape, restorable, rewindStart, rewindSteps, ribbonToday, tapeAddress, touchMoment, type PaneFacts, type TapeMoment, type TapeRecord,
} from "./deskTape";

const NAMES: Record<string, string> = { browser: "Browser", notes: "Notes", term: "Terminal" };
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const name = (i: ViewItem) => NAMES[i.appId] ?? i.appId;
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
let n = 0;
const cap = (l: ShellLayout, now: number, facts: Record<string, PaneFacts> = {}, o: { blankAll?: boolean; room?: string } = {}) =>
  captureMoment(l, { maxCols: 3, now, where: { workspace: "ws", workspaceName: "Atlas", ...(o.room ? { room: o.room } : {}) }, name, id: `m${++n}`, facts: (i) => facts[i.id] ?? {}, blankAll: o.blankAll })!;
const split = (a: string, b: string): ShellLayout => ({ mode: 2, items: [v("p1", a), v("p2", b)] });

describe("addresses", () => {
  it("keeps the scheme, host and path of a web page and nothing else", () => {
    expect(tapeAddress("https://user:pw@github.com/mini/pull/12?token=abc#L40")).toBe("https://github.com/mini/pull/12");
    expect(tapeAddress("http://example.test/")).toBe("http://example.test");
    expect(tapeAddress("file:///Users/me/secret.txt")).toBeUndefined();
    expect(tapeAddress("javascript:alert(1)")).toBeUndefined();
    expect(tapeAddress("not a url")).toBeUndefined();
    expect(tapeAddress(42)).toBeUndefined();
    expect(tapeAddress(`https://x.test/${"a".repeat(600)}`)!.length).toBe(300);
    expect(addressLabel("https://www.github.com/mini")).toBe("github.com/mini");
  });
});

describe("capturing a moment", () => {
  it("keeps the layout, each pane's address, the workspace and room, and the time", () => {
    const l: ShellLayout = { mode: 2, items: [v("p1", "browser", "pane", { size: 2 }), v("p2", "notes", "pane", { size: 1 }), v("d", "term", "dock", { size: 300 })] };
    const m = cap(l, at(9, 9), { p1: { address: "https://github.com/mini/pull/12?x=1" } }, { room: "Review" });
    expect(m.panes.map((p) => [p.col, p.appId, p.app, p.address])).toEqual([[0, "browser", "Browser", "https://github.com/mini/pull/12"], [1, "notes", "Notes", undefined]]);
    expect(m.dock).toMatchObject({ appId: "term", size: 300 });
    expect(m).toMatchObject({ at: at(9, 9), workspace: "ws", workspaceName: "Atlas", room: "Review", mode: 2 });
    expect(m.weights[0]).toBeGreaterThan(m.weights[1]!);
  });

  it("keeps no page text, titles, queries in params, and cuts addresses in params too", () => {
    const l: ShellLayout = { mode: 1, items: [v("p1", "browser", "pane", { params: { url: "https://bank.test/statements?acct=123", title: "Statement", text: "secret", tabId: 7 } })] };
    const m = cap(l, NOW);
    expect(m.panes[0]!.params).toEqual({ url: "https://bank.test/statements", tabId: 7 });
    expect(JSON.stringify(m)).not.toMatch(/Statement|secret|acct=123/);
  });

  it("cuts every string param like an address, with or without a scheme, on capture and on load", () => {
    const params = { url: "www.x.com/a?token=abc#frag", path: "/p?x=1", to: "mailto:a@b.test?subject=hi", next: "https://u:pw@ok.test/a/b?s=1#z", noteId: "n1", tabId: 7 };
    const l: ShellLayout = { mode: 1, items: [v("p1", "browser", "pane", { params })] };
    const m = cap(l, NOW);
    expect(m.panes[0]?.params).toEqual({ url: "www.x.com/a", path: "/p", next: "https://ok.test/a/b", noteId: "n1", tabId: 7 });
    expect(JSON.stringify(m)).not.toMatch(/token|x=1|subject|pw|frag|s=1/);
    const tampered = parseTape({ moments: [{ ...m, panes: [{ ...m.panes[0], params }] }] });
    expect(tampered.moments[0]?.panes[0]?.params).toEqual(m.panes[0]?.params);
    expect(JSON.stringify(tampered)).not.toMatch(/token|x=1|subject|pw|frag|s=1/);
  });

  it("records a private pane as a blank: its column and nothing else", () => {
    const l: ShellLayout = { mode: 3, items: [v("p1", "browser", "pane", { params: { url: "https://a.test", private: true } }), v("p2", "notes"), v("p3", "browser", "pane")] };
    const m = cap(l, NOW, { p2: { address: "https://notes.test/x" }, p3: { address: "https://bank.test/x", private: true } });
    expect(m.panes[0]).toEqual({ col: 0, appId: "", viewId: "", app: "", blank: true });
    expect(m.panes[2]).toEqual({ col: 2, appId: "", viewId: "", app: "", blank: true });
    expect(m.panes[1]!.address).toBe("https://notes.test/x");
    expect(JSON.stringify(m)).not.toMatch(/a\.test|bank\.test/);
  });

  it("records every pane as a blank while locked or Presenting, without the room or workspace name", () => {
    const l: ShellLayout = { mode: 2, items: [v("p1", "browser"), v("p2", "notes"), v("d", "term", "dock")] };
    const m = cap(l, NOW, { p1: { address: "https://a.test/x" } }, { blankAll: true, room: "Secret room" });
    expect(m.panes.every((p) => p.blank && !p.appId)).toBe(true);
    expect(m.dock).toMatchObject({ blank: true, appId: "" });
    expect(m.room).toBeUndefined();
    expect(m.workspaceName).toBeUndefined();
    expect(JSON.stringify(m)).not.toMatch(/Browser|Notes|a\.test|Secret/);
    expect(restorable(m)).toBe(false);
  });

  it("records nothing for an empty desk", () => {
    expect(captureMoment({ mode: 1, items: [] }, { maxCols: 3, now: NOW, where: { workspace: "" }, name, id: "x", facts: () => ({}) })).toBeNull();
  });

  it("tells moments apart by address as well as by layout", () => {
    const a = cap(split("browser", "notes"), NOW, { p1: { address: "https://a.test/1" } });
    const b = cap(split("browser", "notes"), NOW, { p1: { address: "https://a.test/2" } });
    const c = cap(split("browser", "notes"), NOW, { p1: { address: "https://a.test/1?q=other" } });
    expect(a.sig).not.toBe(b.sig);
    expect(a.sig).toBe(c.sig);
  });
});

describe("keeping the tape", () => {
  it("merges the same moment seen again soon and adds a different one", () => {
    let t: TapeRecord = emptyTape;
    t = noteMoment(t, cap(split("browser", "notes"), at(9, 9)), at(9, 9));
    t = noteMoment(t, cap(split("browser", "notes"), at(9, 9, 10)), at(9, 9, 10));
    expect(t.moments).toHaveLength(1);
    expect(t.moments[0]).toMatchObject({ at: at(9, 9), until: at(9, 9, 10) });
    t = noteMoment(t, cap(split("browser", "notes"), at(9, 9, 10), { p1: { address: "https://b.test" } }), at(9, 9, 10));
    expect(t.moments).toHaveLength(2);
    const later = at(9, 9, 10) + TAPE_MERGE_GAP_MS + 60_000;
    t = noteMoment(t, cap(split("browser", "notes"), later, { p1: { address: "https://b.test" } }), later);
    expect(t.moments).toHaveLength(3);
  });

  it("extends the newest moment when it leaves the screen", () => {
    const m = cap(split("browser", "notes"), at(9, 9));
    let t = noteMoment(emptyTape, m, at(9, 9));
    t = touchMoment(t, m.sig, at(9, 10));
    expect(t.moments[0]!.until).toBe(at(9, 10));
    expect(touchMoment(t, "other", at(9, 11))).toBe(t);
  });

  it("drops moments past 30 days and keeps at most the cap", () => {
    const old = { ...cap(split("browser", "notes"), NOW - (TAPE_DAYS + 1) * 86_400_000) };
    const fresh = cap(split("notes", "browser"), NOW - 86_400_000);
    expect(pruneTape({ moments: [old, fresh] }, NOW).moments.map((m) => m.id)).toEqual([fresh.id]);
    const many: TapeMoment[] = Array.from({ length: TAPE_MAX + 5 }, (_, k) => ({ ...fresh, id: `k${k}`, at: NOW - 1000 + k, until: NOW - 1000 + k }));
    const p = pruneTape({ moments: many }, NOW);
    expect(p.moments).toHaveLength(TAPE_MAX);
    expect(p.moments[0]!.id).toBe("k5");
  });

  it("forgets every moment that stood in the last hour, or today", () => {
    const a = { ...cap(split("browser", "notes"), at(8, 20)), until: at(8, 21) };
    const b = { ...cap(split("notes", "browser"), at(9, 10)), until: at(9, 14, 30) }; // still on screen within the hour
    const c = { ...cap(split("notes", "term"), at(9, 14, 50)), until: at(9, 14, 55) };
    const t: TapeRecord = { moments: [a, b, c] };
    const [h0, h1] = forgetSpan("hour", NOW);
    expect(forgetBetween(t, h0, h1).moments.map((m) => m.id)).toEqual([a.id]);
    const [d0, d1] = forgetSpan("today", NOW);
    expect(forgetBetween(t, d0, d1).moments.map((m) => m.id)).toEqual([a.id]);
    expect(forgetBetween({ moments: [a] }, h0, h1).moments).toHaveLength(1);
  });

  it("reads a stored tape defensively and re-applies the privacy rules", () => {
    const good = cap(split("browser", "notes"), NOW, { p1: { address: "https://a.test/x" } });
    const raw = JSON.parse(JSON.stringify({ moments: [
      good,
      { ...good, id: "tampered", panes: [{ col: 0, appId: "browser", viewId: "main", app: "Browser", address: "https://a.test/x?secret=1#y", params: { text: "hello", url: "https://a.test/?q=1" } }] },
      { ...good, id: "bad-col", panes: [{ col: 9, appId: "browser", viewId: "main", app: "Browser" }] },
      { ...good, id: "blank", panes: [{ col: 0, blank: true, appId: "browser", app: "Browser" }] },
      { id: "nope" }, 7, null,
    ] }));
    const t = parseTape(raw);
    expect(t.moments.map((m) => m.id).sort()).toEqual([good.id, "blank", "tampered"].sort());
    const tampered = t.moments.find((m) => m.id === "tampered")!;
    expect(tampered.panes[0]).toMatchObject({ address: "https://a.test/x", params: { url: "https://a.test" } });
    expect(JSON.stringify(tampered)).not.toMatch(/secret|hello|q=1/);
    expect(t.moments.find((m) => m.id === "blank")!.panes[0]).toEqual({ col: 0, appId: "", viewId: "", app: "", blank: true });
    expect(parseTape(null).moments).toEqual([]);
  });
});

describe("restoring and describing", () => {
  it("puts back the views and the split, and leaves blanks empty", () => {
    const l: ShellLayout = { mode: 3, items: [v("p1", "browser", "pane", { params: { private: true } }), v("p2", "notes", "pane", { params: { noteId: "n1" } }), v("p3", "term")] };
    const s = momentToSaved(cap(l, NOW));
    expect(s.kind).toBe("bundle");
    expect(s.mode).toBe(3);
    expect(s.panes!.map((p) => [p.col, p.appId, p.params])).toEqual([[1, "notes", { noteId: "n1" }], [2, "term", undefined]]);
  });

  it("says a moment in words, with its addresses, for frames and screen readers", () => {
    const l: ShellLayout = { mode: 2, items: [v("p1", "browser"), v("p2", "notes", "pane", { params: { private: true } }), v("d", "term", "dock")] };
    const m = cap(l, NOW, { p1: { address: "https://github.com/mini" } });
    expect(momentWords(m)).toBe("Browser at github.com/mini, a private pane, Terminal in the dock");
    expect(momentApps(m, (id, r) => (id === "browser" ? "Web" : r))).toBe("Web, A private pane, Terminal");
  });
});

describe("Rewind the desk steps", () => {
  it("lists the last day's moments and the desk now, without listing the desk now twice, and opens one step back", () => {
    const old = { ...cap(split("browser", "term"), NOW - 30 * 3_600_000) };
    const a = cap(split("browser", "notes"), at(9, 13));
    const b = cap(split("notes", "browser"), at(9, 14));
    const t: TapeRecord = { moments: [old, a, b] };
    const steps = rewindSteps(t, NOW, { currentSig: b.sig });
    expect(steps.map((s) => s.id)).toEqual([a.id, NOW_STEP]);
    expect(rewindStart(steps)).toBe(a.id);
    expect(rewindSteps(t, NOW, { currentSig: "other" }).map((s) => s.id)).toEqual([a.id, b.id, NOW_STEP]);
    expect(rewindStart(rewindSteps(emptyTape, NOW))).toBe(NOW_STEP);
  });
});

describe("the time ribbon", () => {
  it("spans today's moments to the end of this hour, with a mark where each starts", () => {
    const a = cap(split("browser", "notes"), at(9, 9, 30));
    const b = cap(split("notes", "browser"), at(9, 14, 0));
    const r = ribbonToday({ moments: [{ ...cap(split("a", "b"), at(8, 9)), until: at(8, 10) }, a, b] }, NOW + 20 * 60_000);
    expect(r.from).toBe(at(9, 9));
    expect(r.to).toBe(at(9, 16));
    expect(r.hours).toHaveLength(8);
    expect(r.marks.map((m) => m.id)).toEqual([a.id, b.id]);
    expect(r.marks[0]!.pos).toBeCloseTo(0.5 / 7);
    expect(r.marks[1]!.pos).toBeCloseTo(5 / 7);
    const empty = ribbonToday(emptyTape, NOW + 20 * 60_000);
    expect(empty.marks).toEqual([]);
    expect(empty.to - empty.from).toBe(2 * 3_600_000);
  });
});
