// Session templates (Labs): the catalogue, refitting steps to a length, and the steps kept in a session.
import { describe, expect, it } from "vitest";
import { itemProblem, LANES, validEntry, type Item } from "../src/model";
import { GUIDE_ID, guideOf, guideState, moveTo, newGuide, plantOps, stepSaid, stepTimeText, type Guide } from "../src/guide";
import {
  fitSteps, laneIndex, lengthsOf, LIMITS_TPL, minutesText, MOMENTS, placedCards, ribbonOf, startTemplate, stepsOf, surprise,
  templateById, templateFacts, templatesFor, templatesLab, templateTitle, TEMPLATES, totalMinutes,
} from "../src/templates";

/** The value, or a failed test when it is missing. */
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const me = { id: "me", name: "Rico" };

describe("session templates", () => {
  it("is on only when the setting is exactly true", () => {
    expect(templatesLab({ labsTemplates: true })).toBe(true);
    expect(templatesLab({ labsTemplates: "true" })).toBe(false);
    expect(templatesLab(undefined)).toBe(false);
  });

  it("has a template for every moment, with unique ids and the ones the brief asked for", () => {
    const ids = TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of MOMENTS) expect(templatesFor(m).length).toBeGreaterThan(0);
    for (const id of ["retro", "brainstorm", "crit", "hackday", "planning", "show"]) expect(templateById(id)).toBeDefined();
    expect(templatesFor(null)).toHaveLength(TEMPLATES.length);
  });

  it("places every starting card in a lane its kind has, and every step in one too", () => {
    for (const t of TEMPLATES) {
      const lanes = new Set(LANES[t.kind].map((l) => l.id));
      expect(placedCards(t)).toHaveLength(t.cards.length);
      for (const s of t.steps) if (s.lane) expect(lanes.has(s.lane), `${t.id}: ${s.name}`).toBe(true);
      expect(t.name.length).toBeLessThanOrEqual(LIMITS_TPL.name);
      expect(stepsOf(t).length).toBeLessThanOrEqual(LIMITS_TPL.steps);
      // Every template's steps can be kept in a session as they are.
      expect(itemProblem(newGuide(t.name, stepsOf(t), me, 1)), t.id).toBeNull();
    }
  });

  it("starts with the warm-up and says the facts in words", () => {
    const retro = need(templateById("retro"));
    const steps = stepsOf(retro);
    expect(steps[0]).toMatchObject({ warm: true, name: retro.warmup.name });
    expect(templateFacts(retro)).toBe(`Review · ${minutesText(totalMinutes(steps))} · ${steps.length} steps`);
    expect(templateTitle(retro, Date.UTC(2026, 11, 18, 12), "en-US")).toBe("Retro · Dec 18");
  });

  it("refits steps to a length, keeping their shares and adding up exactly", () => {
    const steps = [{ minutes: 3 }, { minutes: 6 }, { minutes: 6 }, { minutes: 10 }, { minutes: 5 }];
    for (const total of [5, 12, 15, 30, 47, 60, 90]) {
      const fit = fitSteps(steps, total);
      expect(totalMinutes(fit)).toBe(total);
      expect(fit.every((s) => s.minutes >= 1)).toBe(true);
    }
    const double = fitSteps(steps, 60);
    expect(double.map((s) => s.minutes)).toEqual([6, 12, 12, 20, 10]);
    // Fewer minutes than steps gives each step one.
    expect(fitSteps(steps, 2).map((s) => s.minutes)).toEqual([1, 1, 1, 1, 1]);
  });

  it("offers shorter, as planned and longer lengths", () => {
    expect(lengthsOf(30).map((l) => l.minutes)).toEqual([15, 30, 60]);
    expect(lengthsOf(45).map((l) => l.label)).toEqual(["Shorter", "As planned", "Longer"]);
    expect(need(lengthsOf(3)[0]).minutes).toBeLessThan(3);
    expect(minutesText(90)).toBe("1 hr 30 min");
    expect(minutesText(120)).toBe("2 hr");
  });

  it("draws the ribbon from the minutes and lights the lane a step works in", () => {
    const r = ribbonOf([{ minutes: 1 }, { minutes: 3 }]);
    expect(r).toEqual([{ at: 0, width: 0.25 }, { at: 0.25, width: 0.75 }]);
    expect(laneIndex("review", "change")).toBe(2);
    expect(laneIndex("review", undefined)).toBe(-1);
  });

  it("surprises with another template than the last", () => {
    expect(surprise(TEMPLATES, 0, need(TEMPLATES[0]).id)?.id).not.toBe(need(TEMPLATES[0]).id);
    expect(surprise(TEMPLATES, 0.9999)).toBeDefined();
  });
});

describe("a session's steps", () => {
  const guide = newGuide("Retro", stepsOf(need(templateById("retro"))), me, 1000);

  it("is kept only under its own id, with its own keys", () => {
    expect(validEntry(GUIDE_ID, guide)).toBeNull();
    expect(validEntry("c1", guide)).not.toBeNull();
    expect(validEntry(GUIDE_ID, { t: "card", text: "x", lane: "good", by: me, at: 1 })).not.toBeNull();
    expect(itemProblem({ ...guide, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...guide, steps: [] })).not.toBeNull();
    expect(itemProblem({ ...guide, now: guide.steps.length + 1 })).not.toBeNull();
    expect(itemProblem({ ...guide, steps: [{ name: "x", minutes: 0 }] })).not.toBeNull();
    expect(itemProblem({ ...guide, steps: [{ name: "x", minutes: 2, run: "rm" }] })).not.toBeNull();
    expect(itemProblem({ ...guide, by: undefined })).not.toBeNull();
  });

  it("goes from ready to each step to done, with the time left in words", () => {
    expect(guideState(guide, 2000).phase).toBe("ready");
    const on = moveTo(guide, 1, me, 10_000);
    const s = guideState(on, 10_000 + 60_000);
    expect(s).toMatchObject({ phase: "on", index: 1 });
    expect(stepTimeText(s.left)).toBe("5 min left");
    expect(stepTimeText(30_000)).toBe("Under a minute left");
    expect(stepTimeText(-150_000)).toBe("2 min over");
    expect(stepSaid(on)).toBe("Step 2 of 5: What went well, 6 minutes. Everyone writes what went well, one thing per card.");
    expect(guideState(moveTo(guide, 99, me, 1), 2).phase).toBe("done");
    expect(moveTo(guide, -5, me, 1).now).toBe(-1);
  });

  it("is read back from a session's entries", () => {
    const entries = [{ id: "c1", value: { t: "card", text: "x", lane: "good", by: me, at: 1 } as Item }, { id: GUIDE_ID, value: guide as Item }];
    expect(guideOf(entries)).toEqual(guide);
    expect(guideOf(entries.slice(0, 1))).toBeNull();
  });

  it("plants the cards in their lanes and the steps under their own id, every entry valid", () => {
    let n = 0;
    const ops = plantOps([{ lane: "good", text: "One" }, { lane: "change", text: "  " }], guide, me, 5, () => `id${++n}`);
    expect(ops.map((o) => o.id)).toEqual(["id1", GUIDE_ID]);
    for (const o of ops) expect(validEntry(o.id, o.value)).toBeNull();
  });
});

describe("starting a session from a template", () => {
  const choice = { template: need(templateById("retro")), title: "  Retro · Dec 18 ", steps: stepsOf(need(templateById("retro"))), cards: placedCards(need(templateById("retro"))) };
  const list = () => {
    const listed = new Map<string, unknown>();
    return { listed, room: { update: async (id: string, v: unknown) => { listed.set(id, v); return { id, value: v }; } } };
  };

  it("lists the session, then writes its cards and steps into its room, and closes it", async () => {
    const { listed, room } = list();
    const written: { op: string; id: string; value: Item }[] = [];
    let closed = false, opened = "";
    const collab = { room: async (name: string) => { opened = name; return { readOnly: false, batch: async (ops: typeof written) => { written.push(...ops); }, close: () => { closed = true; } }; } };
    let n = 0;
    const out = await startTemplate(room as never, collab as never, choice, me, 1000, 0.5, () => `k${++n}`);
    expect(out.planted).toBe(true);
    expect(out.opening).toMatchObject({ title: "Retro · Dec 18", kind: "review" });
    expect(listed.get(out.opening.session)).toMatchObject({ title: "Retro · Dec 18", kind: "review", by: me });
    expect(opened).toBe(`s.${out.opening.session}`);
    expect(closed).toBe(true);
    expect(written.filter((o) => o.value.t === "card")).toHaveLength(3);
    expect((written.find((o) => o.id === GUIDE_ID)?.value as Guide | undefined)?.steps).toHaveLength(5);
  });

  it("still opens the session when its room cannot be written", async () => {
    const { listed, room } = list();
    const collab = { room: async () => { throw new Error("offline"); } };
    const out = await startTemplate(room as never, collab as never, choice, me, 1000, 0.5, () => "k");
    expect(out.planted).toBe(false);
    expect(listed.has(out.opening.session)).toBe(true);
  });
});
