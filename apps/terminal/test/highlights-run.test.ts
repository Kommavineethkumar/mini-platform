// @vitest-environment happy-dom
// Highlights on a real xterm: which places are coloured, what counts as new, and how often a person is told.
import { Terminal } from "@xterm/xterm";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { afterEach, describe, expect, it, vi } from "vitest";
import { topbarActivities as ta } from "@mini/types";
import manifest from "../manifest.json";
import { GAP_MS, Gate, LEFT_OUT, MOST, MOST_IN_MS, NewLines, alertOf, shownLine } from "../src/highlights/alerts";
import { Engine, SLOW_LINE_MS } from "../src/highlights/engine";
import { HIGHLIGHTS_KEY, changeKept, readKept, readStarted, withStarted } from "../src/highlights/keep";
import { HighlightLayer } from "../src/highlights/layer";
import { COLORS, LOOKS, blank, type Rule } from "../src/highlights/model";
import { Runtime } from "../src/highlights/runtime";
import type { LiveSession } from "../src/live";
import { Painter } from "../src/highlights/paint";
import { contrast, findColors } from "../src/theme";
import { BUILT_IN_IDS } from "../src/themes/builtin";
import { xtermTheme } from "../src/themes/registry";

const rule = (id: string, p: Partial<Rule>): Rule => ({ ...blank(), id, name: id, look: "text", ...p });
const theme = xtermTheme("midnight", true);
const open: { dispose(): void }[] = [];
afterEach(() => { for (const o of open.splice(0)) o.dispose(); });

function pane(rules: Rule[], o: { cols?: number; rows?: number; scrollback?: number } = {}) {
  const term = new Terminal({ cols: o.cols ?? 40, rows: o.rows ?? 6, scrollback: o.scrollback ?? 100, allowProposedApi: true });
  term.loadAddon(new Unicode11Addon()); term.unicode.activeVersion = "11";
  const slow = vi.fn(), engine = new Engine(slow), now = { looking: true, shown: true, profile: "default" }, told: string[] = [], done = new Set<string>();
  engine.set(rules);
  const layer = new HighlightLayer(term, { engine, profile: () => now.profile, theme: () => theme, shown: () => now.shown, looking: () => now.looking, isTold: (r) => done.has(r.id), tell: (r, line) => { done.add(r.id); told.push(`${r.id}: ${line}`); } });
  open.push(layer, term);
  const write = async (text: string, late = false) => { layer.chunk(late); await new Promise<void>((ok) => term.write(text, () => { layer.parsed(late); ok(); })); };
  /** What is coloured: row, first place, places, and the colours. */
  const drawn = async () => {
    await new Promise((r) => setTimeout(r, 90));
    const all = [...(term as unknown as { _core: { _decorationService: { decorations: Iterable<{ marker: { line: number }; options: { x: number; width: number; foregroundColor?: string; backgroundColor?: string } }> } } })._core._decorationService.decorations];
    return all.map((d) => `${d.marker.line}:${d.options.x}+${d.options.width}${d.options.backgroundColor ? " bg" : ""}`).sort();
  };
  return { term, layer, engine, now, told, done, write, drawn, slow, read: () => new Promise((r) => setTimeout(r, 330)) };
}

describe("on the screen", () => {
  it("colours the places a match fills, wide and joined letters and wrapped lines too", async () => {
    const p = pane([rule("e", { find: "error" }), rule("k", { find: "漢字", look: "background" })], { cols: 20 });
    await p.write("an error\r\n漢error 漢字\r\n漢 e\u0301 error\r\n1234567890123456 error\r\n123456789012345678!漢字");
    // The last wide letter does not fit on its row: the match goes on below, and no place is coloured that has no letter.
    expect(await p.drawn()).toEqual(["0:3+5", "1:8+4 bg", "2:5+5", "3:17+3", "4:0+2", "6:0+4 bg"]);
  });
  it("follows output, and only the rows about the screen have any", async () => {
    const p = pane([rule("e", { find: "error" })], { rows: 5 });
    await p.write(Array.from({ length: 60 }, (_, i) => `error ${i}`).join("\r\n"));
    const d = await p.drawn();
    expect(d.length).toBeLessThanOrEqual(5 + 12);
    expect(d).toContain("59:0+5");
    await p.write("\r\x1b[2Kfine");
    expect(await p.drawn()).not.toContain("59:0+5");
  });
  it("keeps up when the oldest rows go", async () => {
    const p = pane([rule("e", { find: "error" })], { rows: 4, scrollback: 10 });
    await p.write("error\r\n"); await p.write("x\r\n".repeat(30)); await p.write("y error");
    expect(await p.drawn()).toEqual(["13:2+5"]);
  });
  it("in a full-screen program, and what was before it when that ends", async () => {
    const p = pane([rule("e", { find: "error" })]);
    await p.write("error"); expect(await p.drawn()).toEqual(["0:0+5"]);
    await p.write("\x1b[?1049h\x1b[2;4Herror"); expect(await p.drawn()).toEqual(["1:3+5"]);
    await p.write("\x1b[?1049l"); expect(await p.drawn()).toEqual(["0:0+5"]);
  });
  it("after a resize, a clear and other rules", async () => {
    const p = pane([rule("e", { find: "error" })], { cols: 20 });
    await p.write("0123456789 error\r\n$ error"); expect(await p.drawn()).toEqual(["0:11+5", "1:2+5"]);
    p.term.resize(13, 6); expect(await p.drawn()).toContain("1:0+3");
    p.term.clear(); await p.write(""); expect(await p.drawn()).toEqual(["0:2+5"]);
    p.engine.set([]); p.layer.refresh(); expect(await p.drawn()).toEqual([]);
  });
  it("only in terminals of the profiles it is for", async () => {
    const p = pane([rule("e", { find: "error", profiles: ["work"] })]);
    await p.write("error"); expect(await p.drawn()).toEqual([]);
    p.now.profile = "work"; p.layer.refresh(); expect(await p.drawn()).toEqual(["0:0+5"]);
  });
  it("gives way to the grounds of the find bar", async () => {
    const p = pane([rule("e", { find: "error", look: "background" })]);
    await p.write("error"); expect(await p.drawn()).toEqual(["0:0+5 bg"]);
    p.layer.finding(true); expect(await p.drawn()).toEqual(["0:0+5"]);
    p.layer.finding(false); expect(await p.drawn()).toEqual(["0:0+5 bg"]);
  });
  it("draws nothing while the pane is hidden", async () => { const p = pane([rule("e", { find: "error" })]); p.now.shown = false; await p.write("error"); expect(await p.drawn()).toEqual([]); });
});

describe("telling", () => {
  const e = rule("e", { find: "error", tell: true }), d = rule("d", { find: "done", tell: true });
  it("tells of new output while nobody looks, once, and not of what was there", async () => {
    const p = pane([e, d]);
    await p.write("error seen\r\n"); await p.read();
    p.now.looking = false; p.layer.looked();
    await p.write("error seen again\r\nerror more\r\n"); await p.read();
    expect(p.told).toEqual(["e: error seen again"]);
    await p.write("done error\r\n"); await p.read();
    expect(p.told).toEqual(["e: error seen again", "d: done error"]);
  });
  it("tells of a line that reads the same as one that was seen", async () => {
    const p = pane([e]); await p.write("error\r\n"); p.now.looking = false; p.layer.looked();
    await p.write("fine\r\n"); await p.read(); expect(p.told).toEqual([]);
    await p.write("error\r\n"); await p.read(); expect(p.told).toEqual(["e: error"]);
  });
  it("never tells of what is replayed, or of a full-screen program", async () => {
    const p = pane([e]); p.now.looking = false;
    await p.write("error from before\r\n", true); await p.read();
    await p.write("\x1b[?1049herror\x1b[?1049l"); await p.read();
    expect(p.told).toEqual([]);
  });
  it("does not tell again of a line that only goes on", async () => {
    const p = pane([e]); await p.write("copying error-log 10%"); p.now.looking = false; p.layer.looked();
    await p.write("\rcopying error-log 20%"); await p.read(); expect(p.told).toEqual([]);
    await p.write("\r\nerror\r\n"); await p.read(); expect(p.told).toEqual(["e: error"]);
  });
  it("finds a new line among rows that a program draws over", async () => {
    const p = pane([e]); await p.write("one\r\ntwo\r\n[bar]"); p.now.looking = false; p.layer.looked();
    await p.write("\x1b[2A\rone\r\nerror: two\r\ntwo\r\n[bar]"); await p.read(); expect(p.told).toEqual(["e: error: two"]);
  });
  it("misses nothing of a flood that is still there", async () => {
    const p = pane([d], { scrollback: 3000 }); p.now.looking = false; p.layer.looked();
    await p.write(`x\r\ndone early\r\n${"noise\r\n".repeat(2500)}`); await p.read(); expect(p.told).toEqual(["d: done early"]);
  });
});

describe("the gate", () => {
  const a = (rule: string, session = "s") => ({ rule, name: rule, session, line: "l" });
  it("lets one through for a rule and terminal until it was looked at", () => {
    const g = new Gate(); g.add(a("e"), 0);
    expect(g.next(0).send?.rule).toBe("e"); g.add(a("e"), 1); expect(g.next(GAP_MS + 1).send).toBeNull();
    g.looked("s"); g.add(a("e"), 2); expect(g.next(GAP_MS + 2).send?.rule).toBe("e");
  });
  it("keeps them apart, and has a limit", () => {
    const g = new Gate(); let sent = 0, now = 0;
    g.add(a("a"), 0); g.add(a("b"), 0);
    expect(g.next(0)).toMatchObject({ send: { rule: "a" }, wait: GAP_MS });
    expect(g.next(5)).toEqual({ send: null, wait: GAP_MS - 5 });
    for (; now < MOST_IN_MS; now += 1000) { g.add(a(`r${now}`), now); if (g.next(now).send) sent++; }
    expect(sent).toBeLessThanOrEqual(MOST);
  });
  it("drops one that waits once the person has looked", () => { const g = new Gate(); g.add(a("a", "1"), 0); g.next(0); g.add(a("b", "2"), 0); g.looked("2"); expect(g.next(GAP_MS)).toEqual({ send: null, wait: null }); });
});
describe("the line in an alert", () => {
  it("covers a secret, whole, and leaves out a line that is one", () => {
    expect(shownLine("  error:  password=hunter2secret  x")).toBe("error: password=█████████████ x");
    expect(shownLine(`error ${"y".repeat(140)} password=hunter2secret`)).not.toContain("hunter");
    expect(shownLine("MIIEpAIBAAKCAQEA7bq3Zk1xW9vYt0c8Jp2LrQm5sT4uN6hG3fD1aS8eR7yXkP0z")).toBe(LEFT_OUT);
    expect(shownLine("FAILED")).toBe("FAILED");
    expect(shownLine("bc ".repeat(200)).length).toBeLessThanOrEqual(160);
  });
  it("reaches the host as an activity of its own that leads back to the terminal", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    const al = alertOf({ rule: "e", name: "Errors", session: "p1", line: "error: x" }, "zsh · work"), ev = { source: "app" as const, name: al.name, data: al.data };
    const acts = ta.activitiesOf(manifest).filter((x) => x.triggers.some((t) => ta.matches(t, ev)));
    expect(acts.map((x) => x.id)).toEqual(["highlight-matched"]);
    const card = ta.render(acts[0]!, acts[0]!.triggers[0]!, al.data, 10_000, "normal");
    expect(card).toMatchObject({ title: "Errors", subtitle: "Matched in zsh · work", actions: [{ action: "terminal.show.v1", input: { sessionId: "p1" } }] });
    expect(JSON.stringify(card)).toContain("error: x");
  });
});

describe("a slow rule", () => {
  it("is switched off at its second slow line, once, until it is changed", () => {
    let t = 0;
    const off = vi.fn(), e = new Engine(off, () => (t += SLOW_LINE_MS + 1)), r = rule("e", { find: "x" });
    e.set([r]);
    e.spans(e.for("default").all, "x"); expect(off).not.toHaveBeenCalled();
    e.spans(e.for("default").all, "x"); expect(off).toHaveBeenCalledTimes(1); expect(e.isSlow("e")).toBe(true); expect(e.for("default").all).toEqual([]);
    e.set([{ ...r, color: "red" }]); expect(e.for("default").all).toEqual([]);
    e.set([{ ...r, find: "y" }]); expect(e.for("default").all).toHaveLength(1);
  });
  it("is out of the way in the middle of a drawing, and the terminal goes on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const term = new Terminal({ cols: 20, rows: 5, allowProposedApi: true }), slow = vi.fn(), s = { term, highlights: null, colours: theme, shown: true } as unknown as LiveSession;
      const run = new Runtime({ live: () => new Map([["one", s]]), looking: () => true, titleOf: () => "", profileOf: () => "default", slow });
      open.push(term, { dispose: () => run.stop() });
      (run.engine as unknown as { clock: () => number }).clock = (() => { let t = 0; return () => (t += SLOW_LINE_MS + 1); })();
      run.set([rule("a", { find: "x" }), rule("b", { find: "y" })]);
      const done = new Promise<void>((ok) => term.write("x y\r\nx y 2\r\nx y 3", ok));
      await vi.advanceTimersByTimeAsync(200); await done; await vi.advanceTimersByTimeAsync(200);
      expect(slow.mock.calls.map(([r]) => (r as Rule).id)).toEqual(["a", "b"]);
    } finally { vi.useRealTimers(); }
  });
  it("that is unsafe is never run", () => { const e = new Engine(() => {}); e.set([rule("e", { kind: "pattern", find: "(a+)+$" })]); expect(e.for("default").all).toEqual([]); });
});

describe("colours", () => {
  it.each(["mini", "midnight", "paper", "contrast", ...BUILT_IN_IDS])("read in %s, whatever the colour and the look", (id) => {
    for (const dark of [true, false]) {
      const t = xtermTheme(id, dark), base = t.background!;
      for (const color of COLORS) for (const { value: look } of LOOKS) {
        const r = rule("r", { color, look }), p = new Painter(t).of({ rule: r });
        if (p.fg) expect(contrast(p.fg, p.bg ?? base)).toBeGreaterThanOrEqual(4.45);
        if (p.under) expect(contrast(p.under, base)).toBeGreaterThanOrEqual(4.45);
        const g = new Painter(t).of({ rule: rule("t", { color, look: "text" }), ground: rule("l", { color: "red", look: "line" }) });
        expect(contrast(g.fg!, g.bg!)).toBeGreaterThanOrEqual(4.45);
        const f = new Painter(t, true).of({ rule: r });
        expect(f.bg).toBeUndefined();
        if (f.fg) expect(contrast(f.fg, base)).toBeGreaterThanOrEqual(4.45);
      }
    }
    expect(findColors(true)).toBeTruthy();
  });
});

describe("what is stored", () => {
  const store = (v?: unknown) => { const m = new Map<string, unknown>(v === undefined ? [] : [[HIGHLIGHTS_KEY, v]]); return { m, get: async (k: string) => m.get(k), set: async (k: string, x: unknown) => { m.set(k, x); } }; };
  it("is changed as it is now, and a row from a newer Terminal stays", async () => {
    const s = store({ v: 1, rules: [rule("a", { find: "x" }), { id: "new", kind: "sound" }] });
    expect((await changeKept(s, (l) => [...l, rule("b", { find: "y" })])).map((r) => r.id)).toEqual(["a", "b"]);
    expect((s.m.get(HIGHLIGHTS_KEY) as { rules: { id: string }[] }).rules.map((r) => r.id)).toEqual(["a", "b", "new"]);
  });
  it("is never written over when it cannot be read", async () => {
    const s = store("broken"); await expect(changeKept(s, () => [])).rejects.toThrow(/could not be read/); expect(s.m.get(HIGHLIGHTS_KEY)).toBe("broken");
    expect(readKept(undefined)).toEqual([]);
  });
  it("which profile a terminal is of is bounded", () => { let s = {}; for (let i = 0; i < 150; i++) s = withStarted(s, `p${i}`, "work"); expect(Object.keys(s)).toHaveLength(100); expect(readStarted([1])).toEqual({}); expect(readStarted({ a: 1, b: "w" })).toEqual({ b: "w" }); });
});
it("a first look says nothing", () => { const n = new NewLines(() => null); expect(n.take({ type: "normal", baseY: 0, cursorY: 0, length: 1, getLine: () => ({ isWrapped: false, translateToString: () => "error" }) })).toEqual([]); });
