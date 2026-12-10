// Rapid (Labs, Builder setting `labsRapid`, off by default). One sentence gives several takes on the app at once. Each take is
// made the way "Draft with Agent" makes a draft without a model (`planFromPrompt`, then `applyPlan`): the takes differ in the
// blueprint the sentence is planned on, and in the page, which is either the blueprint's own or one of the layouts below put in
// the way the visual studio puts blocks in (`applyVisual`). No model is asked, so the takes are there at once.
// Pure: no I/O, no clock and no random numbers. The order comes from the sentence and a seed, so the same sentence and seed always
// give the same takes, and another seed gives another order.
import { BLUEPRINTS, blueprint } from "./blueprints";
import { applyPlan, blueprintScores, planFromPrompt, type Plan } from "./scaffold";
import type { Draft } from "./types";
import { applyVisual, block, visualOf, type BlockKind } from "./visual";

/** The Builder app's own Labs switch (manifest setting `labsRapid`, off by default). */
export const LABS_RAPID = "labsRapid";
export const rapidOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[LABS_RAPID] === true;

/** How many takes are shown side by side. */
export const RAPID_COUNT = 4;
/** The layout id of a take that keeps the blueprint's own page. */
export const OWN_PAGE = "own";

/** A page layout: the blocks of a page, top to bottom, worded for the app being made. */
export interface Layout {
  id: string;
  title: string;
  blocks(plan: Plan): { kind: BlockKind; text: string }[];
}

export const LAYOUTS: readonly Layout[] = [
  {
    id: "overview", title: "Overview page",
    blocks: (p) => [{ kind: "Hero", text: p.name }, { kind: "Metric", text: "0 open" }, { kind: "List", text: "First item\nSecond item\nThird item" }, { kind: "Button", text: "Add an item" }],
  },
  {
    id: "capture", title: "Form first",
    blocks: (p) => [{ kind: "Hero", text: p.name }, { kind: "Form", text: "What should be added?" }, { kind: "List", text: "Nothing added yet" }],
  },
  {
    id: "numbers", title: "Numbers page",
    blocks: (p) => [{ kind: "Hero", text: p.name }, { kind: "Metric", text: "0 today" }, { kind: "Metric", text: "0 this week" }, { kind: "Chart", text: `${p.name} over time` }, { kind: "Button", text: "Refresh" }],
  },
  {
    id: "guide", title: "Guide page",
    blocks: (p) => [{ kind: "Hero", text: p.name }, { kind: "Card", text: p.description }, { kind: "Card", text: "Start with the button below. You can change every block in Visual." }, { kind: "Button", text: "Get started" }],
  },
];

/** One take on the sentence. `key` names it: two takes with the same key are the same take. */
export interface Variant {
  key: string;
  blueprint: string;
  /** A layout id, or OWN_PAGE. */
  layout: string;
  /** The blueprint's title. */
  title: string;
  /** What the page is: a layout's title, or that it is the blueprint's own. */
  page: string;
  plan: Plan;
  draft: Draft;
}

type Current = Pick<Draft, "publisherId" | "publisherName">;
type Spot = Pick<Variant, "blueprint" | "layout">;

const keyOf = (s: Spot) => `${s.blueprint}:${s.layout}`;
const words = (sentence: string) => sentence.trim().replace(/\s+/g, " ").slice(0, 600);
/** A layout replaces the main view, so it is offered only on a blueprint that opens on one. */
const takesLayouts = (bp: string) => blueprint(bp).surfaces.includes("main");

/** A number from 0 up to 1 for each call, the same run of numbers for the same text (FNV-1a into mulberry32). */
function seeded(text: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/** The blueprints for a sentence: the one its words pick, then the others its words name (most named first), then the rest in the seed's order. */
function ranked(sentence: string, rand: () => number): string[] {
  const first = planFromPrompt(sentence).blueprint;
  const scores = blueprintScores(sentence).filter((s) => s.id !== first);
  const named = scores.filter((s) => s.n > 0).sort((a, b) => b.n - a.n).map((s) => s.id);
  const rest = shuffled(BLUEPRINTS.map((b) => b.id).filter((id) => id !== first && !named.includes(id)), rand);
  return [first, ...named, ...rest];
}

/** One take: the sentence planned on a blueprint, with the blueprint's own page or a layout. An unknown layout is the own page. */
export function variant(sentence: string, current: Current, spot: Spot): Variant {
  const plan = planFromPrompt(words(sentence), spot.blueprint);
  const made = applyPlan(plan, current);
  const layout = takesLayouts(plan.blueprint) ? LAYOUTS.find((l) => l.id === spot.layout) : undefined;
  const draft = layout
    ? applyVisual(made, { ...visualOf(made), blocks: layout.blocks(plan).map((b, i) => ({ ...block(b.kind), id: `${layout.id}-${i + 1}`, text: b.text })) })
    : made;
  const at = { blueprint: plan.blueprint, layout: layout?.id ?? OWN_PAGE };
  return { ...at, key: keyOf(at), title: blueprint(plan.blueprint).title, page: layout?.title ?? "The blueprint's own page", plan, draft };
}

function build(sentence: string, current: Current, spots: readonly Spot[], count: number): Variant[] {
  const seen = new Set<string>();
  const out: Variant[] = [];
  for (const s of spots) {
    if (out.length >= count) break;
    const v = variant(sentence, current, s);
    if (seen.has(v.key)) continue;
    seen.add(v.key);
    out.push(v);
  }
  return out;
}

/**
 * Several takes on one sentence. The first is always the draft "Draft with Agent" makes without a model; after it the takes
 * alternate between a layout on that same blueprint and the next blueprint's own page. No two takes are the same, and the same
 * sentence and seed always give the same takes in the same order. An empty sentence gives none.
 */
export function variants(sentence: string, current: Current, seed = 0, count = RAPID_COUNT): Variant[] {
  const said = words(sentence);
  if (!said) return [];
  const rand = seeded(`${seed}|${said}`);
  const order = ranked(said, rand);
  const home = order.find(takesLayouts);
  const pages = home ? shuffled(LAYOUTS, rand).map((l) => ({ blueprint: home, layout: l.id })) : [];
  const spots: Spot[] = [];
  for (let i = 0; i < Math.max(order.length, pages.length); i += 1) {
    const bp = order[i];
    if (bp) spots.push({ blueprint: bp, layout: OWN_PAGE });
    const page = pages[i];
    if (page) spots.push(page);
  }
  return build(said, current, spots, count);
}

/**
 * "More like this": the chosen take first, then its neighbours. A neighbour keeps the chosen take's blueprint and changes its
 * page (the other layouts, and the blueprint's own page); when those run out, the next blueprints' own pages follow.
 */
export function moreLike(sentence: string, current: Current, chosen: Spot, seed = 0, count = RAPID_COUNT): Variant[] {
  const said = words(sentence);
  if (!said) return [];
  const rand = seeded(`${seed}|${said}|${keyOf(chosen)}`);
  const pages = takesLayouts(chosen.blueprint) ? shuffled(LAYOUTS, rand).map((l) => ({ blueprint: chosen.blueprint, layout: l.id })) : [];
  const others = ranked(said, rand).filter((id) => id !== chosen.blueprint).map((id) => ({ blueprint: id, layout: OWN_PAGE }));
  return build(said, current, [chosen, ...pages, { blueprint: chosen.blueprint, layout: OWN_PAGE }, ...others], count);
}
