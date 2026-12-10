// `builder.draft.create.v1`: a draft from one sentence, or from a name and a list of blocks. The draft is made exactly the way
// "Draft with Agent" makes one (`planFromPrompt`, then `applyPlan`), blocks go in the way the visual studio puts them in
// (`applyVisual`), and the answer says what was understood with the reading "From sentence to app" already makes (`readSentence`).
// Pure: no I/O and no clock. The worker keeps the draft (persist.ts `addDraft`). Nothing here installs, exports or publishes: a draft
// becomes an app only when a person presses Install in Builder and agrees to the install review (DECISIONS D31).
import { blueprint } from "./blueprints";
import { applyPlan, nsFromName, planFromPrompt, widgetTitlesFor, type Plan } from "./scaffold";
import { couldNotMake, readSentence } from "./sentenceApp";
import type { Draft } from "./types";
import { applyVisual, block, visualOf, type BlockKind, type VisualBlock } from "./visual";

export const DRAFT_CREATE = "builder.draft.create.v1";
/** The limits the manifest's input schema states. */
export const MAX_SENTENCE = 600;
export const MAX_NAME = 40;
export const MAX_BLOCKS = 12;
export const MAX_BLOCK_TEXT = 200;
/** The blocks a page is made of. The flow steps of a skill or a bot (Trigger, Condition, AI Step, Handoff) are not page blocks. */
export const PAGE_BLOCKS = ["Hero", "Card", "Metric", "Button", "Form", "List", "Chart"] as const satisfies readonly BlockKind[];
export type PageBlock = (typeof PAGE_BLOCKS)[number];

export interface DraftCreateInput {
  sentence?: string;
  name?: string;
  blocks?: { kind: PageBlock; text?: string }[];
}

export interface DraftCreateOutput {
  /** The draft's id in Builder (its project id), not the id of an installed app: nothing is installed. */
  draftId: string;
  name: string;
  /** The words Builder made something from, and what each made. */
  understood: { words: string; made: string[] }[];
  /** The words that asked for something Builder cannot make, each with the reason. */
  notMade: { words: string; reason: string }[];
}

/**
 * The sentence the shell opened Builder with, from a suggestion on the Dashboard (view params `{ prefill, source: "suggestion" }`).
 * It is put in the sentence box for the person to read and send: nothing is made from it here. Empty when there is none.
 */
export function sentencePrefill(params: unknown): string {
  if (!params || typeof params !== "object" || !("source" in params) || params.source !== "suggestion" || !("prefill" in params)) return "";
  return typeof params.prefill === "string" ? params.prefill.replace(/\s+/g, " ").trim().slice(0, MAX_SENTENCE) : "";
}

/** An input Builder cannot use. `code` is the contract's, so the caller is told which field to change. */
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function blocksOf(raw: unknown): VisualBlock[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw invalid("blocks must be a list.");
  if (raw.length > MAX_BLOCKS) throw invalid(`A draft takes at most ${MAX_BLOCKS} blocks.`);
  return raw.map((item: unknown, i): VisualBlock => {
    const kind = item && typeof item === "object" && "kind" in item ? item.kind : undefined;
    const known = PAGE_BLOCKS.find((k) => k === kind);
    if (!known) throw invalid(`Block ${i + 1} has no kind Builder knows. The kinds are ${PAGE_BLOCKS.join(", ")}.`);
    const said = item && typeof item === "object" && "text" in item && typeof item.text === "string" ? item.text.trim().slice(0, MAX_BLOCK_TEXT) : "";
    const made = block(known);
    return { ...made, id: `b${i + 1}`, text: said || made.text };
  });
}

/** The plan with the name the caller gave, and everything that follows from a name. */
function named(plan: Plan, name: string): Plan {
  if (!name || name === plan.name) return plan;
  return { ...plan, name, ns: nsFromName(name, blueprint(plan.blueprint).ns), widgetTitles: plan.surfaces.includes("widget") ? widgetTitlesFor(plan.blueprint, name) : {} };
}

/**
 * The draft an input asks for, and the answer about it. `projectId` is the id the draft is kept under. The same input and id
 * always give the same draft. Throws `invalid_input` when there is neither a sentence nor a name, or a block is not one of PAGE_BLOCKS.
 */
export function draftFromRequest(raw: unknown, projectId: string): { draft: Draft & { projectId: string }; output: DraftCreateOutput } {
  const input: Record<string, unknown> = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
  const sentence = clean(input.sentence, MAX_SENTENCE);
  const name = clean(input.name, MAX_NAME);
  const blocks = blocksOf(input.blocks);
  const words = sentence || name;
  if (!words) throw invalid("Give a sentence that describes the app, or a name and its blocks.");
  const plan = named(planFromPrompt(words), name);
  const made = applyPlan(plan, { publisherId: "", publisherName: "" });
  const draft = { ...(blocks.length ? applyVisual(made, { ...visualOf(made), blocks }) : made), projectId };
  const reading = readSentence(words, draft, plan);
  const label = new Map(reading.parts.map((p) => [p.id, p.detail ? `${p.label}: ${p.detail}` : p.label]));
  return {
    draft,
    output: {
      draftId: projectId,
      name: draft.name,
      understood: reading.phrases.filter((p) => p.parts.length > 0).map((p) => ({ words: p.text, made: p.parts.map((id) => label.get(id) ?? id) })),
      notMade: couldNotMake(reading).map((p) => ({ words: p.text, reason: p.missing ?? "Builder has no blueprint that makes this." })),
    },
  };
}
