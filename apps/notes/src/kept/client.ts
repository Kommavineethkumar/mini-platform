// Notes' side of `kept.items` v1 (@mini/sdk/kept, developer/kept-items.md): find the apps that answer it and ask them,
// each call time-boxed, each answer checked at the boundary. Pure apart from the two functions it is given (`deps`), so
// the panel, a later "sources" rail and the contract tests (test/kept.contract.test.ts) run the same code.
//
// What this never does: write anything to disk, hand a provider's rows to Notes' worker, or keep them past `MEMO_MS`.
// Provider rows live in this view's memory only, so `notes.about.v1`, `notes.list.v1` and `notes.search.v1` (the
// worker) cannot return them, and no agent or app can read another app's kept things through Notes.
import {
  KEPT_LIMITS, findKeptProviders, parseKeptAbout, parseKeptDetail, parseKeptList,
  type KeptAbout, type KeptDetail, type KeptList, type KeptListInput, type KeptProvider, type KeptSource, type KeptSubject,
} from "@mini/sdk/kept";

/** How long one call may take. A provider that has not answered by then shows nothing this time. */
export const KEPT_TIMEOUT_MS = 2_500;
/** How long an answer is reused (in memory) before the same question is asked again: focus and visibility ask often. */
export const MEMO_MS = 15_000;
/** How long the list of providers and each provider's sources are reused. */
export const CATALOG_MS = 30_000;
export const SOURCES_MS = 5 * 60_000;

/** Why a provider shows nothing. */
export type KeptReason =
  /** Not in the catalogue any more (uninstalled, switched off, another workspace). */
  | "absent"
  /** Did not answer within `KEPT_TIMEOUT_MS`. */
  | "timeout"
  /** A rule or the provider said no. */
  | "refused"
  /** A rule made the call ask the person: this client does not call that app again (no prompt storm). */
  | "held"
  /** The answer was not a `kept.items` answer. */
  | "malformed"
  /** Anything else that went wrong. */
  | "error";
export type KeptResult<T> = { ok: true; value: T } | { ok: false; reason: KeptReason };

export interface KeptDeps {
  /** The action catalogue: `actions.invoke` op `list`. */
  catalog(): Promise<unknown>;
  /** One call through the dispatcher, as this app, never waiting for a person: an `InvokeResponse`. */
  invoke(action: string, input: unknown): Promise<unknown>;
  /** This app's id, left out of the providers. */
  self: string;
  timeoutMs?: number;
  now?: () => number;
}

export interface KeptClient {
  /** The providers that apply here now, sorted by app name. Never rejects. */
  providers(): Promise<KeptProvider[]>;
  /** The same discovery, but a failed check is not an empty catalogue. */
  discoverProviders(): Promise<KeptResult<KeptProvider[]>>;
  /** `<ns>.kept.list.v1`, for the sources rail and a source's rows: one call per provider. Never rejects. */
  list(provider: KeptProvider, input?: KeptListInput): Promise<KeptResult<KeptList>>;
  /** `<ns>.kept.about.v1`; a provider without the action is `absent`. Never rejects. */
  about(provider: KeptProvider, subject: KeptSubject, limit?: number): Promise<KeptResult<KeptAbout>>;
  /** `<ns>.kept.item.v1` (kept.items 1.1): one row in full; a provider without the action is `absent`. Never rejects. */
  item(provider: KeptProvider, source: string, id: string): Promise<KeptResult<KeptDetail>>;
  /** The provider's sources (labels, icons, which are private), from a one-row list, reused for a while. Never rejects. */
  sources(provider: KeptProvider): Promise<KeptSource[] | null>;
  /** Forget every answer and the catalogue (the workspace changed). */
  forget(): void;
  /**
   * Ask again next time: the answers (and the sources, and with no `appId` the catalogue) older than `olderThan` ms, or
   * all of them, for one app or every app. With `held`, an app whose call asked the person is asked once more too (the
   * person pressed Refresh). Nothing is asked here.
   */
  refresh(opts?: { appId?: string; olderThan?: number; held?: boolean }): void;
  /**
   * Each app whose call asked the person gets one more try, once for the life of this view: the person may have answered
   * in Requests since. Returns whether any app got one.
   */
  retryHeld(): boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The time box: `p`, or `timeout` when it has not settled in `ms`. The late answer is dropped. */
function timeBox<T>(p: Promise<T>, ms: number): Promise<KeptResult<T>> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, reason: "timeout" }), ms);
    p.then(
      (value) => { clearTimeout(t); resolve({ ok: true, value }); },
      (e) => { clearTimeout(t); resolve({ ok: false, reason: (e as { code?: unknown })?.code === "not_found" ? "absent" : (e as { code?: unknown })?.code === "timeout" ? "timeout" : "error" }); },
    );
  });
}

export function createKeptClient(deps: KeptDeps): KeptClient {
  const ms = deps.timeoutMs ?? KEPT_TIMEOUT_MS;
  const now = deps.now ?? Date.now;
  /** Apps whose call asked the person. Asked once, then left alone (`retryHeld` gives one more try; Refresh asks again). */
  const held = new Set<string>();
  /** Apps `retryHeld` already gave their one more try. */
  const retried = new Set<string>();
  let catalog: { at: number; value: Promise<KeptResult<KeptProvider[]>> } | null = null;
  const memo = new Map<string, { at: number; value: Promise<KeptResult<unknown>> }>();
  const sourcesMemo = new Map<string, { at: number; value: Promise<KeptSource[] | null> }>();
  let epoch = 0;

  const discoverProviders = (): Promise<KeptResult<KeptProvider[]>> => {
    if (catalog && now() - catalog.at < CATALOG_MS) return catalog.value;
    const mine = epoch;
    const value = (async (): Promise<KeptResult<KeptProvider[]>> => {
      const r = await timeBox(Promise.resolve().then(() => deps.catalog()), ms);
      if (r.ok && (Array.isArray(r.value) || (isObj(r.value) && Array.isArray(r.value.actions)))) {
        return { ok: true, value: findKeptProviders(r.value, { exclude: deps.self }) };
      }
      if (mine === epoch) catalog = null; // ask again next time rather than keep "none" for half a minute
      return r.ok ? { ok: false, reason: "malformed" } : r;
    })();
    catalog = { at: now(), value };
    return value;
  };
  const providers = async () => {
    const r = await discoverProviders();
    return r.ok ? r.value : [];
  };

  /** One call, read from its `InvokeResponse`. */
  const call = async (provider: KeptProvider, action: string, input: unknown): Promise<KeptResult<unknown>> => {
    if (held.has(provider.appId)) return { ok: false, reason: "held" };
    const r = await timeBox(Promise.resolve().then(() => deps.invoke(action, input)), ms);
    if (!r.ok) return r;
    const res = r.value;
    if (!isObj(res)) return { ok: false, reason: "malformed" };
    if (res.status === "ok") return { ok: true, value: res.output };
    if (res.status === "pending") {
      // A rule the person made says "ask" for this action. The request is theirs to answer in Requests; Notes asks no more.
      held.add(provider.appId);
      return { ok: false, reason: "held" };
    }
    if (res.status === "denied") return { ok: false, reason: (res.error as { code?: unknown } | undefined)?.code === "not_found" ? "absent" : "refused" };
    return { ok: false, reason: "malformed" };
  };

  /** `call`, reused for `MEMO_MS` per provider and question. A failure is not reused. */
  const memoCall = (provider: KeptProvider, action: string, input: unknown): Promise<KeptResult<unknown>> => {
    const key = `${provider.appId}\n${action}\n${JSON.stringify(input)}`;
    const hit = memo.get(key);
    if (hit && now() - hit.at < MEMO_MS) return hit.value;
    const mine = epoch;
    const value = call(provider, action, input).then((r) => {
      if (!r.ok && mine === epoch) memo.delete(key);
      return r;
    });
    memo.set(key, { at: now(), value });
    // Bounded: a person moving through many pages leaves no more than a few hundred answers behind.
    if (memo.size > 200) memo.delete(memo.keys().next().value as string);
    return value;
  };

  const list = async (provider: KeptProvider, input: KeptListInput = {}): Promise<KeptResult<KeptList>> => {
    try {
      const limit = Math.max(1, Math.min(KEPT_LIMITS.listItems, Math.floor(input.limit ?? KEPT_LIMITS.listDefault)));
      const r = await memoCall(provider, provider.list, { ...input, limit });
      if (!r.ok) return r;
      const parsed = parseKeptList(r.value, limit);
      return parsed ? { ok: true, value: parsed } : { ok: false, reason: "malformed" };
    } catch {
      return { ok: false, reason: "error" };
    }
  };

  const about = async (provider: KeptProvider, subject: KeptSubject, limit: number = KEPT_LIMITS.aboutDefault): Promise<KeptResult<KeptAbout>> => {
    try {
      if (!provider.about) return { ok: false, reason: "absent" };
      const n = Math.max(1, Math.min(KEPT_LIMITS.sectionItems, Math.floor(limit)));
      const r = await memoCall(provider, provider.about, { subject, limit: n });
      if (!r.ok) return r;
      const parsed = parseKeptAbout(r.value, n);
      return parsed ? { ok: true, value: parsed } : { ok: false, reason: "malformed" };
    } catch {
      return { ok: false, reason: "error" };
    }
  };

  const item = async (provider: KeptProvider, source: string, id: string): Promise<KeptResult<KeptDetail>> => {
    try {
      if (!provider.item) return { ok: false, reason: "absent" };
      const r = await memoCall(provider, provider.item, { source, id });
      if (!r.ok) return r;
      const parsed = parseKeptDetail(r.value, { source, id });
      return parsed ? { ok: true, value: parsed } : { ok: false, reason: "malformed" };
    } catch {
      return { ok: false, reason: "error" };
    }
  };

  const sources = (provider: KeptProvider): Promise<KeptSource[] | null> => {
    const hit = sourcesMemo.get(provider.appId);
    if (hit && now() - hit.at < SOURCES_MS) return hit.value;
    const mine = epoch;
    const value = list(provider, { limit: 1 }).then((r) => {
      if (!r.ok && mine === epoch) sourcesMemo.delete(provider.appId);
      return r.ok ? r.value.sources : null;
    });
    sourcesMemo.set(provider.appId, { at: now(), value });
    return value;
  };

  const forget = () => { epoch++; catalog = null; memo.clear(); sourcesMemo.clear(); };

  const refresh = ({ appId, olderThan, held: release }: { appId?: string; olderThan?: number; held?: boolean } = {}) => {
    const old = (at: number) => olderThan === undefined || now() - at >= olderThan;
    if (!appId && catalog && old(catalog.at)) catalog = null;
    for (const [key, hit] of memo) if ((!appId || key.startsWith(`${appId}\n`)) && old(hit.at)) memo.delete(key);
    for (const [id, hit] of sourcesMemo) if ((!appId || id === appId) && old(hit.at)) sourcesMemo.delete(id);
    if (release) { if (appId) held.delete(appId); else held.clear(); }
  };

  const retryHeld = (): boolean => {
    let any = false;
    for (const id of [...held]) {
      if (retried.has(id)) continue;
      held.delete(id); retried.add(id); any = true;
    }
    return any;
  };

  return { providers, discoverProviders, list, about, item, sources, forget, refresh, retryHeld };
}
