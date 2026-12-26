// The Agent's skills as palette rows (SRC-21, design hub command.html#flow=SRC-21). When the focused pane is the Agent,
// the palette asks that pane for the skills its "/" menu lists (`palette.skills`) and shows each as a row: its name, its
// one-line description and where it comes from. Choosing one asks the same pane to start it (`palette.skill {name}`),
// which puts `/name ` at the start of its message box, as picking it from "/" does. Nothing is sent: the person adds
// their words and presses Return there. The one exception is a name typed in full: that row says "Press Return to run
// it" and the shell sends `run: true`, so the Agent starts the skill right away (it still fills the box when its own
// message box, a running task or a missing model would make that a surprise). Any open Agent view answers, not only a
// focused one. `palette.skills.browse` opens the Agent's Skills sheet.
//
// These are shell → app commands (CONTRACT § 5) the Agent answers with `mini.handle`; they are not catalog actions, so no
// agent and no other app can call them. The list never leaves the device and the model sees nothing new.
import { enterWord } from "@mini/kit";
import type { PaletteItem } from "../../state/rank";
import { matches } from "../../state/crossSearch";
import { callFrame, frameById } from "../bridge";
import { OWN_GROUP_KEY, type PaletteGroup } from "./bar";
import { ANSWERS_GROUP_KEY } from "./barAnswers";
import { UNDO_GROUP_KEY } from "./barUndo";

export const SKILLS_COMMAND = "palette.skills";
export const SKILL_START_COMMAND = "palette.skill";
export const BROWSE_SKILLS_COMMAND = "palette.skills.browse";
export const BROWSE_ROW_ID = "skills:browse";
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
export interface SkillRowData { skill: PaneSkill; itemId: string; run: boolean }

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

/** The row's second line: the description, then where the skill comes from; a row that runs on Return says so first. */
export const skillSub = (s: PaneSkill, run = false): string => {
  const about = [s.description, s.source && `from ${s.source}`].filter(Boolean).join(" · ");
  return run ? [`Press ${enterWord()} to run it`, about].filter(Boolean).join(" · ") : about || "Skill";
};

/** "draft-reply" as people read it: "Draft reply". */
export const skillTitle = (name: string): string => { const w = name.replace(/[-_:]+/g, " ").trim() || name; return w.charAt(0).toUpperCase() + w.slice(1); };

/** Rows for the skills `query` finds (all words in the name or description); with nothing typed, the first few. */
export function skillRows(skills: readonly PaneSkill[], query: string, itemId: string): PaletteItem[] {
  const q = query.trim().replace(/^\//, "");
  const found = q ? skills.filter((s) => matches(q, s.name, s.description)) : skills;
  // A name that starts with what was typed comes first.
  const first = q.toLowerCase().split(/\s+/)[0] ?? "";
  const sorted = q ? [...found.filter((s) => s.name.toLowerCase().startsWith(first)), ...found.filter((s) => !s.name.toLowerCase().startsWith(first))] : found;
  // The rule is what the person typed: exactly one skill's name (one optional "/", any case) runs it; anything more fills the box.
  const typed = query.trim().toLowerCase().replace(/^\//, "");
  return sorted.slice(0, q ? SKILLS_TYPED_CAP : SKILLS_IDLE_CAP).map((skill) => {
    const run = !!typed && skill.name.toLowerCase() === typed;
    return {
      id: `${SKILL_ROW_PREFIX}${skill.name}`, kind: "agent", title: query.trim().startsWith("/") ? `/${skill.name}` : skillTitle(skill.name), sub: skillSub(skill, run), icon: "wand",
      keywords: ["skill", skill.name], data: { skill, itemId, run } satisfies SkillRowData,
    };
  });
}

/** The words that find the Browse skills row (each typed word must start one of them). */
const BROWSE_WORDS = ["skills", "skill", "browse", "try", "edit", "change", "customise", "customize", "reset"];

/**
 * The "Browse skills" row: it opens the Agent's Skills sheet. Offered when an Agent can open (`ready`) and the person
 * typed only words that start "skills", "browse", "try", "edit", "change", "customise" or "reset" (three letters or more, so a single letter finds nothing).
 */
export function browseRow(query: string, ready: boolean): PaletteItem | null {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!ready || !words.length || words.length > 2 || !words.every((w) => w.length >= 3 && BROWSE_WORDS.some((k) => k.startsWith(w)))) return null;
  return { id: BROWSE_ROW_ID, kind: "agent", title: "Browse skills", sub: "Try a skill on the page you're viewing", icon: "wand" };
}

/** The Agent view to ask: the focused one when it is ready, else the first ready Agent view, else none. */
export function pickAgentFrame(frames: readonly { itemId: string; ready: boolean }[], focusedId: string | null): string | null {
  const ready = frames.filter((f) => f.ready);
  return ready.find((f) => f.itemId === focusedId)?.itemId ?? ready[0]?.itemId ?? null;
}

/** Kinds that always lead (the calculation, quicklinks), and the rows that close the list (quick verbs, the ask, the web). */
const LEADING = new Set(["calc", "quicklink"]);
const TRAILING = new Set(["typed", "verb", "agent", "web"]);

/**
 * Where the skills group goes. With nothing typed, or when a skill's name starts with what was typed, it leads: after
 * the calculation and quicklinks, and after the pane's own commands, recent answers and undo when the bar lists them.
 * It also leads when the person is plainly looking for the skills themselves ("ski", "skills", "brows", "browse"), so the
 * Browse skills row is not buried under every other match. Otherwise it waits near the end, before the quick verbs and
 * the ask, so a better match elsewhere stays first.
 */
export function placeSkills(groups: readonly PaletteGroup[], skills: PaletteGroup, query: string): PaletteGroup[] {
  const word = query.trim().replace(/^\//, "").toLowerCase().split(/\s+/)[0] ?? "";
  const lookingForSkills = skills.items.some((i) => i.id === BROWSE_ROW_ID) && ((word.length >= 3 && "skills".startsWith(word)) || (word.length >= 5 && "browse".startsWith(word)));
  const strong = !word || lookingForSkills || skills.items.some((i) => isSkillRow(i) && i.data.skill.name.toLowerCase().startsWith(word));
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
export type SkillStartResult = { ok: true; note?: string } | { ok: false; message: string };

/**
 * Ask the pane `itemId` to start the skill `name`: with `run` it is sent at once when the Agent can (empty message box,
 * nothing running, a model ready); otherwise, or when it cannot, `/name ` goes in the message box and `note` says why.
 */
export async function startPaneSkill(itemId: string, name: string, run = false): Promise<SkillStartResult> {
  const ctx = frameById(itemId);
  if (!ctx?.ready) return { ok: false, message: "The Agent is not ready yet. Try again in a moment." };
  try {
    const reply = await callFrame(ctx, SKILL_START_COMMAND, run ? { name, run: true } : { name }, 4000);
    const out = reply.output as { ok?: unknown; reason?: unknown; note?: unknown } | undefined;
    if (reply.error || out?.ok !== true) {
      const why = typeof out?.reason === "string" && out.reason ? out.reason.slice(0, 200) : reply.error?.message;
      return { ok: false, message: why || `The Agent could not start /${name}.` };
    }
    const note = typeof out.note === "string" ? line(out.note, 200) : "";
    return note ? { ok: true, note } : { ok: true };
  } catch {
    return { ok: false, message: `The Agent could not start /${name}.` };
  }
}

/** Ask the pane `itemId` to open its Skills sheet. */
export async function browsePaneSkills(itemId: string): Promise<SkillStartResult> {
  const ctx = frameById(itemId);
  if (!ctx?.ready) return { ok: false, message: "The Agent is not ready yet. Try again in a moment." };
  try {
    const reply = await callFrame(ctx, BROWSE_SKILLS_COMMAND, {}, 4000);
    return reply.error || (reply.output as { ok?: unknown } | undefined)?.ok !== true ? { ok: false, message: "The Agent could not open its skills." } : { ok: true };
  } catch {
    return { ok: false, message: "The Agent could not open its skills." };
  }
}
