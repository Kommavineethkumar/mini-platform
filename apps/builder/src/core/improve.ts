// Interface improvements: plain rules over the page of a draft, each with a short reason and a repair that is one press. They read
// the blocks of a page made in Visual (`draft.visual`, intent "app"); a draft whose page is still its blueprint's code has no blocks
// to read, so it has no findings. Pure: no I/O, no clock, no random ids, and a repair never changes the draft it was given. A
// repair goes through `applyVisual`, so the files and the manifest follow the blocks exactly as they do in the visual studio.
// Every repair leaves a page its own rule no longer finds anything on. A repair that adds a block adds it at the top of the page
// and the one that shortens the page takes from its end, so pressing every repair in turn always ends.
import { canReplaceVisualLayout } from "./draftCreate";
import type { Draft } from "./types";
import { applyVisual, block, type BlockKind, type VisualBlock } from "./visual";

/** More blocks than this on one page and the page is called long. */
export const MAX_PAGE_BLOCKS = 8;

export const IMPROVEMENT_IDS = ["no-heading", "duplicate-headings", "empty-block", "metric-no-label", "form-no-action", "no-primary-action", "too-many-blocks"] as const;
export type ImprovementId = (typeof IMPROVEMENT_IDS)[number];

export interface Improvement {
  id: ImprovementId;
  title: string;
  /** Why it matters, in one or two short sentences. */
  reason: string;
  /** The blocks it is about, by what they say. */
  items: string[];
  /** What the one press does, as the button's words. */
  fix: string;
}

interface Rule {
  id: ImprovementId;
  find(blocks: readonly VisualBlock[], d: Draft): Omit<Improvement, "id"> | null;
  fix(blocks: readonly VisualBlock[], d: Draft): VisualBlock[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const said = (b: VisualBlock) => b.text.trim().replace(/\s+/g, " ");
const hasLetter = (s: string) => /\p{L}/u.test(s);
const nameOf = (d: Draft) => d.name.trim() || "Untitled app";
const same = (b: VisualBlock) => said(b).toLowerCase();

/** A new block with an id that follows from the page, so the same repair on the same page gives the same page. */
function made(blocks: readonly VisualBlock[], kind: BlockKind, text: string, stem: string): VisualBlock {
  const taken = new Set(blocks.map((b) => b.id));
  let id = stem;
  for (let n = 2; taken.has(id); n += 1) id = `${stem}-${n}`;
  return { ...block(kind), id, text };
}

const heroes = (blocks: readonly VisualBlock[]) => blocks.filter((b) => b.kind === "Hero");
/** Headings that say what an earlier heading already said. */
const repeats = (blocks: readonly VisualBlock[]) => {
  const seen = new Set<string>();
  return heroes(blocks).filter((b) => { const k = same(b); if (seen.has(k)) return true; seen.add(k); return false; });
};
const blank = (blocks: readonly VisualBlock[]) => blocks.filter((b) => b.kind !== "Metric" && !said(b));
const bareMetrics = (blocks: readonly VisualBlock[]) => blocks.filter((b) => b.kind === "Metric" && !hasLetter(b.text));
const deadForms = (blocks: readonly VisualBlock[]) => blocks.filter((b) => b.kind === "Form" && !b.action);

const RULES: readonly Rule[] = [
  {
    id: "no-heading",
    find: (blocks) => (heroes(blocks).length ? null : { title: "No heading", reason: "Nothing at the top says what this page is.", items: [], fix: "Add a heading" }),
    fix: (blocks, d) => [made(blocks, "Hero", nameOf(d), "heading"), ...blocks],
  },
  {
    id: "duplicate-headings",
    find: (blocks) => {
      const again = repeats(blocks);
      return again.length ? { title: "The same heading twice", reason: "A heading that repeats makes the page read as if it starts again.", items: [...new Set(again.map((b) => said(b) || "An empty heading"))], fix: "Keep the first one" } : null;
    },
    fix: (blocks) => { const again = new Set(repeats(blocks)); return blocks.filter((b) => !again.has(b)); },
  },
  {
    id: "empty-block",
    find: (blocks) => {
      const none = blank(blocks);
      return none.length ? { title: "Blocks with no words", reason: `${plural(none.length, "block")} on the page ${none.length === 1 ? "says" : "say"} nothing, so ${none.length === 1 ? "it shows" : "they show"} as an empty box.`, items: none.map((b) => b.kind), fix: none.length === 1 ? "Remove it" : "Remove them" } : null;
    },
    fix: (blocks) => blocks.filter((b) => b.kind === "Metric" || said(b)),
  },
  {
    id: "metric-no-label",
    find: (blocks) => {
      const bare = bareMetrics(blocks);
      return bare.length ? { title: "A number with no label", reason: "A figure on its own does not say what it counts.", items: bare.map((b) => said(b) || "An empty metric"), fix: bare.length === 1 ? "Label it" : "Label them" } : null;
    },
    fix: (blocks, d) => {
      const label = hasLetter(nameOf(d)) ? nameOf(d) : "Total";
      return blocks.map((b) => (b.kind === "Metric" && !hasLetter(b.text) ? { ...b, text: said(b) ? `${label}: ${said(b)}` : label } : b));
    },
  },
  {
    id: "form-no-action",
    find: (blocks) => {
      const dead = deadForms(blocks);
      return dead.length ? { title: "A form with nothing to submit it to", reason: "No action is connected, so what a person types goes nowhere. Connect one in Visual, or keep the question as a note.", items: dead.map((b) => said(b) || "An empty form"), fix: dead.length === 1 ? "Make it a note" : "Make them notes" } : null;
    },
    fix: (blocks) => blocks.map((b) => (b.kind === "Form" && !b.action ? { ...b, kind: "Card" as const } : b)),
  },
  {
    id: "no-primary-action",
    // A form with no action is not something to press, so this shows beside "form-no-action" rather than after its repair.
    find: (blocks) => (blocks.some((b) => b.kind === "Button" || (b.kind === "Form" && !!b.action)) ? null : { title: "Nothing to press", reason: "The page shows things but has no button and no connected form, so there is nothing a person can do on it.", items: [], fix: "Add a button" }),
    fix: (blocks) => {
      const at = blocks.findIndex((b) => b.kind === "Hero") + 1;
      return [...blocks.slice(0, at), made(blocks, "Button", "Get started", "primary"), ...blocks.slice(at)];
    },
  },
  {
    id: "too-many-blocks",
    find: (blocks) => (blocks.length > MAX_PAGE_BLOCKS ? { title: "A long page", reason: `${blocks.length} blocks is a lot to take in at once. ${MAX_PAGE_BLOCKS} or fewer reads at a glance.`, items: blocks.slice(MAX_PAGE_BLOCKS).map((b) => `${b.kind}: ${said(b) || "empty"}`), fix: `Keep the first ${MAX_PAGE_BLOCKS}` } : null),
    fix: (blocks) => blocks.slice(0, MAX_PAGE_BLOCKS),
  },
];

/** The blocks the rules read: the page of a draft made in Visual, when it has any. Null for a page that is code. */
export function pageOf(d: Draft): readonly VisualBlock[] | null {
  return d.visual && d.visual.intent === "app" && d.visual.blocks.length > 0 ? d.visual.blocks : null;
}

/** What could be better about the draft's page, in the order the rules are written. The same draft always gives the same list. */
export function improvements(d: Draft): Improvement[] {
  const blocks = pageOf(d);
  if (!blocks) return [];
  return RULES.flatMap((r) => { const found = r.find(blocks, d); return found ? [{ id: r.id, ...found }] : []; });
}

/** Repair only exact generated files; findings can still describe a read-only visual layout. */
export function applyImprovement(d: Draft, id: ImprovementId): Draft {
  const blocks = pageOf(d);
  const rule = RULES.find((r) => r.id === id);
  if (!blocks || !d.visual || !rule?.find(blocks, d) || !canReplaceVisualLayout(d)) return d;
  return applyVisual(d, { ...d.visual, blocks: rule.fix(blocks, d) });
}
