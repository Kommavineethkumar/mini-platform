// The Agent's skills as palette rows (SRC-21, design hub command.html#flow=SRC-21). When the focused pane is the Agent,
// the palette asks that pane for the skills its "/" menu lists (`palette.skills`) and shows each as a row: its name, its
// one-line description and where it comes from. Choosing one asks the same pane to start it (`palette.skill {name}`),
// which puts `/name ` at the start of its message box, as picking it from "/" does. Nothing is sent: the person adds
// their words and presses Return there.
//
// Both are shell → app commands (CONTRACT § 5) the Agent answers with `mini.handle`; they are not catalog actions, so no
// agent and no other app can call them. The list never leaves the device and the model sees nothing new.
import type { PaletteItem } from "../../state/rank";
import { matches } from "../../state/crossSearch";
import { callFrame, frameById } from "../bridge";
import { OWN_GROUP_KEY, type PaletteGroup } from "./bar";
import { ANSWERS_GROUP_KEY } from "./barAnswers";
import { UNDO_GROUP_KEY } from "./barUndo";

export const SKILLS_COMMAND = "palette.skills";
export const SKILL_START_COMMAND = "palette.skill";
export const SKILLS_GROUP_KEY = "bar:skills";
export const SKILL_ROW_PREFIX = "skill:";
/** How long the palette waits for the pane's list; a pane that is slower just shows no skill rows. */
export const SKILLS_REPLY_MS = 1500;
/** With nothing typed, at most this many skills are listed; typing finds any of them. */
export const SKILLS_IDLE_CAP = 5;
export const SKILLS_TYPED_CAP = 8;
const MAX_SKILLS = 200;

/** One skill, as the Agent describes it. */
export interface PaneSkill { name: string; description: string; source: string }
/** What a skill row carries: the skill and the pane that listed it. */
export interface SkillRowData { skill: PaneSkill; itemId: string }

const line = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** The Agent's answer to `palette.skills`, tolerant of shape: `{skills: [{name, description?, source?}]}`. */
export function parseSkills(out: unknown): PaneSkill[] {
  const list = (out as { skills?: unknown } | null)?.skills;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const res: PaneSkill[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = line(r.name, 120);
    // A skill is invoked as `/name`: a name with a space could never be typed after "/".
    if (!name || /\s/.test(name) || seen.has(name)) continue;
    seen.add(name);
    res.push({ name, description: line(r.description, 200), source: line(r.source, 80) });
    if (res.length >= MAX_SKILLS) break;
  }
  return res;
}

/** The row's second line: the description, then where the skill comes from. */
export const skillSub = (s: PaneSkill): string => [s.description, s.source && `from ${s.source}`].filter(Boolean).join(" · ") || "Skill";

/** Rows for the skills `query` finds (all words in the name or description); with nothing typed, the first few. */
export function skillRows(skills: readonly PaneSkill[], query: string, itemId: string): PaletteItem[] {
  const q = query.trim().replace(/^\//, "");
  const found = q ? skills.filter((s) => matches(q, s.name, s.description)) : skills;
  // A name that starts with what was typed comes first.
  const first = q.toLowerCase().split(/\s+/)[0] ?? "";
  const sorted = q ? [...found.filter((s) => s.name.toLowerCase().startsWith(first)), ...found.filter((s) => !s.name.toLowerCase().startsWith(first))] : found;
  return sorted.slice(0, q ? SKILLS_TYPED_CAP : SKILLS_IDLE_CAP).map((skill) => ({
    id: `${SKILL_ROW_PREFIX}${skill.name}`, kind: "agent", title: `/${skill.name}`, sub: skillSub(skill), icon: "wand",
    keywords: ["skill"], data: { skill, itemId } satisfies SkillRowData,
  }));
}

/** Kinds that always lead (the calculation, quicklinks), and the rows that close the list (quick verbs, the ask, the web). */
const LEADING = new Set(["calc", "quicklink"]);
const TRAILING = new Set(["verb", "agent", "web"]);

/**
 * Where the skills group goes. With nothing typed, or when a skill's name starts with what was typed, it leads: after
 * the calculation and quicklinks, and after the pane's own commands, recent answers and undo when the bar lists them.
 * Otherwise it waits near the end, before the quick verbs and the ask, so a better match elsewhere stays first.
 */
export function placeSkills(groups: readonly PaletteGroup[], skills: PaletteGroup, query: string): PaletteGroup[] {
  const word = query.trim().replace(/^\//, "").toLowerCase().split(/\s+/)[0] ?? "";
  const strong = !word || skills.items.some((i) => i.title.slice(1).toLowerCase().startsWith(word));
  const at = (i: number) => [...groups.slice(0, i), skills, ...groups.slice(i)];
  if (strong) {
    const bar = groups.reduce((last, g, i) => (g.key === OWN_GROUP_KEY || g.key === ANSWERS_GROUP_KEY || g.key === UNDO_GROUP_KEY ? i : last), -1);
    if (bar >= 0) return at(bar + 1);
    const first = groups.findIndex((g) => !LEADING.has(g.kind));
    return first < 0 ? [...groups, skills] : at(first);
  }
  const tail = groups.findIndex((g) => TRAILING.has(g.kind) && !g.key);
  return tail < 0 ? [...groups, skills] : at(tail);
}

export const isSkillRow = (item: PaletteItem | undefined): item is PaletteItem & { data: SkillRowData } =>
  !!item && item.id.startsWith(SKILL_ROW_PREFIX) && !!(item.data as Partial<SkillRowData> | undefined)?.skill;

/** Ask the pane `itemId` for its skills. Empty when it is not ready, does not answer in time, or has none. */
export async function loadPaneSkills(itemId: string): Promise<PaneSkill[]> {
  const ctx = frameById(itemId);
  if (!ctx?.ready) return [];
  try {
    const reply = await callFrame(ctx, SKILLS_COMMAND, {}, SKILLS_REPLY_MS);
    return reply.error ? [] : parseSkills(reply.output);
  } catch {
    return [];
  }
}

/** Why a skill did not start, in the words the toast uses; null when it started. */
export type SkillStartResult = { ok: true } | { ok: false; message: string };

/** Ask the pane `itemId` to start the skill `name` in its message box, and give the keyboard back to that pane. */
export async function startPaneSkill(itemId: string, name: string): Promise<SkillStartResult> {
  const ctx = frameById(itemId);
  if (!ctx?.ready) return { ok: false, message: "The Agent is not ready yet. Try again in a moment." };
  try {
    const reply = await callFrame(ctx, SKILL_START_COMMAND, { name }, 4000);
    const out = reply.output as { ok?: unknown; reason?: unknown } | undefined;
    if (reply.error || out?.ok !== true) {
      const why = typeof out?.reason === "string" && out.reason ? out.reason.slice(0, 200) : reply.error?.message;
      return { ok: false, message: why || `The Agent could not start /${name}.` };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: `The Agent could not start /${name}.` };
  }
}
