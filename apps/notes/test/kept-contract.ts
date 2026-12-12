// "Test the mix" for `kept.items` v1 (docs/INTEGRATION.md rule 9): fake providers that stand where the Agent and the
// Browser stand, served the way Mini's host serves them (an action catalogue of the enabled apps here; calls through
// the dispatcher that answer `ok`, `pending` or `denied`, or fail), so the REAL Notes client (src/kept/client.ts) and
// the REAL panel lookup (src/kept/about.ts) run against them.
//
// After the merge, drop in a real provider's raw reply:
//
//   const raw = await agentWorker["agent.kept.about.v1"]({ subject, limit: 5 }, agentCtx);
//   const rawList = await agentWorker["agent.kept.list.v1"]({ limit: 1 }, agentCtx);
//   expect(specProblems("about", raw)).toEqual([]);                    // nothing Notes would drop or cut
//   const groups = await panelGroups([replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { about: raw, list: rawList })], subject);
//   expect(groups[0]?.sections.length).toBeGreaterThan(0);
import { parseKeptAbout, parseKeptList } from "@mini/sdk/kept";
import type { AboutSubject } from "../src/about/match";
import { lookupKept, type KeptGroup } from "../src/kept/about";
import { createKeptClient, type KeptClient, type KeptDeps } from "../src/kept/client";

export const NOTES = "dev.mini.notes";

export interface FakeProvider {
  appId: string;
  appName: string;
  /** The app's action namespace: its actions are `<ns>.kept.list.v1` and `<ns>.kept.about.v1`. */
  ns: string;
  /** Answers `<ns>.kept.list.v1`: the raw reply (anything at all). Left out: the app has no list action. */
  list?: (input: unknown) => unknown;
  /** Answers `<ns>.kept.about.v1`. Left out: the app has no about action (feature `about` not provided). */
  about?: (input: unknown) => unknown;
  /** Answers `<ns>.kept.item.v1` (kept.items 1.1). Left out: the app has no item action. */
  item?: (input: unknown) => unknown;
  /** Switched off: Mini's catalogue leaves it out, and a call to it is `not_found`. */
  disabled?: boolean;
  /** How long each answer takes. */
  delayMs?: number;
  /** A rule the person made: `ask` (the call is `pending`) or `deny`. */
  rule?: "ask" | "deny";
  /** The worker throws this (the provider's own error, in its own words). */
  throws?: { code: string; message: string };
  /** Declares the actions with another side-effect class or handler (a provider that does not meet the spec). */
  sideEffect?: string;
  handler?: string;
}

/** A provider that answers with fixed raw replies: what a real provider's worker returned. */
export function replying(app: { appId: string; appName: string; ns: string }, replies: { about?: unknown; list?: unknown; item?: unknown }, extra: Partial<FakeProvider> = {}): FakeProvider {
  return {
    ...app,
    ...("list" in replies ? { list: () => structuredClone(replies.list) } : { list: () => ({ sources: [], items: [] }) }),
    ...("about" in replies ? { about: () => structuredClone(replies.about) } : {}),
    ...("item" in replies ? { item: () => structuredClone(replies.item) } : {}),
    ...extra,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What Mini's host gives Notes: the catalogue (`actions.invoke` op `list`) and calls (`POST /api/v1/actions/invoke`). */
export function fakeHost(providers: readonly FakeProvider[], opts: { otherActions?: unknown[] } = {}) {
  const calls: { action: string; input: unknown }[] = [];
  let catalogReads = 0;
  const deps: KeptDeps = {
    self: NOTES,
    async catalog() {
      catalogReads++;
      const actions: unknown[] = [
        { appId: NOTES, appName: "Notes", id: "notes.about.v1", title: "About", sideEffect: "none", handler: "worker" },
        ...(opts.otherActions ?? []),
      ];
      for (const p of providers) {
        if (p.disabled) continue; // the host lists only enabled apps (env::list_actions)
        const def = { appId: p.appId, appName: p.appName, sideEffect: p.sideEffect ?? "none", handler: p.handler ?? "worker" };
        if (p.list) actions.push({ ...def, id: `${p.ns}.kept.list.v1`, title: "List kept things" });
        if (p.about) actions.push({ ...def, id: `${p.ns}.kept.about.v1`, title: "Kept about this" });
        if (p.item) actions.push({ ...def, id: `${p.ns}.kept.item.v1`, title: "One kept thing" });
      }
      return { actions };
    },
    async invoke(action, input) {
      calls.push({ action, input });
      const p = providers.find((x) => !x.disabled && (action === `${x.ns}.kept.list.v1` && x.list || action === `${x.ns}.kept.about.v1` && x.about || action === `${x.ns}.kept.item.v1` && x.item));
      if (!p) throw Object.assign(new Error(`No action ${action}.`), { code: "not_found" });
      if (p.rule === "deny") return { status: "denied", error: { code: "denied_by_rule", message: `A rule blocks ${action}.` }, invocation: "inv_1" };
      if (p.rule === "ask") return { status: "pending", request: "req_1", expiresAt: 0, invocation: "inv_1" };
      if (p.delayMs) await sleep(p.delayMs);
      if (p.throws) throw Object.assign(new Error(p.throws.message), { code: p.throws.code });
      const handler = action.endsWith(".kept.list.v1") ? p.list : action.endsWith(".kept.item.v1") ? p.item : p.about;
      // The host hands back the worker's output as JSON: what cannot cross is lost, as it would be.
      const output = await handler?.(structuredClone(input));
      return { status: "ok", output: output === undefined ? null : JSON.parse(JSON.stringify(output)), invocation: "inv_1" };
    },
  };
  return { deps, calls, catalogReads: () => catalogReads };
}

/** The real client over a fake host. */
export function clientFor(providers: readonly FakeProvider[], opts: { timeoutMs?: number; now?: () => number } = {}): { client: KeptClient; host: ReturnType<typeof fakeHost> } {
  const host = fakeHost(providers);
  return { client: createKeptClient({ ...host.deps, timeoutMs: opts.timeoutMs ?? 100, ...(opts.now ? { now: opts.now } : {}) }), host };
}

/** What the panel draws for `subject` once every provider has answered or timed out, and every snapshot on the way. */
export async function panelGroups(providers: readonly FakeProvider[], subject: AboutSubject, opts: { timeoutMs?: number; client?: KeptClient } = {}): Promise<KeptGroup[] & { snapshots: { groups: string[]; settled: boolean }[] }> {
  const client = opts.client ?? clientFor(providers, opts).client;
  const snapshots: { groups: string[]; settled: boolean }[] = [];
  let last: KeptGroup[] = [];
  await lookupKept(client, subject, (groups, settled) => { last = groups; snapshots.push({ groups: groups.map((g) => g.provider.appId), settled }); });
  // Not enumerable: `expect(groups).toEqual([...])` compares the groups alone.
  return Object.defineProperty(last, "snapshots", { value: snapshots, enumerable: false }) as KeptGroup[] & { snapshots: typeof snapshots };
}

/** Where two JSON values differ, as paths: `$.items[2].title`. */
function diff(a: unknown, b: unknown, path: string, out: string[]): void {
  if (out.length > 50) return;
  if (a === b) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path}: ${b.length} kept of ${a.length}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], `${path}[${i}]`, out);
    return;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object);
    const kb = new Set(Object.keys(b as object));
    for (const k of ka) {
      if (!kb.has(k)) out.push(`${path}.${k}: dropped`);
      else diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out);
    }
    return;
  }
  out.push(`${path}: changed`);
}

/**
 * What Notes' boundary would drop, cut or change in a provider's raw reply, as paths; `[]` when the reply meets the
 * spec exactly. Use it on a real provider's output: anything listed is a provider bug (or a spec question).
 */
export function specProblems(kind: "list" | "about", raw: unknown): string[] {
  const json = raw === undefined ? undefined : JSON.parse(JSON.stringify(raw));
  const parsed = kind === "list" ? parseKeptList(json) : parseKeptAbout(json);
  if (!parsed) return ["$: not a kept.items answer"];
  const out: string[] = [];
  diff(json, parsed, "$", out);
  return out.sort();
}
