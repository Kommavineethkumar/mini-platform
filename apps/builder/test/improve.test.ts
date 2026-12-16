// Interface improvements: each rule finds what it should on a page of blocks, says why, and its one-press repair gives a draft
// the rule no longer finds anything on.
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { IMPROVEMENT_IDS, MAX_PAGE_BLOCKS, applyImprovement, improvements, pageOf, type ImprovementId } from "../src/core/improve";
import { applyVisual, block, visualOf, type BlockKind, type VisualBlock } from "../src/core/visual";
import { validateDraft } from "../src/core/validate";

const b = (kind: BlockKind, text: string, over: Partial<VisualBlock> = {}): VisualBlock => ({ ...block(kind), id: `t-${kind}-${text}`.toLowerCase().replace(/\W+/g, "-"), text, ...over });
const page = (...blocks: VisualBlock[]) => { const d = draftOf("focus"); return applyVisual(d, { ...visualOf(d), blocks }); };
const ids = (d: ReturnType<typeof page>) => improvements(d).map((f) => f.id);

const GOOD = [b("Hero", "Focus"), b("Card", "A timer for deep work"), b("Button", "Start")];
const many = Array.from({ length: MAX_PAGE_BLOCKS + 3 }, (_, i) => b("Card", `Note ${i + 1}`));

/** A page that trips exactly the named rule (and possibly others), per rule. */
const CASES: Record<ImprovementId, VisualBlock[]> = {
  "no-heading": [b("Card", "A timer"), b("Button", "Start")],
  "duplicate-headings": [b("Hero", "Focus"), b("Card", "A timer"), b("Hero", "focus "), b("Button", "Start")],
  "empty-block": [b("Hero", "Focus"), b("Card", "   "), b("Button", "Start")],
  "metric-no-label": [b("Hero", "Focus"), b("Metric", "42"), b("Button", "Start")],
  "form-no-action": [b("Hero", "Focus"), b("Form", "What are you working on?")],
  "no-primary-action": [b("Hero", "Focus"), b("Card", "A timer")],
  "too-many-blocks": [b("Hero", "Focus"), b("Button", "Start"), ...many],
};

describe("interface improvements", () => {
  it("finds nothing on a page that reads well", () => {
    expect(improvements(page(...GOOD))).toEqual([]);
  });

  it("has nothing to say about a page that is code", () => {
    const d = draftOf("focus");
    expect(pageOf(d)).toBeNull();
    expect(improvements(d)).toEqual([]);
    expect(applyImprovement(d, "no-heading")).toBe(d);
  });

  it("has a case for every rule", () => {
    expect(Object.keys(CASES).sort()).toEqual([...IMPROVEMENT_IDS].sort());
  });

  for (const id of IMPROVEMENT_IDS) {
    describe(id, () => {
      const d = page(...CASES[id]);

      it("finds the page, with a reason and a repair", () => {
        const found = improvements(d).find((f) => f.id === id);
        expect(found).toBeDefined();
        expect(found?.title.length).toBeGreaterThan(0);
        expect(found?.reason.length).toBeGreaterThan(0);
        expect(found?.fix.length).toBeGreaterThan(0);
      });

      it("is repaired in one press, without changing the draft it was given", () => {
        const before = JSON.stringify(d);
        const next = applyImprovement(d, id);
        expect(JSON.stringify(d)).toBe(before);
        expect(next).not.toBe(d);
        expect(ids(next)).not.toContain(id);
      });

      it("leaves a draft that still passes Builder's own checks", () => {
        const next = applyImprovement(d, id);
        expect(validateDraft(next).filter((i) => i.severity === "error")).toEqual(validateDraft(d).filter((i) => i.severity === "error"));
        expect(next.files).not.toEqual(d.files);
      });

      it("does nothing when the rule finds nothing", () => {
        const good = page(...GOOD);
        expect(applyImprovement(good, id)).toBe(good);
      });
    });
  }

  it("gives the same findings for the same draft, in the order of the rules", () => {
    const d = page(b("Card", ""), b("Metric", "7"), b("Form", "Name?"), ...many);
    expect(improvements(d)).toEqual(improvements(d));
    const found = ids(d);
    expect(found).toEqual(IMPROVEMENT_IDS.filter((id) => found.includes(id)));
  });

  it("ends with nothing left when every repair is pressed in turn", () => {
    for (const blocks of [...Object.values(CASES), [b("Card", ""), b("Metric", "7"), b("Form", "Name?"), b("Hero", "A"), b("Hero", "a"), ...many]]) {
      let d = page(...blocks);
      for (let n = 0; n < 20 && improvements(d).length; n += 1) d = applyImprovement(d, (improvements(d)[0] as { id: ImprovementId }).id);
      expect(improvements(d)).toEqual([]);
    }
  });

  it("names the blocks a finding is about", () => {
    const d = page(...CASES["duplicate-headings"]);
    expect(improvements(d).find((f) => f.id === "duplicate-headings")?.items).toEqual(["focus"]);
    expect(improvements(page(...CASES["metric-no-label"])).find((f) => f.id === "metric-no-label")?.items).toEqual(["42"]);
  });

  it("keeps a metric's number when it labels it, and a form's question when it makes it a note", () => {
    const metric = applyImprovement(page(...CASES["metric-no-label"]), "metric-no-label").visual?.blocks.find((x) => x.kind === "Metric");
    expect(metric?.text).toContain("42");
    expect(metric?.text).toMatch(/\p{L}/u);
    const note = applyImprovement(page(...CASES["form-no-action"]), "form-no-action").visual?.blocks.find((x) => x.text === "What are you working on?");
    expect(note?.kind).toBe("Card");
  });

  it("raises no finding that was not already shown when a repair is pressed", () => {
    for (const blocks of Object.values(CASES)) {
      const d = page(...blocks);
      const before = ids(d);
      for (const id of before) expect(ids(applyImprovement(d, id)).filter((x) => !before.includes(x))).toEqual([]);
    }
  });

  it("does not call a connected form dead", () => {
    const d = page(b("Hero", "Focus"), b("Form", "Name?", { action: "notes.create.v1" }));
    expect(ids(d)).not.toContain("form-no-action");
  });
});

it.each(["view", "worker", "skill", "bot"] as const)("keeps unverified %s bytes out of an automatic repair", key => {
  const generated = page(...CASES["form-no-action"]);
  const manual = { ...generated, files: { ...generated.files, [key]: generated.files[key] + " " } };
  expect(improvements(manual).some(f => f.id === "form-no-action")).toBe(true);
  expect(applyImprovement(manual, "form-no-action")).toBe(manual);
  const styled = { ...generated, files: { ...generated.files, styles: "/* separate style */" } };
  const repaired = applyImprovement(styled, "form-no-action");
  expect(repaired).not.toBe(styled);
  expect(repaired.files.styles).toBe(styled.files.styles);
});
