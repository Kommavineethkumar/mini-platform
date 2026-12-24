// What the starter sets write, held against the checks of the apps that keep it: a note, an event, a shape or a link an app would
// refuse, or show wrong, is found here.
import { describe, expect, it } from "vitest";
import { readLink } from "../../../../apps/teamboard/src/linkedWork";
import { COORDS, coordsOf, readRoom } from "../../../../apps/canvas/src/collab";
import { validShape, type Shape } from "../../../../apps/canvas/src/model";
import { validNote } from "../../../../apps/notes/src/collab";
import { extractWikiLinks, titleOf } from "../../../../apps/notes/src/core";
import { eventProblem } from "../../../../apps/schedule/src/model";
import { STARTER_SETS, dayKey, planStarter, type PlanItem } from "./starterSets";
import { canvasEntries, eventEntry, linkEntries, noteEntry, type CanvasNow, type Of } from "./starterValues";

const NOW = +new Date(2026, 11, 24, 15, 0), ME = { id: "u_me", name: "Sara" };
const of = <K extends PlanItem["kind"]>(items: PlanItem[], kind: K) => items.filter((p): p is Of<K> => p.kind === kind);
const plans = STARTER_SETS.flatMap((s) => ["Atlas", "é".repeat(80)].map((name) => [s.id, name, planStarter(s, { name, date: "2027-01-28", now: NOW }) ?? []] as const));
const boxes = (doc: Map<string, Shape>) => [...doc].flatMap(([id, s]) => (s.kind === "connector" ? [] : [{ id, ...(s as unknown as { x: number; y: number; w: number; h: number; parent: { id: string }; text?: string; kind: string }) }]));
const asRoom = (now: CanvasNow) => ({ entries: () => Object.entries(now.entries).map(([id, e]) => ({ id, value: e.value as Shape, seq: e.seq ?? 1, by: "u", at: 1 })), arrangement: () => now.arrangement }) as never;

describe.each(plans)("%s for %s", (_id, _name, items) => {
  it("writes notes that Notes takes, with links between them that lead somewhere", () => {
    const notes = of(items, "note"), titles = notes.map((n) => n.title.toLowerCase());
    for (const p of notes) {
      const e = noteEntry(p, NOW);
      expect(validNote(e.id, e.value)).toBeNull();
      expect(titleOf(p.text)).toBe(p.title);
      for (const l of extractWikiLinks(p.text)) expect(titles).toContain(l.toLowerCase());
    }
    expect(notes.some((n) => extractWikiLinks(n.text).length > 0)).toBe(true);
  });

  it("writes events that Schedule takes", () => {
    for (const p of of(items, "event")) expect(eventProblem(eventEntry(p, ME).value)).toBeNull();
  });

  it("writes shapes that Canvas takes, and links that Board reads", () => {
    const [board] = of(items, "board"), made = canvasEntries(board, { entries: {}, arrangement: {} });
    for (const e of made.entries) expect(validShape(e.id, e.value)).toBeNull();
    const links = linkEntries([{ id: "task_1", canvas: true }, { id: "task_2" }], { note: { id: "n_abc1234", title: of(items, "note")[0].title }, canvas: { frames: made.frames, title: board.title } }, NOW);
    expect(links).toHaveLength(3);
    for (const l of links) expect(readLink(l.id, l.value)?.key).toBe(l.id);
  });
});

describe("the canvas layout", () => {
  const board = of(plans[0][2], "board")[0];
  const put = (now: CanvasNow) => {
    const plan = canvasEntries(board, now), seq = Math.max(0, ...Object.values(now.entries).map((e) => e.seq ?? 0)) + 1;
    const next: CanvasNow = { entries: { ...now.entries, ...Object.fromEntries(plan.entries.map((e, i) => [e.id, { value: e.value, seq: seq + i }])) }, arrangement: { ...now.arrangement, ...(plan.marker ? { [plan.marker.key]: plan.marker.value } : {}) } };
    return { plan, now: next, doc: boxes(readRoom(asRoom(next)).doc as never) };
  };
  /** Every note lies inside its column, whatever way the canvas keeps places. */
  const inside = (r: ReturnType<typeof put>) => {
    const by = new Map(r.doc.map((s) => [s.id, s]));
    for (const e of r.plan.entries) {
      const s = by.get(e.id as never), f = s && by.get(s.parent.id as never);
      if (!s || !f) continue;
      expect(s.x).toBeGreaterThanOrEqual(0); expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.x + s.w).toBeLessThanOrEqual(f.w); expect(s.y + s.h).toBeLessThanOrEqual(f.h);
    }
  };

  it("says on an empty canvas how places are kept, and lays the columns side by side", () => {
    const r = put({ entries: {}, arrangement: {} });
    expect(coordsOf(r.now.arrangement)).toEqual({ relativeAfter: 0 });
    expect(r.plan.marker?.key).toBe(COORDS);
    inside(r);
    const frames = r.doc.filter((s) => s.kind === "frame").sort((a, b) => a.x - b.x);
    expect(frames.map((f) => f.text)).toEqual(["Before", "On the day", "After"]);
    for (let i = 1; i < frames.length; i++) expect(frames[i].x).toBeGreaterThan(frames[i - 1].x + frames[i - 1].w);
  });

  const drawn = { kind: "rect", parent: { id: "root", pos: "k" }, x: 500, y: -40, w: 300, h: 100, rot: 0, fill: "neutral", stroke: "neutral" };
  it.each([["with places kept from the frame", { coords: { relativeAfter: 0 } }], ["from before frames had places of their own", {}]])("goes beside and in front of what is drawn, on a canvas %s", (_what, arrangement) => {
    const r = put({ entries: { "aa:1": { value: drawn, seq: 4 } }, arrangement });
    expect(r.plan.marker).toBeUndefined();
    inside(r);
    for (const s of r.doc) if (s.parent.id === "root" && s.id !== "aa:1") { expect(s.x).toBeGreaterThan(800); expect(String((s.parent as { pos?: string }).pos) > "k").toBe(true); }
  });

  it("ignores what was deleted and what it cannot read", () => {
    const r = canvasEntries(board, { entries: { "aa:1": { value: drawn, seq: 4, tomb: true }, "aa:2": { value: "no", seq: 5 } }, arrangement: {} });
    expect((r.entries[0].value as { x: number }).x).toBe(0);
  });
});

it("days are the person's own", () => { expect(dayKey(new Date(2027, 0, 1, 0, 5))).toBe("2027-01-01"); });
