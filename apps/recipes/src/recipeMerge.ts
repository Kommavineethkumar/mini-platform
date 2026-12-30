// Three-way merge when a teammate shares a newer version of a recipe the person has a locally edited copy of.
//
// When a common ancestor (`base`) is stored on the copy's TeamLink, independent edits on both sides merge cleanly:
// local edits stay intact while upstream additions/changes flow in. Overlapping edits on the same field, input,
// prompt region, or step become explicit conflicts that default to keeping the person's own version ("mine"), so
// local edits are never silently overwritten.
//
// Pure: no DOM, no storage, no network.
import {
  type Mode,
  type Recipe,
  type RecipeInput,
  type RecipeStep,
  type ScheduleForm,
  MODE_INFO,
  OWN_THINGS,
  describeSchedule,
  stepName,
  validateRecipe,
} from "./core";
import { isQuestion } from "./question";
import { cleanScheduleForFile } from "./recipeFile";
import { GONE } from "./stepWords";

export type ConflictChoice = "mine" | "theirs";

export interface MergeConflict {
  /** Stable identifier for resolving this conflict ("title", "prompt", "input:q", "step:0", etc.). */
  id: string;
  /** Plain human label for the conflicting part. */
  label: string;
  /** Plain summary of the local version. */
  mine: string;
  /** Plain summary of the upstream version. */
  theirs: string;
  /** Active choice (defaults to "mine" so local edits are never silently overwritten). */
  choice: ConflictChoice;
}

export interface RecipeMerge {
  /** Valid merged recipe keeping local `id` and `createdAt`. */
  recipe: Recipe;
  /** Plain labels of local edits preserved alongside upstream changes. */
  keptLocal: string[];
  /** Plain labels of upstream changes automatically applied. */
  tookUpstream: string[];
  /** Conflicting fields where both sides changed the same part differently. */
  conflicts: MergeConflict[];
  /** Whether a common ancestor (`base`) was available for 3-way merge. */
  hasBase: boolean;
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v === "object" && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const val = (v as Record<string, unknown>)[k];
      if (val !== undefined) out[k] = canonical(val);
    }
    return out;
  }
  return v;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const pushUnique = (list: string[], item: string) => { if (!list.includes(item)) list.push(item); };

const shortText = (s: string, max = 90): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  if (!flat) return "Empty";
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const summarizeInput = (i?: RecipeInput): string => {
  if (!i) return "Removed";
  return [
    i.label,
    i.type,
    i.required ? "required" : "optional",
    i.default && !OWN_THINGS.has(i.type) ? `default “${shortText(i.default, 30)}”` : "",
    i.options?.length ? `choices: ${i.options.join(", ")}` : "",
  ].filter(Boolean).join(" · ");
};

const summarizeStep = (s?: RecipeStep): string => {
  if (!s) return "Removed";
  const parts = [stepName(s)];
  if (s.ask) parts.push("asks first");
  if (s.onFail === "retry") parts.push("retries");
  if (s.onFail === "carry") parts.push("continues on error");
  const keys = isObj(s.input) ? Object.entries(s.input).filter(([, v]) => v !== "" && v !== undefined && v !== null) : [];
  if (keys.length) parts.push(keys.map(([k, v]) => `${k}=${shortText(typeof v === "string" ? v : JSON.stringify(v), 28)}`).join(", "));
  return shortText(parts.join(" · "), 120);
};

const summarizeSchedule = (s?: ScheduleForm): string => (s ? describeSchedule(s) : "None");

const normalizeInput = (i: RecipeInput): RecipeInput => {
  const copy: RecipeInput = { ...i };
  if (OWN_THINGS.has(copy.type)) delete copy.default;
  return copy;
};

const carryOwnDefault = (merged: RecipeInput, local?: RecipeInput): RecipeInput => {
  if (local && OWN_THINGS.has(merged.type) && local.type === merged.type && local.default) {
    return { ...merged, default: local.default };
  }
  return merged;
};

// ---------------------------------------------------------------- 3-way line merge for prompt

interface LineEdit { start: number; end: number; lines: string[] }

/** Computes minimal base-indexed edit hunks from `base` lines to `target` lines via LCS. */
function diffLines(base: readonly string[], target: readonly string[]): LineEdit[] {
  const n = base.length, m = target.length;
  // DP table for LCS length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = base[i] === target[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  // Extract matching pairs (bi, ti)
  const matches: [number, number][] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (base[i] === target[j]) { matches.push([i, j]); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  matches.push([n, m]);
  const edits: LineEdit[] = [];
  let bi = 0, ti = 0;
  for (const [mb, mt] of matches) {
    if (bi < mb || ti < mt) edits.push({ start: bi, end: mb, lines: target.slice(ti, mt) });
    bi = mb + 1;
    ti = mt + 1;
  }
  return edits;
}

function overlaps(a: LineEdit, b: LineEdit): boolean {
  if (a.start === a.end && b.start === b.end) return a.start === b.start;
  if (a.start === a.end) return a.start >= b.start && a.start <= b.end;
  if (b.start === b.end) return b.start >= a.start && b.start <= a.end;
  return a.start < b.end && b.start < a.end;
}

/** Auto-merges non-overlapping line edits in a prompt; returns null on overlapping conflicting edits. */
export function mergeText3Way(base: string, local: string, upstream: string): string | null {
  if (local === upstream) return upstream;
  if (local === base) return upstream;
  if (upstream === base) return local;
  const bLines = base === "" ? [] : base.split("\n");
  const lLines = local === "" ? [] : local.split("\n");
  const uLines = upstream === "" ? [] : upstream.split("\n");
  // Limit DP work for very long prompts
  if (bLines.length * Math.max(lLines.length, uLines.length) > 250_000) return null;
  const lEdits = diffLines(bLines, lLines);
  const uEdits = diffLines(bLines, uLines);
  const out: string[] = [];
  let bi = 0, li = 0, ui = 0;
  while (li < lEdits.length || ui < uEdits.length) {
    const le = lEdits[li];
    const ue = uEdits[ui];
    if (le && ue && overlaps(le, ue)) {
      if (le.start === ue.start && le.end === ue.end && same(le.lines, ue.lines)) {
        out.push(...bLines.slice(bi, le.start), ...le.lines);
        bi = le.end;
        li++;
        ui++;
        continue;
      }
      return null;
    }
    const pickLocal = le && (!ue || le.start < ue.start || (le.start === ue.start && le.end <= ue.end));
    const e = pickLocal ? le! : ue!;
    out.push(...bLines.slice(bi, e.start), ...e.lines);
    bi = e.end;
    if (pickLocal) li++; else ui++;
  }
  out.push(...bLines.slice(bi));
  return out.join("\n");
}

// ---------------------------------------------------------------- 3-way step alignment & merge

function matchBaseSteps(base: readonly RecipeStep[], target: readonly RecipeStep[]): Map<number, number> {
  const matched = new Map<number, number>();
  const usedTarget = new Set<number>();
  // Pass 1: exact matches in order
  let lastT = -1;
  for (let b = 0; b < base.length; b++) {
    const t = target.findIndex((s, idx) => idx > lastT && !usedTarget.has(idx) && same(s, base[b]));
    if (t !== -1) { matched.set(b, t); usedTarget.add(t); lastT = t; }
  }
  // Pass 2: same action + label
  for (let b = 0; b < base.length; b++) {
    if (matched.has(b)) continue;
    const prevT = [...matched.entries()].filter(([kb]) => kb < b).map(([, kt]) => kt).at(-1) ?? -1;
    const nextT = [...matched.entries()].filter(([kb]) => kb > b).map(([, kt]) => kt)[0] ?? target.length;
    const t = target.findIndex((s, idx) => idx > prevT && idx < nextT && !usedTarget.has(idx) && s.action === base[b]!.action && (s.label ?? "") === (base[b]!.label ?? ""));
    if (t !== -1) { matched.set(b, t); usedTarget.add(t); }
  }
  // Pass 3: same action
  for (let b = 0; b < base.length; b++) {
    if (matched.has(b)) continue;
    const prevT = [...matched.entries()].filter(([kb]) => kb < b).map(([, kt]) => kt).at(-1) ?? -1;
    const nextT = [...matched.entries()].filter(([kb]) => kb > b).map(([, kt]) => kt)[0] ?? target.length;
    const t = target.findIndex((s, idx) => idx > prevT && idx < nextT && !usedTarget.has(idx) && s.action === base[b]!.action);
    if (t !== -1) { matched.set(b, t); usedTarget.add(t); }
  }
  return matched;
}

/** Merges disjoint property/input-key edits on a single step; returns null on conflict. */
function mergeStep3Way(base: RecipeStep, local: RecipeStep, upstream: RecipeStep): { step: RecipeStep; kept: boolean; took: boolean } | null {
  if (same(local, upstream)) return { step: upstream, kept: false, took: !same(base, upstream) };
  if (same(base, local)) return { step: upstream, kept: false, took: true };
  if (same(base, upstream)) return { step: local, kept: true, took: false };
  if (local.action !== upstream.action) {
    if (local.action === base.action) return null; // upstream changed action while local edited step
    if (upstream.action === base.action) return null; // local changed action while upstream edited step
    return null;
  }
  let kept = false, took = false;
  const pickField = <K extends keyof RecipeStep>(k: K): { ok: true; value: RecipeStep[K] } | { ok: false } => {
    const bv = base[k], lv = local[k], uv = upstream[k];
    if (same(lv, uv)) return { ok: true, value: uv };
    if (same(bv, lv)) { took = true; return { ok: true, value: uv }; }
    if (same(bv, uv)) { kept = true; return { ok: true, value: lv }; }
    return { ok: false };
  };
  const label = pickField("label");
  const ask = pickField("ask");
  const onFail = pickField("onFail");
  const each = pickField("each");
  const when = pickField("when");
  if (!label.ok || !ask.ok || !onFail.ok || !each.ok || !when.ok) return null;

  // Merge step.input top-level keys independently
  let input: Record<string, unknown> | undefined;
  if (same(local.input, upstream.input)) {
    input = upstream.input;
  } else if (same(base.input, local.input)) {
    input = upstream.input;
    took = true;
  } else if (same(base.input, upstream.input)) {
    input = local.input;
    kept = true;
  } else {
    const bIn = isObj(base.input) ? base.input : {};
    const lIn = isObj(local.input) ? local.input : {};
    const uIn = isObj(upstream.input) ? upstream.input : {};
    const mergedIn: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(bIn), ...Object.keys(lIn), ...Object.keys(uIn)])) {
      const bv = bIn[key], lv = lIn[key], uv = uIn[key];
      if (same(lv, uv)) {
        if (uv !== undefined) mergedIn[key] = uv;
      } else if (same(bv, lv)) {
        took = true;
        if (uv !== undefined) mergedIn[key] = uv;
      } else if (same(bv, uv)) {
        kept = true;
        if (lv !== undefined) mergedIn[key] = lv;
      } else {
        return null;
      }
    }
    input = Object.keys(mergedIn).length ? mergedIn : undefined;
  }

  const out: RecipeStep = {
    action: upstream.action,
    ...(label.value !== undefined ? { label: label.value } : {}),
    ...(input !== undefined ? { input } : {}),
    ...(ask.value !== undefined ? { ask: ask.value } : {}),
    ...(onFail.value !== undefined ? { onFail: onFail.value } : {}),
    ...(each.value !== undefined ? { each: each.value } : {}),
    ...(when.value !== undefined ? { when: when.value } : {}),
  };
  return { step: out, kept, took };
}

function mergeStringSet(base: readonly string[] | undefined, local: readonly string[], upstream: readonly string[]): string[] {
  if (!base) return [...new Set([...upstream, ...local])];
  const bSet = new Set(base);
  const lSet = new Set(local);
  const uSet = new Set(upstream);
  const out = new Set<string>();
  for (const x of new Set([...base, ...upstream, ...local])) {
    const inB = bSet.has(x), inL = lSet.has(x), inU = uSet.has(x);
    if (inL && inU) out.add(x);
    else if (!inB && (inL || inU)) out.add(x); // added on one side
    // removed on one side while unchanged on the other -> omit
  }
  return [...out];
}

// ---------------------------------------------------------------- what a step uses of another one

// A step uses another one's result by its place (`{{steps.0.output.text}}`), and the places of the two versions are not the same
// once one of them has a step more. So for the merge every step has a name: `b0` for the one of the common version, wherever it
// stands now, `l2` and `u2` for one that only the person's or the teammate's has. In the end each name is the place it came to.
const textsIn = (v: unknown, to: (text: string) => string): unknown =>
  typeof v === "string" ? to(v) : Array.isArray(v) ? v.map((x) => textsIn(x, to)) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, textsIn(x, to)])) : v;
const renamed = (text: string, to: (step: string) => string | undefined): string =>
  text.replace(/(\{\{\s*steps\.)([blu]?\d+)(?=[.\s}])/g, (all, head: string, step: string) => { const now = to(step); return now === undefined ? all : `${head}${now}`; });
/** One version with names in place of places, and which step each of its new ones was, for the words of a question about it. */
function named(r: Recipe, name: (at: number) => string, was: Map<RecipeStep, RecipeStep>): Recipe {
  const to = (text: string) => renamed(text, (n) => (r.steps[Number(n)] ? name(Number(n)) : undefined));
  return { ...r, prompt: to(r.prompt), steps: r.steps.map((s) => { const now = textsIn(s, to) as RecipeStep; was.set(now, s); return now; }) };
}

// ---------------------------------------------------------------- main merge

/**
 * Three-way merges `upstream` into `local` using `base` (the version `local` originally came from).
 * When `base` is absent (legacy copies saved before 3-way tracking), differing fields surface as explicit
 * conflicts defaulting to `"mine"` so local edits are never silently overwritten.
 */
export function mergeUpstreamRecipe(
  baseAsIs: Recipe | undefined,
  localAsIs: Recipe,
  upstreamAsIs: Recipe,
  choices: Readonly<Record<string, ConflictChoice>> = {},
): RecipeMerge {
  // Without the common version nothing says which step is which, and the steps are taken whole.
  const b2l = baseAsIs ? matchBaseSteps(baseAsIs.steps, localAsIs.steps) : new Map<number, number>(), b2u = baseAsIs ? matchBaseSteps(baseAsIs.steps, upstreamAsIs.steps) : new Map<number, number>();
  const lToB = new Map([...b2l].map(([b, l]) => [l, b] as const)), uToB = new Map([...b2u].map(([b, u]) => [u, b] as const));
  const sameSteps = same(localAsIs.steps, upstreamAsIs.steps);
  const nameU = (i: number) => (uToB.has(i) ? `b${uToB.get(i)}` : `u${i}`), nameL = (i: number) => (sameSteps ? nameU(i) : lToB.has(i) ? `b${lToB.get(i)}` : `l${i}`);
  const was = new Map<RecipeStep, RecipeStep>();
  const base = baseAsIs && named(baseAsIs, (i) => `b${i}`, was), local = baseAsIs ? named(localAsIs, nameL, was) : localAsIs, upstream = baseAsIs ? named(upstreamAsIs, nameU, was) : upstreamAsIs;
  const names = new Map<RecipeStep, string>([...upstream.steps.map((s, i) => [s, nameU(i)] as const), ...local.steps.map((s, i) => [s, nameL(i)] as const)]);
  const inWords = (s: RecipeStep) => summarizeStep(was.get(s) ?? s);
  const keptLocal: string[] = [];
  const tookUpstream: string[] = [];
  const conflicts: MergeConflict[] = [];
  const hasBase = base !== undefined;

  const choose = (id: string, label: string, mine: string, theirs: string): ConflictChoice => {
    const choice: ConflictChoice = choices[id] === "theirs" ? "theirs" : "mine";
    conflicts.push({ id, label, mine, theirs, choice });
    return choice;
  };

  const mergeScalar = <T,>(
    id: string,
    label: string,
    bv: T | undefined,
    lv: T,
    uv: T,
    describe: (v: T) => string,
  ): T => {
    if (same(lv, uv)) return uv;
    if (!hasBase) {
      return choose(id, label, describe(lv), describe(uv)) === "theirs" ? uv : lv;
    }
    const lChanged = !same(bv, lv);
    const uChanged = !same(bv, uv);
    if (!lChanged && uChanged) { pushUnique(tookUpstream, label); return uv; }
    if (lChanged && !uChanged) { pushUnique(keptLocal, label); return lv; }
    return choose(id, label, describe(lv), describe(uv)) === "theirs" ? uv : lv;
  };

  const title = mergeScalar("title", "Name", base?.title, local.title, upstream.title, (v) => shortText(v));
  const description = mergeScalar("description", "Description", base?.description, local.description, upstream.description, (v) => shortText(v));
  const icon = mergeScalar("icon", "Icon", base?.icon, local.icon, upstream.icon, (v) => v);
  const category = mergeScalar("category", "Category", base?.category, local.category, upstream.category, (v) => v);

  // Mode: shared recipes downgrade "full" to "ask", so keep local "full" unless upstream restricted mode (e.g. to "read").
  let mode: Mode;
  if (local.mode === upstream.mode) {
    mode = upstream.mode;
  } else if (local.mode === "full" && upstream.mode === "ask" && (!hasBase || base.mode === "ask" || base.mode === "full")) {
    mode = "full";
    pushUnique(keptLocal, "Mode");
  } else {
    mode = mergeScalar("mode", "Mode", base?.mode, local.mode, upstream.mode, (m) => MODE_INFO[m].label);
  }

  // Suggested schedule: compare portable schedule (ignoring local personal timeZone).
  const baseSched = cleanScheduleForFile(base?.suggested);
  const localSchedPortable = cleanScheduleForFile(local.suggested);
  const upSched = cleanScheduleForFile(upstream.suggested);
  let suggested: ScheduleForm | undefined;
  if (same(localSchedPortable, upSched)) {
    suggested = local.suggested ?? upSched;
  } else if (!hasBase) {
    suggested = choose("suggested", "Suggested schedule", summarizeSchedule(local.suggested), summarizeSchedule(upSched)) === "theirs" ? upSched : local.suggested;
  } else {
    const lChanged = !same(baseSched, localSchedPortable);
    const uChanged = !same(baseSched, upSched);
    if (!lChanged && uChanged) { pushUnique(tookUpstream, "Suggested schedule"); suggested = upSched; }
    else if (lChanged && !uChanged) { pushUnique(keptLocal, "Suggested schedule"); suggested = local.suggested; }
    else suggested = choose("suggested", "Suggested schedule", summarizeSchedule(local.suggested), summarizeSchedule(upSched)) === "theirs" ? upSched : local.suggested;
  }

  // Prompt: 3-way line merge when base is present.
  let prompt: string;
  if (local.prompt === upstream.prompt) {
    prompt = upstream.prompt;
  } else if (!hasBase) {
    prompt = choose("prompt", "What the agent is asked", shortText(localAsIs.prompt, 120), shortText(upstreamAsIs.prompt, 120)) === "theirs" ? upstream.prompt : local.prompt;
  } else if (local.prompt === base.prompt) {
    pushUnique(tookUpstream, "What the agent is asked");
    prompt = upstream.prompt;
  } else if (upstream.prompt === base.prompt) {
    pushUnique(keptLocal, "What the agent is asked");
    prompt = local.prompt;
  } else {
    const mergedText = mergeText3Way(base.prompt, local.prompt, upstream.prompt);
    if (mergedText !== null) {
      pushUnique(keptLocal, "What the agent is asked");
      pushUnique(tookUpstream, "What the agent is asked");
      prompt = mergedText;
    } else {
      prompt = choose("prompt", "What the agent is asked", shortText(localAsIs.prompt, 120), shortText(upstreamAsIs.prompt, 120)) === "theirs" ? upstream.prompt : local.prompt;
    }
  }

  // Inputs: keyed by name, preserving local OWN_THINGS defaults.
  const bInputs = new Map((base?.inputs ?? []).map((i) => [i.name, i] as const));
  const lInputs = new Map(local.inputs.map((i) => [i.name, i] as const));
  const uInputs = new Map(upstream.inputs.map((i) => [i.name, i] as const));
  const inputOrder: string[] = [];
  for (const i of upstream.inputs) if (!inputOrder.includes(i.name)) inputOrder.push(i.name);
  for (const i of local.inputs) if (!inputOrder.includes(i.name)) inputOrder.push(i.name);

  const inputs: RecipeInput[] = [];
  for (const name of inputOrder) {
    const b = bInputs.get(name), l = lInputs.get(name), u = uInputs.get(name);
    const nb = b ? normalizeInput(b) : undefined;
    const nl = l ? normalizeInput(l) : undefined;
    const nu = u ? normalizeInput(u) : undefined;
    const label = `Input “${(l ?? u ?? b)?.label || name}”`;
    if (nl && nu && same(nl, nu)) {
      inputs.push(carryOwnDefault(u!, l));
      continue;
    }
    if (!hasBase) {
      const pick = choose(`input:${name}`, label, summarizeInput(l), summarizeInput(u));
      const chosen = pick === "theirs" ? u : l;
      if (chosen) inputs.push(carryOwnDefault(chosen, l));
      continue;
    }
    if (nb && nl && nu) {
      const lChanged = !same(nb, nl), uChanged = !same(nb, nu);
      if (!lChanged && uChanged) { pushUnique(tookUpstream, label); inputs.push(carryOwnDefault(u!, l)); }
      else if (lChanged && !uChanged) { pushUnique(keptLocal, label); inputs.push(l!); }
      else {
        const pick = choose(`input:${name}`, label, summarizeInput(l), summarizeInput(u));
        inputs.push(pick === "theirs" ? carryOwnDefault(u!, l) : l!);
      }
    } else if (nb && nl && !nu) {
      if (same(nb, nl)) { pushUnique(tookUpstream, `${label} removed`); }
      else if (choose(`input:${name}`, label, `Keep edited (${summarizeInput(l)})`, "Remove it") === "mine") inputs.push(l!);
    } else if (nb && !nl && nu) {
      if (same(nb, nu)) { pushUnique(keptLocal, `${label} removed`); }
      else if (choose(`input:${name}`, label, "Keep removed", `Restore (${summarizeInput(u)})`) === "theirs") inputs.push(u!);
    } else if (!nb && nl && !nu) {
      pushUnique(keptLocal, label);
      inputs.push(l!);
    } else if (!nb && !nl && nu) {
      pushUnique(tookUpstream, label);
      inputs.push(u!);
    } else if (!nb && nl && nu) {
      const pick = choose(`input:${name}`, label, summarizeInput(l), summarizeInput(u));
      inputs.push(pick === "theirs" ? carryOwnDefault(u!, l) : l!);
    }
  }

  // Steps: 3-way alignment against base.steps.
  let steps: RecipeStep[];
  /** A step both sides added: the name one of them has for it, and the one it is kept by. */
  const alias = new Map<string, string>();
  if (same(local.steps, upstream.steps)) {
    steps = upstream.steps;
  } else if (hasBase && same(base.steps, local.steps)) {
    pushUnique(tookUpstream, "Steps");
    steps = upstream.steps;
  } else if (hasBase && same(base.steps, upstream.steps)) {
    pushUnique(keptLocal, "Steps");
    steps = local.steps;
  } else if (!hasBase) {
    const pick = choose("steps", "Steps", local.steps.map(inWords).join(" → ") || "No steps", upstream.steps.map(inWords).join(" → ") || "No steps");
    steps = pick === "theirs" ? upstream.steps : local.steps;
  } else {
    const before = { kept: [...keptLocal], took: [...tookUpstream], conflicts: [...conflicts] };
    const matchedLocal = new Set(b2l.values());
    const matchedUp = new Set(b2u.values());

    // Bucket inserted steps by the gap before base index `g` (g = base.steps.length means appended at end).
    const localGaps: RecipeStep[][] = Array.from({ length: base.steps.length + 1 }, () => []);
    const upGaps: RecipeStep[][] = Array.from({ length: base.steps.length + 1 }, () => []);
    for (let li = 0; li < local.steps.length; li++) {
      if (matchedLocal.has(li)) continue;
      let gap = base.steps.length;
      for (let k = li + 1; k < local.steps.length; k++) if (lToB.has(k)) { gap = lToB.get(k)!; break; }
      localGaps[gap]!.push(local.steps[li]!);
    }
    for (let ui = 0; ui < upstream.steps.length; ui++) {
      if (matchedUp.has(ui)) continue;
      let gap = base.steps.length;
      for (let k = ui + 1; k < upstream.steps.length; k++) if (uToB.has(k)) { gap = uToB.get(k)!; break; }
      upGaps[gap]!.push(upstream.steps[ui]!);
    }

    const assembled: RecipeStep[] = [];
    const emitGap = (g: number) => {
      const lg = localGaps[g]!;
      const ug = upGaps[g]!;
      if (!lg.length && !ug.length) return;
      if (same(lg, ug)) { lg.forEach((s, i) => { alias.set(names.get(s) ?? "", names.get(ug[i]!) ?? ""); }); assembled.push(...ug); return; }
      if (lg.length && !ug.length) { pushUnique(keptLocal, lg.length === 1 ? `Added step “${stepName(lg[0]!)}”` : `Added ${lg.length} steps`); assembled.push(...lg); return; }
      if (!lg.length && ug.length) { pushUnique(tookUpstream, ug.length === 1 ? `Added step “${stepName(ug[0]!)}”` : `Added ${ug.length} steps`); assembled.push(...ug); return; }
      const pick = choose(`steps:gap:${g}`, "Added steps", lg.map(inWords).join(" → "), ug.map(inWords).join(" → "));
      assembled.push(...(pick === "theirs" ? ug : lg));
    };

    for (let bi = 0; bi < base.steps.length; bi++) {
      emitGap(bi);
      const bStep = base.steps[bi]!;
      const li = b2l.get(bi);
      const ui = b2u.get(bi);
      const lStep = li !== undefined ? local.steps[li] : undefined;
      const uStep = ui !== undefined ? upstream.steps[ui] : undefined;
      const stepLabel = `Step ${bi + 1} (“${stepName(lStep ?? uStep ?? bStep)}”)`;
      if (!lStep && !uStep) continue;
      if (lStep && !uStep) {
        if (same(bStep, lStep)) { pushUnique(tookUpstream, `${stepLabel} removed`); }
        else if (choose(`step:${bi}`, stepLabel, `Keep edited (${inWords(lStep)})`, "Remove it") === "mine") assembled.push(lStep);
      } else if (!lStep && uStep) {
        if (same(bStep, uStep)) { pushUnique(keptLocal, `${stepLabel} removed`); }
        else if (choose(`step:${bi}`, stepLabel, "Keep removed", `Restore (${inWords(uStep)})`) === "theirs") assembled.push(uStep);
      } else if (lStep && uStep) {
        const merged = mergeStep3Way(bStep, lStep, uStep);
        if (merged) {
          if (merged.kept) pushUnique(keptLocal, stepLabel);
          if (merged.took) pushUnique(tookUpstream, stepLabel);
          names.set(merged.step, `b${bi}`);
          assembled.push(merged.step);
        } else {
          const pick = choose(`step:${bi}`, stepLabel, inWords(lStep), inWords(uStep));
          assembled.push(pick === "theirs" ? uStep : lStep);
        }
      }
    }
    emitGap(base.steps.length);

    const there = new Set(assembled.map((s) => names.get(s)));
    let lost = false;
    textsIn(assembled, (text) => renamed(text, (n) => { if (!/^\d/.test(n) && !there.has(alias.get(n) ?? n)) lost = true; return undefined; }));
    if (lost) {
      // One side goes on using a step the other took out. Put together they would run with nothing there, so it is one or the other.
      keptLocal.splice(0, keptLocal.length, ...before.kept); tookUpstream.splice(0, tookUpstream.length, ...before.took); conflicts.splice(0, conflicts.length, ...before.conflicts);
      const pick = choose("steps", "Steps", local.steps.map(inWords).join(" → ") || "No steps", upstream.steps.map(inWords).join(" → ") || "No steps");
      steps = pick === "theirs" ? upstream.steps : local.steps;
    } else if (assembled.length > 10) {
      const pick = choose("steps:limit", "Steps (more than 10 when combined)", `${local.steps.length} steps`, `${upstream.steps.length} steps`);
      steps = pick === "theirs" ? upstream.steps : local.steps;
    } else {
      steps = assembled;
    }
  }
  const places = new Map(steps.map((s, i) => [names.get(s) ?? "", String(i)] as const));
  const placed = (text: string) => renamed(text, (n) => (/^\d/.test(n) ? undefined : places.get(alias.get(n) ?? n) ?? GONE));
  if (hasBase) steps = textsIn(steps, placed) as RecipeStep[];

  // Actions & apps: merge declared sets and always include every surviving step's action.
  const mergedActions = new Set(mergeStringSet(base?.actions, local.actions, upstream.actions));
  for (const s of steps) {
    if (!isQuestion(s) && s.action) mergedActions.add(s.action);
  }
  const mergedApps = mergeStringSet(base?.apps, local.apps, upstream.apps);

  const recipe = validateRecipe({
    id: local.id,
    title,
    description,
    icon,
    category,
    mode,
    inputs,
    steps,
    prompt: hasBase ? placed(prompt) : prompt,
    apps: mergedApps,
    actions: [...mergedActions],
    ...(suggested ? { suggested } : {}),
    ...(local.createdAt !== undefined ? { createdAt: local.createdAt } : {}),
    ...(local.updatedAt !== undefined ? { updatedAt: local.updatedAt } : {}),
  });

  return { recipe, keptLocal, tookUpstream, conflicts, hasBase };
}
