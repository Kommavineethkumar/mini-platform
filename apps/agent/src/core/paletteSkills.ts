// Skills as palette rows (SRC-21; CONTRACT § 5 "Skills in the palette"). Two shell → app commands, answered only by the
// Agent's chat and panel views (`mini.handle`, never catalog actions, so no agent or other app can call them):
//
//   palette.skills {}        → { skills: [{ name, description, source }] }: the skills the composer's "/" lists here, with
//                              where each comes from in words. Shadowed skills are left out, as "/" leaves them out.
//   palette.skill { name, run? } → { ok: true, ran?, note? } or { ok: false, reason }: put `/name ` at the start of the message
//                              box, keeping the draft after it, as picking the skill from "/" does. With `run: true` (the
//                              person typed the skill's whole name in the bar) it is sent at once instead, unless the box
//                              has words, a task is running or no model is ready: then it is put in the box as above and
//                              `note` says why. A skill that needs words is never run bare: the bar only sends `run` for an
//                              exact name.
//   palette.skills.browse {} → { ok: true }: open the Skills sheet (list, Try on the page being viewed).
//
// The Agent's own ⌘K palette lists the same skills under "Skills" and starts them the same way (`Controller.startSkill`).
import { sourceLabel, usable } from "./skills";
import type { SkillInfo } from "./types";

export const PALETTE_SKILLS = "palette.skills";
export const PALETTE_SKILL = "palette.skill";
export const PALETTE_SKILLS_BROWSE = "palette.skills.browse";

const oneLine = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);

/** The answer to `palette.skills`. */
export function skillsForPalette(skills: readonly SkillInfo[]): { skills: { name: string; description: string; source: string }[] } {
  return { skills: usable([...skills]).map((s) => ({ name: s.name, description: oneLine(s.description ?? "", 200), source: sourceLabel(s.source, s.scope) })) };
}

/** The skill name a `palette.skill` input asks for, or "" when it names none. */
export function skillNameOf(input: unknown): string {
  const raw = (input as { name?: unknown } | null | undefined)?.name;
  return typeof raw === "string" ? raw.trim().replace(/^\//, "").slice(0, 300) : "";
}

/** Whether a `palette.skill` input asks to run the skill now (only an explicit `run: true` does). */
export function skillRunOf(input: unknown): boolean {
  return (input as { run?: unknown } | null | undefined)?.run === true;
}

/**
 * The message box with `/name ` at its start, as the "/" menu leaves it: a `/word` already leading the draft is replaced,
 * the rest of the draft stays after the name.
 */
export function withSkill(draft: string, name: string): string {
  return `/${name} ${draft.replace(/^\s+/, "").replace(/^\/\S+\s*/, "")}`.replace(/\s+$/, " ");
}
