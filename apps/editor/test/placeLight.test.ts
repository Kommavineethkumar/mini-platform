// @vitest-environment happy-dom
// Pins as places in the Editor, the light (placeLight.ts, placeLitField.ts): with Gravity on, going back to a place found by
// its own words lights its line for 2.4 s, then fades; never a moved spot or one that was only the top of the view; gone at
// once under reduced motion or when Gravity goes off. The field only draws, and any edit ends it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { resolveSpot, spotAt } from "../src/place";
import { PLACE_LIT_FADE_MS, PLACE_LIT_MS, endPlaceLight, gravityLab, lightPlace, placeLights, watchGravity } from "../src/placeLight";
import { placeLitEffect, placeLitField } from "../src/placeLitField";

const CODE = "// util\nexport function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";

describe("which places light", () => {
  it("a caret or selection found by its words, after edits above it", () => {
    const pos = CODE.indexOf("sum += n");
    const spot = spotAt(CODE, pos, pos + 8);
    const moved = `// header\n${CODE}`;
    const r = resolveSpot(moved, spot);
    expect(r.found).toBe("exact");
    expect(placeLights(moved, r, spot)).toBe(true);
  });

  it("never a spot that moved, one found only by the words before it, or one that was the top of the view", () => {
    const pos = CODE.indexOf("sum += n");
    const spot = spotAt(CODE, pos);
    const gone = "all new text\n";
    expect(placeLights(gone, resolveSpot(gone, spot), spot)).toBe(false);
    const after = CODE.replace("sum += n;\n  return sum;\n}\n", "x");
    const near = resolveSpot(after, spot);
    expect(near.found).toBe("near");
    expect(placeLights(after, near, spot)).toBe(false);
    const top = { ...spotAt(CODE, CODE.indexOf("  let")), view: true as const };
    expect(placeLights(CODE, resolveSpot(CODE, top), top)).toBe(false);
  });

  it("the very top only while its words still start the file", () => {
    const spot = spotAt(CODE, 0);
    expect(placeLights(CODE, resolveSpot(CODE, spot), spot)).toBe(true);
    const changed = `#!/usr/bin/env node\n${CODE.slice(9)}`;
    expect(placeLights(changed, resolveSpot(changed, spot), spot)).toBe(false);
  });
});

describe("the light's timing", () => {
  let draws: ({ from: number; to: number; out?: boolean } | null)[];
  const draw = (l: { from: number; to: number; out?: boolean } | null) => { draws.push(l); };
  beforeEach(() => { vi.useFakeTimers(); draws = []; gravityLab.set(true); delete document.documentElement.dataset.motion; });
  afterEach(() => { endPlaceLight(true); vi.useRealTimers(); gravityLab.set(false); delete document.documentElement.dataset.motion; });

  it("lights, fades after 2.4 s and clears after the fade", () => {
    lightPlace(10, 18, draw);
    expect(draws).toEqual([{ from: 10, to: 18 }]);
    vi.advanceTimersByTime(PLACE_LIT_MS - 1);
    expect(draws).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(draws.at(-1)).toEqual({ from: 10, to: 18, out: true });
    vi.advanceTimersByTime(PLACE_LIT_FADE_MS);
    expect(draws.at(-1)).toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(draws).toHaveLength(3);
  });

  it("just goes under reduced motion", () => {
    document.documentElement.dataset.motion = "reduced";
    lightPlace(0, 0, draw);
    vi.advanceTimersByTime(PLACE_LIT_MS);
    expect(draws).toEqual([{ from: 0, to: 0 }, null]);
  });

  it("ends at once when Gravity goes off, and a new light replaces the one before", () => {
    lightPlace(0, 4, draw);
    lightPlace(5, 9, draw);
    expect(draws).toEqual([{ from: 0, to: 4 }, null, { from: 5, to: 9 }]);
    gravityLab.set(false);
    expect(draws.at(-1)).toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(draws).toHaveLength(4);
  });

  it("draws nothing more once the view no longer shows the file", () => {
    let there = true;
    lightPlace(0, 4, draw, () => there);
    there = false;
    vi.advanceTimersByTime(PLACE_LIT_MS + PLACE_LIT_FADE_MS);
    expect(draws).toEqual([{ from: 0, to: 4 }]);
  });
});

describe("the shell's word", () => {
  afterEach(() => { gravityLab.set(false); });
  it("follows labs.gravity {on} and nothing else", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = watchGravity({ on: (_ev, f) => { fn = f; return () => { fn = undefined; }; } });
    fn?.({ name: "labs.premended", args: { on: true } });
    expect(gravityLab.on).toBe(false);
    fn?.({ name: "labs.gravity", args: { on: true } });
    expect(gravityLab.on).toBe(true);
    fn?.({ name: "labs.gravity", args: { on: "yes" } });
    expect(gravityLab.on).toBe(false);
    off();
    expect(fn).toBeUndefined();
  });
});

describe("the field", () => {
  const lit = (st: EditorState) => {
    const lines: { n: number; cls: string }[] = [];
    st.field(placeLitField).between(0, st.doc.length, (from, _to, d) => { lines.push({ n: st.doc.lineAt(from).number, cls: String(d.spec.class) }); });
    return lines;
  };
  const start = () => EditorState.create({ doc: CODE, extensions: [placeLitField] });

  it("lights the line of a caret, every line of a selection, and fades on its word", () => {
    let st = start();
    const pos = CODE.indexOf("sum += n");
    st = st.update({ effects: placeLitEffect.of({ from: pos, to: pos }) }).state;
    expect(lit(st)).toEqual([{ n: 4, cls: "cm-place-lit" }]);
    const ret = CODE.indexOf("return");
    st = st.update({ effects: placeLitEffect.of({ from: pos, to: ret + 3 }) }).state;
    expect(lit(st).map((l) => l.n)).toEqual([4, 5]);
    st = st.update({ effects: placeLitEffect.of({ from: pos, to: ret + 3, out: true }) }).state;
    expect(lit(st).map((l) => l.cls)).toEqual(["cm-place-lit cm-place-lit-out", "cm-place-lit cm-place-lit-out"]);
    st = st.update({ effects: placeLitEffect.of(null) }).state;
    expect(lit(st)).toEqual([]);
  });

  it("a selection ending at a line's start does not light that line", () => {
    const a = CODE.indexOf("  let"), b = CODE.indexOf("  for");
    const st = start().update({ effects: placeLitEffect.of({ from: a, to: b }) }).state;
    expect(lit(st).map((l) => l.n)).toEqual([3]);
  });

  it("any edit ends it, and a fade never lights again what was ended", () => {
    let st = start().update({ effects: placeLitEffect.of({ from: 0, to: 0 }) }).state;
    st = st.update({ changes: { from: 0, insert: "x" } }).state;
    expect(lit(st)).toEqual([]);
    st = st.update({ effects: placeLitEffect.of({ from: 0, to: 0, out: true }) }).state;
    expect(lit(st)).toEqual([]);
    expect(st.doc.toString()).toBe(`x${CODE}`);
  });
});
