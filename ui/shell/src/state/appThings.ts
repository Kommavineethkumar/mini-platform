// Things in any app, for the launcher's search (crossSearch.ts `searchWorkspace` adds what this finds). An app says in its
// manifest that one of its own read-only actions answers a search (`launcher.search`, developer/launcher.md); it is asked once
// a person has typed two letters, and each row opens one of that app's own views.
//
// What keeps it calm and safe:
// - A source is an app that is on, with its action in this workspace's catalog and side effect `none`. The Vault never is one.
// - `THINGS_AT_ONCE` apps are asked at a time, each has `THINGS_WAIT_MS`, and the ones still waiting are dropped when the
//   person types on. The other sources never wait for any of them.
// - A row counts only when every word typed is in its title or its keywords, so an app cannot put itself in front of a person
//   who typed something else. At most `THINGS_PER_APP` from one app and `THINGS_MAX` in all.
// - The app's name on a row comes from its manifest, never from its answer, and its icon is the app's own. Nothing of the
//   answer but words and view params is used (`launcherFoundIn`), so a row can only open.
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import { launcherFoundIn, launcherSearchOf, type LauncherFound } from "@mini/types/launcher";
import type { CrossHit } from "./crossSearch";
import { titleMatch } from "./rank";
import { findKindly } from "./words";

export const THINGS_PER_APP = 3;
export const THINGS_MAX = 8;
export const THINGS_AT_ONCE = 4;
export const THINGS_WAIT_MS = 1500;
const SUB_MAX = 120, HAY_MAX = 1500;

/** An app that can be asked. */
export interface ThingSource { appId: string; appName: string; action: string; manifest: unknown }
interface AppLike { id: string; enabled?: boolean; manifest: { name: string } }
type Invoke = (r: InvokeRequest) => Promise<InvokeResponse>;

const VAULT = /(^|\.)vault(\.|$)/i;

/** The apps to ask: on here, with a good `launcher.search`, whose action is in the catalog as that app's own and only reads. */
export function thingSources(apps: readonly AppLike[], actions: readonly ActionInfo[]): ThingSource[] {
  return apps.flatMap((a) => {
    if (a.enabled === false || VAULT.test(a.id)) return [];
    const search = launcherSearchOf(a.manifest);
    const action = search && actions.find((x) => x.id === search.action && x.appId === a.id && x.sideEffect === "none");
    return action ? [{ appId: a.id, appName: a.manifest.name, action: action.id, manifest: a.manifest }] : [];
  });
}

const clip = (s: string, n: number): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** What one app answered, as rows: only what the words typed fit, its best titles first. */
export function hitsFromThings(answer: unknown, q: string, s: ThingSource, max = THINGS_PER_APP): CrossHit[] {
  const seen = new Set<string>();
  const found = findKindly(launcherFoundIn(answer, s.manifest), q, (f) => [f.title, ...f.keywords], (f) => f.title);
  return found.map((r) => ({ ...r, n: titleMatch(q, r.x.title) })).sort((a, b) => b.n - a.n)
    .filter(({ x }) => !seen.has(x.id) && seen.add(x.id)).slice(0, max).map(({ x, close }) => ({
      ...(close ? { close } : {}), id: `thing:${s.appId}:${x.id}`, kind: "thing" as const, title: x.title, sub: [s.appName, clip(x.subtitle ?? "", SUB_MAX)].filter(Boolean).join(" · "),
      appId: s.appId, ref: x.id, viewId: x.view, params: x.params, hay: clip(x.keywords.join(" "), HAY_MAX),
    }));
}

/** Every other kind as it came; of the things in apps, the `max` whose titles say it best, still in their apps' order. */
export function capThings(hits: readonly CrossHit[], q: string, max = THINGS_MAX): CrossHit[] {
  const things = hits.filter((h) => h.kind === "thing");
  if (things.length <= max) return [...hits];
  const kept = new Set(things.map((h) => ({ h, n: titleMatch(q, h.title) })).sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.h));
  return hits.filter((h) => h.kind !== "thing" || kept.has(h));
}

/** One answer of an app, within its time. `null`: it is not allowed here, so there is nothing to show and nothing to say. */
async function answerOf(s: ThingSource, input: Record<string, unknown>, invoke: Invoke, context: Context | undefined): Promise<{ output: unknown } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too late")), THINGS_WAIT_MS); });
    const r = await Promise.race([invoke({ action: s.action, input, ...(context ? { context } : {}) }), late]);
    if (r.status === "ok") return { output: r.output };
    if (r.status === "denied") return null;
    throw new Error(`${s.action} did not answer`);
  } finally { clearTimeout(timer); }
}

/** The search that is on now: a newer one ends the waiting of the one before. */
let turn = 0;

export interface ThingAsk { q: string; sources: readonly ThingSource[]; invoke: Invoke; context?: Context; max?: number; failed: (appName: string) => void }

/** One promise for each app, in the order of `sources`. None rejects. */
export function findThings({ q, sources, invoke, context, max, failed }: ThingAsk): Promise<CrossHit[]>[] {
  const mine = ++turn;
  let going = 0;
  const waiting: (() => void)[] = [];
  const place = async (): Promise<void> => {
    if (going < THINGS_AT_ONCE) going++;
    else await new Promise<void>((go) => { waiting.push(go); });
  };
  const leave = () => { const next = waiting.shift(); if (next) next(); else going--; };
  return sources.map(async (s) => {
    await place();
    try {
      if (mine !== turn) return [];
      const r = await answerOf(s, { query: q }, invoke, context);
      return r ? hitsFromThings(r.output, q, s, max) : [];
    } catch {
      if (mine === turn) failed(s.appName);
      return [];
    } finally { leave(); }
  });
}

/** The thing as its app has it now, or null when it is gone. Throws when the app cannot be asked. */
export async function thingNow(h: CrossHit, sources: readonly ThingSource[], invoke: Invoke, context: Context | undefined): Promise<LauncherFound | null> {
  const s = sources.find((x) => x.appId === h.appId);
  if (!s) throw new Error(`${h.appId} answers no search here`);
  const r = await answerOf(s, { query: h.title, id: h.ref }, invoke, context);
  if (!r) throw new Error(`${s.action} is not allowed here`);
  return launcherFoundIn(r.output, s.manifest).find((f) => f.id === h.ref) ?? null;
}
