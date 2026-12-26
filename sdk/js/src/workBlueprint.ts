// Pure validator and mappers for the shared `WorkBlueprint` cross-app contract (`@mini/types/workBlueprint`).
// Untrusted input from another app or agent is validated strictly: unknown keys are dropped, control characters
// are stripped, lengths and list sizes are bounded, and malformed entries are dropped without throwing.
import {
  WORK_BLUEPRINT_LIMITS,
  WORK_BLUEPRINT_V,
  type BlueprintControl,
  type BlueprintSetupDraft,
  type BlueprintSource,
  type BlueprintStage,
  type WorkBlueprint,
} from "@mini/types";

const SOURCES: ReadonlySet<string> = new Set<BlueprintSource>(["canvas", "creative", "builder", "agent"]);
const KIT_ID = /^[a-z0-9][a-z0-9._-]{0,39}$/;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters from untrusted text
const cleanLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const readLine = (v: unknown, max: number): string => (typeof v === "string" ? cut(cleanLine(v), max) : "");

function readStages(raw: unknown): BlueprintStage[] {
  if (!Array.isArray(raw)) return [];
  const out: BlueprintStage[] = [];
  for (const entry of raw) {
    if (out.length >= WORK_BLUEPRINT_LIMITS.stages) break;
    const r = rec(entry);
    if (!r) continue;
    const label = readLine(r.label, WORK_BLUEPRINT_LIMITS.stageLabel);
    if (!label) continue;
    const about = readLine(r.about, WORK_BLUEPRINT_LIMITS.stageAbout);
    const stop = r.stop === true;
    out.push({ label, ...(about ? { about } : {}), ...(stop ? { stop: true } : {}) });
  }
  return out;
}

function readControls(raw: unknown): BlueprintControl[] {
  if (!Array.isArray(raw)) return [];
  const out: BlueprintControl[] = [];
  for (const entry of raw) {
    if (out.length >= WORK_BLUEPRINT_LIMITS.controls) break;
    const r = rec(entry);
    if (!r) continue;
    const label = readLine(r.label, WORK_BLUEPRINT_LIMITS.controlLabel);
    if (!label) continue;
    const about = readLine(r.about, WORK_BLUEPRINT_LIMITS.controlAbout);
    if (r.kind === "choice" && Array.isArray(r.options)) {
      const seen = new Set<string>();
      const options: string[] = [];
      for (const opt of r.options) {
        if (options.length >= WORK_BLUEPRINT_LIMITS.options) break;
        const clean = readLine(opt, WORK_BLUEPRINT_LIMITS.option);
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        options.push(clean);
      }
      if (options.length < 2) continue;
      const rawStart = readLine(r.start, WORK_BLUEPRINT_LIMITS.option);
      const start = rawStart && options.includes(rawStart) ? rawStart : undefined;
      out.push({ label, kind: "choice", options, ...(start ? { start } : {}), ...(about ? { about } : {}) });
      continue;
    }
    if (r.kind === "toggle") {
      const start = typeof r.start === "boolean" ? r.start : undefined;
      out.push({ label, kind: "toggle", ...(start !== undefined ? { start } : {}), ...(about ? { about } : {}) });
    }
  }
  return out;
}

function readStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const text = readLine(item, maxLen);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/**
 * Strictly validate an untrusted value as a `WorkBlueprint`. Returns `null` when absent, malformed,
 * or missing required `v: 1`, `source`, or `title`. Drops unknown keys and invalid nested entries
 * rather than throwing.
 */
export function readWorkBlueprint(raw: unknown): WorkBlueprint | null {
  const r = rec(raw);
  if (!r || r.v !== WORK_BLUEPRINT_V) return null;
  if (typeof r.source !== "string" || !SOURCES.has(r.source)) return null;
  const title = readLine(r.title, WORK_BLUEPRINT_LIMITS.title);
  if (!title) return null;

  const summary = readLine(r.summary, WORK_BLUEPRINT_LIMITS.summary);
  const stages = readStages(r.stages);
  const controls = readControls(r.controls);
  const decisions = readStringList(r.decisions, WORK_BLUEPRINT_LIMITS.decisions, WORK_BLUEPRINT_LIMITS.item);
  const items = readStringList(r.items, WORK_BLUEPRINT_LIMITS.items, WORK_BLUEPRINT_LIMITS.item);
  const kitId =
    typeof r.kitId === "string" && r.kitId.length <= WORK_BLUEPRINT_LIMITS.kitId && KIT_ID.test(r.kitId)
      ? r.kitId
      : undefined;

  return {
    v: WORK_BLUEPRINT_V,
    source: r.source as BlueprintSource,
    title,
    ...(summary ? { summary } : {}),
    ...(stages.length ? { stages } : {}),
    ...(controls.length ? { controls } : {}),
    ...(decisions.length ? { decisions } : {}),
    ...(items.length ? { items } : {}),
    ...(kitId ? { kitId } : {}),
  };
}

/**
 * Map a validated `WorkBlueprint` into Builder's Agent setup draft shape (`name`, `about`, `method`,
 * `stages`, `controls`, optional `kitId`). Guarantees at least 2 stages so it can open directly in
 * Builder's `AgentSetupMaker` or `builder.setup.create.v1`.
 */
export function blueprintToSetupInput(bp: WorkBlueprint): BlueprintSetupDraft {
  const name = cut(cleanLine(bp.title), 40) || "Workflow setup";
  const about =
    cut(cleanLine(bp.summary ?? ""), 160) ||
    (bp.decisions?.[0] ? cut(cleanLine(bp.decisions[0]), 160) : `Workflow from ${name}`);

  let stages = (bp.stages ?? []).slice(0, 8).map((s) => ({
    label: cut(cleanLine(s.label), 28) || "Stage",
    ...(s.about ? { about: cut(cleanLine(s.about), 100) } : {}),
  }));

  if (stages.length < 2) {
    const first = stages[0];
    stages = first
      ? [
          first,
          { label: "Build", ...(bp.decisions?.[0] ? { about: cut(cleanLine(bp.decisions[0]), 100) } : {}) },
          { label: "Check", about: "Verify the outcome before wrapping up" },
        ]
      : [
          { label: "Understand", ...(bp.summary ? { about: cut(cleanLine(bp.summary), 100) } : {}) },
          { label: "Build", ...(bp.decisions?.[0] ? { about: cut(cleanLine(bp.decisions[0]), 100) } : {}) },
          { label: "Check", about: "Review the result before finishing" },
        ];
  }

  const controls: BlueprintSetupDraft["controls"] = (bp.controls ?? []).slice(0, 8).map((c) => {
    const label = cut(cleanLine(c.label), 40);
    const cAbout = c.about ? cut(cleanLine(c.about), 120) : undefined;
    if (c.kind === "choice") {
      const options = c.options.slice(0, 6).map((o) => cut(cleanLine(o), 24)).filter(Boolean);
      const safeOpts = options.length >= 2 ? options : ["Option A", "Option B"];
      const start = c.start && safeOpts.includes(c.start) ? c.start : (safeOpts[0] ?? "Option A");
      return { label, ...(cAbout ? { about: cAbout } : {}), shape: "steps", options: safeOpts, start };
    }
    return { label, ...(cAbout ? { about: cAbout } : {}), shape: "switch", start: Boolean(c.start) };
  });

  const methodLines: string[] = [];
  for (const s of bp.stages ?? []) {
    if (s.stop) methodLines.push(`Pause and check with the person before moving on from ${cleanLine(s.label)}.`);
  }
  for (const d of bp.decisions ?? []) {
    methodLines.push(`Keep: ${cleanLine(d)}.`);
  }
  for (const it of bp.items ?? []) {
    methodLines.push(`Cover: ${cleanLine(it)}.`);
  }
  const method = methodLines.join("\n").slice(0, 1200).trim() || `Follow each stage in order for ${name}.`;

  return {
    name,
    about,
    method,
    stages,
    controls,
    ...(bp.kitId ? { kitId: bp.kitId } : {}),
  };
}

/** Plain-English summary of a blueprint's contents, e.g. "4 stages · 2 controls" or "3 decisions · 2 items". */
export function blueprintSummary(bp: WorkBlueprint): string {
  const parts: string[] = [];
  const s = bp.stages?.length ?? 0;
  const c = bp.controls?.length ?? 0;
  const d = bp.decisions?.length ?? 0;
  const it = bp.items?.length ?? 0;
  if (s > 0) parts.push(`${s} ${s === 1 ? "stage" : "stages"}`);
  if (c > 0) parts.push(`${c} ${c === 1 ? "control" : "controls"}`);
  if (d > 0) parts.push(`${d} ${d === 1 ? "decision" : "decisions"}`);
  if (it > 0) parts.push(`${it} ${it === 1 ? "item" : "items"}`);
  return parts.join(" · ") || bp.title;
}
