import { describe, expect, it } from "vitest";
import { append, ColorMap, groupName, HISTORY_CAP, merge, pointOf, seriesFor } from "../src/core/model";
import { appName } from "../src/core/format";
import { snapshot } from "./fixtures";

describe("history", () => {
  it("adds a sample once, ignores a cached repeat and keeps only the newest", () => {
    let h = append([], snapshot({ t: 1000 }));
    h = append(h, snapshot({ t: 1000, cached: true }));
    expect(h).toHaveLength(1);
    for (let i = 1; i <= HISTORY_CAP + 10; i++) h = append(h, snapshot({ t: 1000 + i * 2000 }));
    expect(h).toHaveLength(HISTORY_CAP);
    expect(h[h.length - 1].t).toBe(1000 + (HISTORY_CAP + 10) * 2000);
  });
  it("starts a new view from the host's history, with this view's own samples winning", () => {
    const local = [pointOf(snapshot({ t: 5000 }))];
    const m = merge(local, { intervalMs: 2000, capacity: 150, samples: [{ t: 1000, cpu: 1, rssBytes: 2, g: {} }, { t: 5000, cpu: 99, rssBytes: 9, g: {} }] });
    expect(m.map((p) => p.t)).toEqual([1000, 5000]);
    expect(m[1].cpu).toBe(12.4);
    expect(merge([], null)).toEqual([]);
  });
});

describe("a clock that was put right", () => {
  const H = 3_600_000, at = (t: number) => ({ t, cpu: 1, rssBytes: 2, g: {} });
  it("the charts go on, and what was read by the wrong clock goes", () => {
    let h = append(append([], snapshot({ t: 1 * H })), snapshot({ t: 9 * H }));
    h = append(h, snapshot({ t: 2 * H }));
    expect(h.map((p) => p.t / H)).toEqual([1, 2]);
    // A reading that is only a moment older is the one before, come late.
    expect(append(h, snapshot({ t: 2 * H - 2000 }))).toBe(h);
  });
  it("a page opened afterwards ends on the newest reading too", () => {
    const m = merge([], { intervalMs: 2000, capacity: 150, samples: [at(1 * H), at(9 * H), at(2 * H), at(3 * H)] });
    expect(m.map((p) => p.t / H)).toEqual([1, 2, 3]);
  });
});

describe("series and colours", () => {
  it("gives each group the same colour slot for as long as the view lives, the host first", () => {
    const colors = new ColorMap();
    const h = [pointOf(snapshot({ t: 1 })), pointOf(snapshot({ t: 2 }))];
    const first = seriesFor(h, snapshot(), colors, 0, (g) => g.label);
    expect(first.map((s) => [s.id, s.slot])).toEqual([["host", 0], ["webview", 1], ["engine:dev.mini.engine.chromium", 2], ["terminal", 3]]);
    // A group going away does not repaint the survivors.
    const fewer = snapshot();
    fewer.groups = fewer.groups.filter((g) => g.id !== "webview");
    const second = seriesFor(h, fewer, colors, 0, (g) => g.label);
    expect(second.find((s) => s.id === "terminal")!.slot).toBe(3);
  });
  it("folds groups past the palette into one grey series that adds them up", () => {
    const snap = snapshot();
    const extra = (i: number) => ({ ...snap.groups[0], id: `service:dev.x/s${i}`, kind: "service" as const, label: `s${i}`, appId: "dev.x", cpu: 1, rssBytes: 10 });
    snap.groups = [...snap.groups, extra(1), extra(2), extra(3)];
    const s = seriesFor([pointOf(snap)], snap, new ColorMap(), 1, (g) => g.label);
    expect(s.filter((x) => x.slot >= 0)).toHaveLength(5);
    const rest = s[s.length - 1];
    expect(rest).toMatchObject({ id: "rest", name: "Everything else", slot: -1, current: 20 });
  });
  it("names groups for people", () => {
    const [host, web, engine, term] = snapshot().groups;
    expect(groupName(host, appName)).toBe("Mini");
    expect(groupName(web, appName)).toBe("Web pages");
    expect(groupName({ ...web, appId: "dev.mini.browser" }, appName)).toBe("Browser pages");
    expect(groupName(engine, appName)).toBe("Chromium engine");
    expect(groupName(term, appName)).toBe("Terminals");
    expect(groupName({ id: "service:dev.mini.editor/lsp", kind: "service", label: "lsp", appId: "dev.mini.editor" }, appName)).toBe("Editor helper (lsp)");
  });
});
