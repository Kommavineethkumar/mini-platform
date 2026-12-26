// Adding several apps with one yes (AddTogetherDialog.tsx): what is asked, as one list by what it reaches, and which apps go. Nothing is left
// out of what a single install shows: every permission of every app has its own line and its own Allow. Pure, unit tested.
import type { CapabilityRequest } from "@mini/types";
import type { InstallReview } from "../../../api/client";
import { capabilityInfo } from "../../common/capabilities";
import { askedOf, needsConsent } from "../installSteps";
import { reviewLines, type ReviewLine } from "../logic";
import type { Entry } from "./members";

/**
 * How an app stands before anything is added.
 * `ready`: what it asks for is known (`lines`), from the host's own review or, for one that asks for nothing that needs a yes, from its listing.
 * `later`: its listing does not say what it asks for, so it is asked when its turn comes. `failed`: it could not be read. `alone`: it has to be added by itself.
 */
export type Plan =
  | { kind: "ready"; entry: Entry; lines: ReviewLine[]; review?: InstallReview }
  | { kind: "later"; entry: Entry }
  | { kind: "in"; entry: Entry }
  | { kind: "failed"; entry: Entry; why: string }
  | { kind: "alone"; entry: Entry; why: string };

/** What can be said without asking the host; undefined when the host has to read it first. */
export function planFromListing(entry: Entry): Plan | undefined {
  const asks = askedOf(entry as Entry & { manifest?: unknown });
  if (needsConsent(asks) === true) return undefined;
  if (!asks) return { kind: "later", entry };
  return { kind: "ready", entry, lines: asks.map((c) => ({ id: c.id, reason: c.reason, constraints: c, autoGranted: true, perUse: false, isNew: false, accepted: true })) };
}
export function planFromReview(entry: Entry, review: InstallReview): Plan {
  if (review.replaces) return { kind: "alone", entry, why: `It would replace ${review.replaces.name}, which you have from someone else.` };
  if (review.warning) return { kind: "alone", entry, why: "It comes with a warning to read first." };
  return { kind: "ready", entry, review, lines: reviewLines(review) };
}

export interface AskRow { app: string; name: string; line: ReviewLine }
export interface AskGroup { key: string; title: string; sentence: string; sensitive: boolean; auto: boolean; perUse: boolean; rows: AskRow[] }

/** The permissions of all of them, together: one group for each thing that is reached, those that need a yes first and the sensitive ones on top. */
export function askGroups(plans: readonly Plan[]): AskGroup[] {
  const groups = new Map<string, AskGroup>();
  for (const p of plans) {
    if (p.kind !== "ready") continue;
    for (const line of p.lines) {
      const info = capabilityInfo(line.id, { ...(line.constraints as object), reason: line.reason } as Partial<CapabilityRequest>);
      // The sentence names the limits (which sites, which apps), so two apps share a group only where they reach the same.
      const key = JSON.stringify([line.id, info.sentence, line.autoGranted, line.perUse]);
      const g = groups.get(key) ?? { key, title: info.title, sentence: info.sentence, sensitive: !!info.sensitive, auto: line.autoGranted, perUse: line.perUse, rows: [] };
      g.rows.push({ app: p.entry.packageId, name: p.entry.name, line });
      groups.set(key, g);
    }
  }
  const rank = (g: AskGroup) => (g.auto ? 2 : g.sensitive ? 0 : 1);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}

/** Whether a second review of an app asks for just what the person answered already, so that Retry need not ask it again. */
export function sameAsk(a: InstallReview, b: InstallReview): boolean {
  const said = (r: InstallReview) => JSON.stringify([r.app.id, r.app.version, r.sha256 ?? "", r.scope.kind, r.scope.id ?? "", r.capabilities, r.background ?? null, r.downloads ?? null, r.replaces ?? null, r.warning ?? null]);
  return said(a) === said(b);
}

/** The host asks after all, though the listing named only what is automatic: fine only when it is what was on the screen, and nothing more. */
export const asListed = (r: InstallReview, lines: readonly ReviewLine[]): boolean =>
  !r.replaces && !r.warning && !r.background && !r.downloads?.length && r.capabilities.every((c) => c.autoGranted && lines.some((l) => l.id === c.id));

/** Runs `job` over the list, at most `size` at a time. */
export async function eachOf<T>(list: readonly T[], size: number, job: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => { while (next < list.length) { const i = next++; await job(list[i] as T, i); } }));
}

