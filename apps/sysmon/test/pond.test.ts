import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pointOf, type Point } from "../src/core/model";
import { BUSY_CPU, POND_MAX, USUAL_MEMORY, pondLab, pondOf } from "../src/core/pond";
import type { MetricsGroup, MetricsSnapshot } from "../src/core/types";
import { snapshot } from "./fixtures";

const MB = 1024 * 1024;
const GB = 1024 * MB;
const withGroup = (s: MetricsSnapshot, id: string, over: Partial<MetricsGroup>): MetricsSnapshot =>
  ({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, ...over } : g)) });
/** n readings two seconds apart, each made by `at(i)`. */
/** The one creature that matches, or the test fails here. */
function pick<T>(xs: readonly T[], f: (x: T) => boolean): T {
  const x = xs.find(f);
  if (x === undefined) throw new Error("no such creature");
  return x;
}
const history = (n: number, at: (i: number) => MetricsSnapshot): Point[] => Array.from({ length: n }, (_, i) => pointOf({ ...at(i), t: 1000 + i * 2000 }));

describe("the pond's switch", () => {
  it("is System Monitor's own labsPond setting, on only when it is true", () => {
    expect(pondLab({ labsPond: true })).toBe(true);
    for (const v of [{ labsPond: false }, { labsPond: "true" }, {}, null, undefined, 1]) expect(pondLab(v)).toBe(false);
  });
});

describe("a calm pond", () => {
  const s = snapshot();
  const p = pondOf(s, [pointOf(s)]);

  it("has one creature for every part of Mini and nothing heavy", () => {
    expect(p.creatures.map((c) => c.id).sort()).toEqual(s.groups.map((g) => g.id).sort());
    expect(p.heavy).toEqual([]);
    expect(p.basis).toBeNull();
  });
  it("leads with a calm sentence that names the biggest part", () => {
    expect(p.lead).toBe("Calm. Mini is using 12% of one processor core and 640 MB of memory; Chromium engine holds the most, 350 MB.");
  });
  it("sizes by memory, the biggest part largest, nothing smaller than 0.3", () => {
    const size = Object.fromEntries(p.creatures.map((c) => [c.id, c.size]));
    expect(size["engine:dev.mini.engine.chromium"]).toBeCloseTo(Math.sqrt(350 / 350));
    expect(size.webview).toBeGreaterThan(size.host ?? 0);
    for (const c of p.creatures) { expect(c.size).toBeGreaterThanOrEqual(0.3); expect(c.size).toBeLessThanOrEqual(1); }
  });
  it("ripples with processor use, and a part that is not using the processor is a resting stone", () => {
    const quiet = pondOf(withGroup(s, "terminal", { cpu: 0 }), []);
    const t = pick(quiet.creatures, (c) => c.id === "terminal");
    expect(t.form).toBe("stone");
    expect(t.ripple).toBe(0);
    expect(t.sentence).toContain("Resting, within what Mini expects.");
    const web = pick(p.creatures, (c) => c.id === "webview");
    expect(web.form).toBe("fish");
    expect(web.ripple).toBe(1);
  });
  it("says what each part is using in a plain sentence, with what it is", () => {
    const web = pick(p.creatures, (c) => c.id === "webview");
    expect(web.sentence).toBe("Web pages are using 180 MB of memory and 5.5% of one processor core, across 2 processes. Within what Mini expects.");
    expect(web.about).toMatch(/apps and pages you have open/);
    const host = pick(p.creatures, (c) => c.id === "host");
    expect(host.sentence.startsWith("Mini is using 60 MB of memory and 3.1% of one processor core.")).toBe(true);
  });
  it("keeps calm parts in the upper water and gives each a steady place across it", () => {
    for (const c of p.creatures) { expect(c.depth).toBeLessThan(0.8); expect(c.x).toBeGreaterThan(0); expect(c.x).toBeLessThan(1); }
    expect(new Set(p.creatures.map((c) => c.x.toFixed(3))).size).toBe(p.creatures.length);
    const grown = pondOf(withGroup(s, "webview", { rssBytes: 900 * MB }), []);
    for (const c of grown.creatures) expect(c.x).toBe(p.creatures.find((d) => d.id === c.id)?.x);
  });
});

describe("a heavy part", () => {
  it("over Mini's expected memory sinks, leads, and says what it is compared with", () => {
    const s = withGroup(snapshot(), "webview", { rssBytes: 1.4 * GB });
    const p = pondOf(s, [pointOf(s)]);
    const web = p.creatures[0];
    expect(web.id).toBe("webview");
    expect(web.heavy).toBe(true);
    expect(web.reasons).toEqual(["memory"]);
    expect(web.depth).toBeGreaterThanOrEqual(0.8);
    expect(web.sentence).toContain(`That is more memory than Mini expects for web pages (about 1 GB).`);
    expect(p.lead).toBe("Web pages are using 1.4 GB of memory, more than Mini expects.");
    expect(p.basis).toMatch(/shipped defaults, not with this computer's own history/);
    expect(USUAL_MEMORY.webview).toBe(GB);
  });
  it("holding more than a quarter of the computer's memory is heavy even under the expected amount", () => {
    const s = { ...snapshot(), host: { ...snapshot().host, totalMemoryBytes: 1 * GB } };
    const p = pondOf(s, []);
    const engine = pick(p.creatures, (c) => c.kind === "engine");
    expect(engine.heavy).toBe(true);
    expect(engine.sentence).toContain("more than a quarter of this computer's 1 GB of memory");
  });
  it("busy for the last half minute ripples fastest and says so", () => {
    const busy = (i: number) => withGroup(snapshot(), "engine:dev.mini.engine.chromium", { cpu: i < 3 ? 2 : 80 });
    const hist = history(18, busy);
    const p = pondOf(busy(17), hist);
    const e = pick(p.creatures, (c) => c.kind === "engine");
    expect(e.cpuRecent).toBeGreaterThanOrEqual(BUSY_CPU);
    expect(e.reasons).toEqual(["processor"]);
    expect(e.ripple).toBe(3);
    expect(e.sentence).toContain("It has kept the processor busy for the last half minute.");
    expect(p.lead).toBe("Chromium engine has kept the processor busy, at 80% of one core for the last half minute.");
  });
  it("a short spike is not busy: the last half minute is averaged", () => {
    const spike = (i: number) => withGroup(snapshot(), "engine:dev.mini.engine.chromium", { cpu: i === 14 ? 300 : 2 });
    const p = pondOf(spike(14), history(15, spike));
    expect(p.creatures.find((c) => c.kind === "engine")?.heavy).toBe(false);
  });
  it("growing fast over the history says by how much and over how long", () => {
    const grow = (i: number) => withGroup(snapshot(), "terminal", { rssBytes: (100 + i * 30) * MB });
    const hist = history(11, grow);
    const p = pondOf(grow(10), hist);
    const t = pick(p.creatures, (c) => c.id === "terminal");
    expect(t.reasons).toEqual(["growing"]);
    expect(t.sentence).toContain("Their memory grew by 300 MB in the last 20 s.");
    expect(t.trend).toHaveLength(11);
    expect(p.lead).toBe("Terminals' memory grew by 300 MB in the last 20 s, to 400 MB.");
  });
  it("counts the others that are heavy too", () => {
    const s = withGroup(withGroup(snapshot(), "webview", { rssBytes: 2 * GB }), "host", { rssBytes: 700 * MB });
    const p = pondOf(s, []);
    expect(p.heavy.map((c) => c.id)).toEqual(["webview", "host"]);
    expect(p.lead).toMatch(/One more part of Mini is heavy too\.$/);
  });
});

describe("what the pond draws", () => {
  it("draws at most POND_MAX creatures, always including a heavy one however small", () => {
    const base = snapshot();
    const many: MetricsGroup[] = Array.from({ length: 16 }, (_, i) => ({ id: `service:dev.x/${i}`, kind: "service", label: `s${i}`, appId: "dev.x", processes: 1, cpu: i === 15 ? 90 : 1, rssBytes: (i === 15 ? 5 : 50 + i) * MB, procs: [] }));
    const s = { ...base, groups: [...base.groups, ...many] };
    const p = pondOf(s, history(16, () => s));
    expect(p.drawn).toHaveLength(POND_MAX);
    expect(p.creatures).toHaveLength(20);
    expect(p.drawn.some((c) => c.id === "service:dev.x/15")).toBe(true);
  });
  it("says so when Mini reported no parts", () => {
    expect(pondOf({ ...snapshot(), groups: [] }, []).lead).toBe("Mini has not reported any of its parts yet.");
  });
});

describe("motion", () => {
  const css = readFileSync(`${import.meta.dirname}/../src/styles.css`, "utf8");
  it("a still pond under reduced motion: no rings, no drift", () => {
    for (const root of [':root[data-motion="reduced"]', ':root:not([data-motion="full"])']) {
      expect(css).toContain(`${root} .pond .ring { animation: none; display: none; }`);
      expect(css).toContain(`${root} .pond .fish .body { animation: none; }`);
    }
  });
  it("what moves for ever is a box: a moving <svg> had the whole page styled and drawn again sixty times a second", () => {
    const forever = [...css.matchAll(/^\.pond ([^{]+) \{[^}]*animation:[^;]*infinite/gm)].map((m) => m[1]);
    expect(forever).toEqual([".fish .body", ".ring"]);
    const pond = readFileSync(`${import.meta.dirname}/../src/ui/Pond.tsx`, "utf8");
    expect(pond).toContain('<span class="body"');
    expect(pond).not.toMatch(/<svg[^>]*class="(?:body|ring)/);
  });
});
