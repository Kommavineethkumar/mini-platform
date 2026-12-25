// Kin (ROOMS-SPEC 3.8, "the Agent run that found it"): a tab the Agent opened names the chat whose run opened it.
//
// The Agent puts its chat's sidebar row id in `browser.navigate.v1`'s `kinFrom` (its guard fills it in, never the model).
// Who sent it comes from Mini, never from the input: only a call whose actor is an Agent run carries a link, and its app is
// the actor's app, which the host stamps. The tab keeps it with its run (`Tab.run.foundBy`) and publishes it as a `found`
// link, ids only, never for or from a private tab. A later run of another chat that drives the same tab names that chat.
import { kinSourceOf, type KinLink } from "@mini/types/sidebar";
import type { Tab } from "./types";

/** The chat a tab came from: the Agent app and that chat's own sidebar row id. */
export interface FoundBy { appId: string; id: string }

/** Where `withFoundBy` puts the checked link on an action's input: a key no caller can send, so no input can claim one. */
export const FOUND_BY: unique symbol = Symbol("browser.kin.foundBy");

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/**
 * The chat a navigate names, or undefined: only from an Agent run's call (`actor.kind === "agent"` with the app the host
 * stamped), and only an id the sidebar contract takes. Pure.
 */
export function foundByOf(kinFrom: unknown, actor: unknown): FoundBy | undefined {
  const a = rec(actor);
  if (a?.kind !== "agent" || typeof a.appId !== "string" || typeof kinFrom !== "string") return undefined;
  const link = kinSourceOf({ kinFrom: { id: kinFrom, appId: a.appId } });
  return link?.appId ? { appId: link.appId, id: link.id } : undefined;
}

/**
 * The input a navigate runs with: `kinFrom` taken out, and the checked chat under `FOUND_BY` when the caller may name one.
 * Anything that is not an object comes back as it was. Pure.
 */
export function withFoundBy(input: unknown, actor: unknown): unknown {
  const r = rec(input);
  if (!r) return input;
  const { kinFrom, ...rest } = r;
  const found = foundByOf(kinFrom, actor);
  return found ? { ...rest, [FOUND_BY]: found } : rest;
}

/** The checked chat on a navigate's input, if any. */
export function foundByOn(input: unknown): FoundBy | undefined {
  const v = input && typeof input === "object" ? (input as { [FOUND_BY]?: unknown })[FOUND_BY] : undefined;
  return isFoundBy(v) ? v : undefined;
}

/** A kept `foundBy` read back from storage: both ids present, and nothing else trusted. */
export const isFoundBy = (v: unknown): v is FoundBy => {
  const r = rec(v);
  return !!r && typeof r.appId === "string" && !!r.appId.trim() && typeof r.id === "string" && !!r.id.trim() && r.appId.length <= 200 && r.id.length <= 200;
};

/** The `found` link a tab publishes: an agent tab's chat, never on a private tab. */
export function foundLinkOf(t: Pick<Tab, "agent" | "private" | "run">): KinLink | undefined {
  const f = t.agent && !t.private ? t.run?.foundBy : undefined;
  return f && isFoundBy(f) ? { rel: "found", id: f.id, appId: f.appId } : undefined;
}

/** A run as a tab keeps it: with its chat when one was named and the tab is not private, else without. Pure. */
export function runWithChat(run: { id: string; name?: string } | undefined, found: FoundBy | undefined, priv: boolean): Tab["run"] {
  if (!run) return undefined;
  const { id, name } = run;
  const base = name ? { id, name } : { id };
  return found && !priv ? { ...base, foundBy: { appId: found.appId, id: found.id } } : base;
}

/** Whether a tab already keeps this run as it is: same id, name and chat. */
export function sameRun(a: Tab["run"], b: NonNullable<Tab["run"]>): boolean {
  return !!a && a.id === b.id && a.name === b.name && a.foundBy?.appId === b.foundBy?.appId && a.foundBy?.id === b.foundBy?.id;
}
