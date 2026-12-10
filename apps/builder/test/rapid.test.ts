// Rapid: several takes on one sentence, made without a model. The takes differ, the same sentence and seed give the same takes,
// the first is the draft "Draft with Agent" makes, and "More like this" stays near the take it was asked about.
import { describe, expect, it } from "vitest";
import { BLUEPRINTS, draftOf } from "../src/core/blueprints";
import { LABS_RAPID, LAYOUTS, OWN_PAGE, RAPID_COUNT, moreLike, rapidOn, variant, variants } from "../src/core/rapid";
import { applyPlan, planFromPrompt } from "../src/core/scaffold";
import { EXAMPLES } from "../src/core/sentenceApp";
import { validateDraft } from "../src/core/validate";

const me = { publisherId: "acme", publisherName: "Acme" };
const SENTENCES = [...EXAMPLES.map((x) => x.text), "A tracker for the plants on my desk", "Check my sites every five minutes and alert me", "x"];
const keys = (vs: { key: string }[]) => vs.map((v) => v.key);

describe("the Rapid switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(LABS_RAPID).toBe("labsRapid");
    expect(rapidOn({ labsRapid: true })).toBe(true);
    expect(rapidOn({ labsRapid: "true" })).toBe(false);
    expect(rapidOn({})).toBe(false);
    expect(rapidOn(null)).toBe(false);
    expect(rapidOn(undefined)).toBe(false);
  });
});

describe("takes on a sentence", () => {
  it("gives none for an empty sentence", () => {
    expect(variants("   ", me)).toEqual([]);
    expect(moreLike("", me, { blueprint: "focus", layout: OWN_PAGE })).toEqual([]);
  });

  for (const sentence of SENTENCES) {
    describe(sentence, () => {
      const takes = variants(sentence, me);

      it("gives the number asked for, no two the same", () => {
        expect(takes).toHaveLength(RAPID_COUNT);
        expect(new Set(keys(takes)).size).toBe(RAPID_COUNT);
        expect(new Set(takes.map((v) => JSON.stringify(v.draft.files))).size).toBe(RAPID_COUNT);
      });

      it("starts with the draft Draft with Agent makes without a model", () => {
        expect(takes[0]?.draft).toEqual(applyPlan(planFromPrompt(sentence), me));
        expect(takes[0]?.layout).toBe(OWN_PAGE);
      });

      it("offers more than one blueprint and more than one page", () => {
        expect(new Set(takes.map((v) => v.blueprint)).size).toBeGreaterThan(1);
        expect(new Set(takes.map((v) => v.layout)).size).toBeGreaterThan(1);
      });

      it("gives the same takes for the same sentence and seed", () => {
        expect(variants(sentence, me)).toEqual(takes);
        expect(variants(sentence, me, 3)).toEqual(variants(sentence, me, 3));
      });

      it("makes only drafts with no errors, kept under the person's publisher", () => {
        for (const v of takes) {
          expect(validateDraft(v.draft).filter((i) => i.severity === "error")).toEqual([]);
          expect(v.draft.publisherId).toBe("acme");
        }
      });
    });
  }

  it("gives other takes for another seed, keeping the first", () => {
    const sentence = SENTENCES[0] as string;
    const seen = new Set<string>();
    for (let seed = 0; seed < 8; seed += 1) {
      const takes = variants(sentence, me, seed);
      expect(takes[0]?.key).toBe(variants(sentence, me)[0]?.key);
      seen.add(keys(takes).join(" "));
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("gives as many as it is asked for, up to all there are", () => {
    expect(variants("A timer", me, 0, 2)).toHaveLength(2);
    const all = variants("A timer", me, 0, 99);
    expect(all).toHaveLength(BLUEPRINTS.length + LAYOUTS.length);
    expect(new Set(keys(all)).size).toBe(all.length);
  });
});

describe("one take", () => {
  it("puts a layout's blocks on the page, worded with the app's name", () => {
    for (const l of LAYOUTS) {
      const v = variant("A focus timer", me, { blueprint: "focus", layout: l.id });
      expect(v.layout).toBe(l.id);
      expect(v.page).toBe(l.title);
      expect(v.draft.visual?.blocks.map((x) => x.kind)).toEqual(l.blocks(v.plan).map((x) => x.kind));
      expect(v.draft.visual?.blocks[0]?.text).toBe(v.plan.name);
      expect(v.draft.files).not.toEqual(draftOf("focus").files);
    }
  });

  it("keeps the blueprint's own page for a blueprint with no main view, and for a layout it does not know", () => {
    const noMain = BLUEPRINTS.find((x) => !x.surfaces.includes("main"));
    if (noMain) expect(variant("A thing", me, { blueprint: noMain.id, layout: "overview" }).layout).toBe(OWN_PAGE);
    expect(variant("A thing", me, { blueprint: "focus", layout: "nope" }).layout).toBe(OWN_PAGE);
  });
});

describe("more like this", () => {
  const sentence = SENTENCES[0] as string;
  const takes = variants(sentence, me);

  it("keeps the chosen take first and stays on its blueprint while it has pages left", () => {
    for (const chosen of takes) {
      const near = moreLike(sentence, me, chosen);
      expect(near).toHaveLength(RAPID_COUNT);
      expect(near[0]?.key).toBe(chosen.key);
      expect(near[0]?.draft).toEqual(chosen.draft);
      expect(new Set(keys(near)).size).toBe(RAPID_COUNT);
      if (chosen.draft.surfaces.includes("main")) expect(near.every((v) => v.blueprint === chosen.blueprint)).toBe(true);
    }
  });

  it("is the same for the same choice, and changes with the seed", () => {
    const chosen = takes[1] ?? takes[0];
    if (!chosen) throw new Error("expected a take");
    expect(moreLike(sentence, me, chosen)).toEqual(moreLike(sentence, me, chosen));
    const orders = new Set(Array.from({ length: 8 }, (_, seed) => keys(moreLike(sentence, me, chosen, seed)).join(" ")));
    expect(orders.size).toBeGreaterThan(1);
  });
});
