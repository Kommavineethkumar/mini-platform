// A new app whose first version was stopped or failed. It has no name of its own yet, so its row goes by what the person asked for,
// and Start offers to clear such rows together. Pure: no DOM, no host.
import { draftOf } from "./blueprints";
import { MAX_SENTENCE } from "./draftCreate";
import type { ProjectInfo } from "./persist";
import { planFromPrompt } from "./scaffold";
import type { Draft } from "./types";

const MAX_TITLE = 48;
/** The ways an ask opens that say nothing about the app: "Please make me a …", "I want an app that …". */
const OPENING = /^(?:(?:please|can you|could you|i want|i need|i would like|i'd like|make|build|create)\s+(?:(?:to|me|us|please)\s+)?)+/i;

/** What was asked for, as a row's title: one line without "Please make me a", cut at a word. Empty when there are no words. */
export function askTitle(ask: string): string {
  const line = ask.trim().split("\n")[0]?.replace(/\s+/g, " ").trim() ?? "";
  const core = line.replace(OPENING, "").replace(/^(?:an?|the)\s+/i, "").replace(/[\s.,;:!?]+$/, "") || line;
  const said = core.charAt(0).toUpperCase() + core.slice(1);
  if (said.length <= MAX_TITLE) return said;
  const clause = said.split(/[,;:.!?]\s/)[0] ?? "";
  if (clause.length >= 12 && clause.length <= MAX_TITLE) return clause;
  const cut = said.slice(0, MAX_TITLE - 1), at = cut.lastIndexOf(" ");
  return `${(at > MAX_TITLE / 2 ? cut.slice(0, at) : cut).replace(/[\s.,;:!?]+$/, "")}…`;
}

/** Whether a kept row has no app behind it, as far as the list knows: `neverBuilt` reads the draft itself before anything is cleared. */
export const neverMade = (p: Pick<ProjectInfo, "id" | "name" | "ask" | "mark">): boolean =>
  !p.id.startsWith("legacy:") && !p.mark && (p.ask !== undefined || !p.name.trim());

/** Whether a kept draft holds nothing but the words it was asked with: no app, no page, no setup the person changed. */
export function neverBuilt(d: Draft): boolean {
  if (d.app || d.visual) return false;
  if (d.wanted) return true;
  if (d.name.trim()) return false;
  const fresh: Draft = { ...draftOf(d.blueprint), projectId: d.projectId, id: d.id, name: d.name };
  return (Object.keys({ ...fresh, ...d }) as (keyof Draft)[]).every((k) => JSON.stringify(d[k]) === JSON.stringify(fresh[k]));
}

/** Such a draft opened again: Start with its words in the box, to be made in the same place. */
export function wantedArrival(d: Draft): { id: string; from: "agent"; title: string; prefill: string; project: string; quiet: true } | null {
  if (!d.projectId || !d.wanted || d.app || d.visual) return null;
  return { id: `wanted-${d.projectId}`, from: "agent", title: askTitle(d.wanted), prefill: d.wanted.slice(0, MAX_SENTENCE), project: d.projectId, quiet: true };
}

/** What a draft with no app was given already, for the app that is made in its place: the icon drawn or chosen for it, the notes, and
 *  its name, unless Builder made that up from the words (core/draftCreate.ts). */
export function givenBefore(d: Draft): Partial<Pick<Draft, "name" | "icon" | "drawn" | "notes">> {
  const made = d.asked ? planFromPrompt(d.asked.replace(/\s+/g, " ").trim()).name : "", name = d.name.trim();
  return { ...(name && name !== made ? { name } : {}), ...(d.icon ? { icon: d.icon } : {}), ...(d.drawn ? { drawn: d.drawn } : {}), ...(d.notes?.length ? { notes: d.notes } : {}) };
}
