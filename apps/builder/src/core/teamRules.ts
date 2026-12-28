// What a team wants all the apps made there to have in common (docs/design/builder-team-apps.md, "Rules for the team's apps"): a few
// short lines, like "Write dates like 24 Dec 2026". Builder keeps to them in every app that someone makes in that workspace or
// project, next to what the person asks for and their own notes (appnotes.ts).
//
// In the same room as the apps shown (teamApps.ts). A line says who wrote it, by the account its id ends with; the list is the
// team's, so anyone who may write there can take a line out.
import type { CollabEntry } from "@mini/types";
import { cleanNote } from "./appnotes";
import { type Called, callLine } from "./teamHabits";
import { isRecord, line, newId, ownerOf } from "./teamText";

/** A few lines are read every time; a long list is read by no one. */
export const MAX_RULES = 8;
/** Offered while a team has none. */
export const RULE_STARTERS: readonly string[] = [
  "Write dates like 24 Dec 2026",
  "Make every app work well on a phone",
  "Keep the words short and friendly",
  "Let people undo what they delete",
];

export interface TeamRule { id: string; text: string; by: string; mine: boolean; at: number; waiting?: true }
export interface TeamRules {
  /** Oldest first. */
  rules(): TeamRule[];
  addRule(text: string): Promise<void>;
  dropRule(id: string): Promise<void>;
}
export interface RuleValue { v: 1; text: string; by: string }

const RULE_ID = /^rule~[a-z0-9]{1,40}~[^~]{1,80}$/;
export function readRule(raw: unknown): RuleValue | undefined {
  const text = isRecord(raw) && raw.v === 1 ? cleanNote(line(raw.text, 400)) : "";
  return text ? { v: 1, text, by: line((raw as { by?: unknown }).by, 60) } : undefined;
}

interface Room { entries(): CollabEntry<unknown>[]; get(id: string): CollabEntry<unknown> | undefined; update(id: string, value: RuleValue): Promise<unknown>; remove(id: string): Promise<unknown> }
interface Here { room: Room; me: string; called: string; run(work: () => Promise<unknown>): Promise<void> }

export function teamRules({ room, me, called, run }: Here): TeamRules {
  const rules = (): TeamRule[] => {
    const had = new Set<string>();
    return room.entries().flatMap((e): TeamRule[] => {
      const r = RULE_ID.test(e.id) && ownerOf(e.id) === e.by ? readRule(e.value) : undefined;
      return r ? [{ id: e.id, text: r.text, by: e.by === me ? "You" : r.by || "A teammate", mine: e.by === me, at: e.at, ...(e.pending ? { waiting: true as const } : {}) }] : [];
    }).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
      // Two people can add the same line, or the last free one, at the same moment.
      .filter((r) => { const k = r.text.toLowerCase(); return !had.has(k) && Boolean(had.add(k)); }).slice(0, MAX_RULES);
  };
  return {
    rules,
    async addRule(raw) {
      const text = cleanNote(line(raw, 400)), now = rules();
      if (!text || now.some((r) => r.text.toLowerCase() === text.toLowerCase())) return;
      if (now.length >= MAX_RULES) throw new Error(`${MAX_RULES} rules is the most a team keeps. Remove one first.`);
      await run(() => room.update(`rule~${newId()}~${me}`, { v: 1, text, by: called }));
    },
    async dropRule(id) {
      const text = RULE_ID.test(id) ? readRule(room.get(id)?.value)?.text.toLowerCase() : undefined;
      if (!text) return;
      // With the same line by someone else, which would take its place.
      for (const e of room.entries()) if (RULE_ID.test(e.id) && readRule(e.value)?.text.toLowerCase() === text) await run(() => room.remove(e.id));
    },
  };
}

/** The first line, and how many more there are. */
export const rulesLine = (rules: readonly Pick<TeamRule, "text">[]): string =>
  rules.length > 1 ? `${rules[0].text}, and ${rules.length - 1} more` : rules[0]?.text ?? "";
/** Above the box in an app. */
export const keepsLine = (team: string, n: number, off: boolean): string =>
  off ? `${team}'s rules are off in this app` : `Keeps to ${n === 1 ? "the rule" : `the ${n} rules`} for ${team}'s apps`;
/** On Start: the colour, and the first of what the team agreed on. */
export function habitsLine(rules: readonly Pick<TeamRule, "text">[], calls: readonly Called[], colour: string): string {
  const said = rulesLine([...rules, ...calls.map((c) => ({ text: callLine(c) }))]);
  return [colour && `New apps are ${colour.toLowerCase()}`, said].filter(Boolean).join(". ");
}
/** The ask that brings an app made before a rule in line with it. */
export const IN_LINE_ASK = "Go through our team's rules for apps and change what doesn't keep to them. Leave everything else as it is.";
/** With the words that the app has now, so that none is left. */
export const inLineWith = (found: readonly { say: string; said: string }[]): string =>
  found.length ? `${IN_LINE_ASK}\nOn its screens, ${found.map((f) => `say “${f.say}” where it says “${f.said}”`).join(", ")}.` : IN_LINE_ASK;
