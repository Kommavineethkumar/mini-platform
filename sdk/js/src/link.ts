// App-to-app links (docs/INTEGRATION.md): a named, versioned interface that one app provides and another consumes,
// always through the shell. There is no frame-to-frame channel: the shell checks the manifests, opens the link with a
// runtime handshake, validates every message, rate-limits the stream and says plainly when the other side is missing,
// older, disabled or has stopped answering.
//
//   // the provider (Voice)
//   const voice = mini.link.provide("voice.session", { version: "1.0.0", features: ["level-signal"], onCall: (name, args) => controls[name]?.(args) });
//   voice.publish({ face: "listening" });        // state, coalesced to one message per animation frame
//   voice.signal([level]);                       // up to 16 numbers, same coalescing
//
//   // the consumer (Island)
//   const link = mini.link.consume("voice.session", { range: "^1.0.0" });
//   link.on("status", (s) => s.state === "up" ? show() : hide(s.reason));
//   link.on("state", draw); link.on("signal", ([level]) => pulse(level));
//   await link.call("done");                     // rejects with `unavailable` when the link is down, `timeout` after 2.5 s
//
// The pure parts (version ranges, message validation, the manifest resolution) are exported for the shell and for tests; they are
// checked against sdk/js/contract/link-ranges.cases.json, which crates/mini-contract checks too.
import type { Bridge } from "./bridge";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export const LINK_PROTOCOL = 1;

// ---------------------------------------------------------------- versions and ranges (same answers as crates/mini-contract)

interface Ver { major: number; minor: number; patch: number; pre: string[] }
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseVersion(v: string): Ver | null {
  const m = VERSION.exec(v);
  return m ? { major: +m[1]!, minor: +m[2]!, patch: +m[3]!, pre: m[4] ? m[4].split(".") : [] } : null;
}
const cmpId = (a: string, b: string) => {
  const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
  if (na && nb) return Math.sign(+a - +b);
  if (na) return -1;
  if (nb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
};
/** Semver precedence. Negative when a < b. */
export function compareVersions(a: Ver, b: Ver): number {
  for (const k of ["major", "minor", "patch"] as const) if (a[k] !== b[k]) return Math.sign(a[k] - b[k]);
  if (!a.pre.length || !b.pre.length) return a.pre.length ? -1 : b.pre.length ? 1 : 0;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    if (a.pre[i] === undefined) return -1;
    if (b.pre[i] === undefined) return 1;
    const c = cmpId(a.pre[i]!, b.pre[i]!);
    if (c) return c;
  }
  return 0;
}
export const isVersion = (v: unknown): v is string => typeof v === "string" && parseVersion(v) !== null;

type Cmp = { op: "^" | "~" | "=" | ">=" | "<=" | ">" | "<"; v: Ver } | { op: "*" };
function parseComparator(c: string): Cmp | null {
  if (c === "*") return { op: "*" };
  const op = (["^", "~", ">=", "<=", ">", "<", "="] as const).find((o) => c.startsWith(o));
  if (!op) return null;
  const rest = c.slice(op.length);
  if (rest.includes("+")) return null; // no build metadata in a range
  const v = parseVersion(rest);
  return v ? { op, v } : null;
}
/** `*`, or 1 to 4 space separated comparators (`^ ~ = >= <= > <`), each with a full x.y.z version. */
export function validRange(range: string): boolean {
  const parts = range.split(/\s+/).filter(Boolean);
  return parts.length >= 1 && parts.length <= 4 && (parts.length === 1 || !parts.includes("*")) && parts.every((p) => parseComparator(p) !== null) && range === range.trim();
}
const ver = (major: number, minor: number, patch: number): Ver => ({ major, minor, patch, pre: [] });
function holds(c: Cmp, v: Ver): boolean {
  if (c.op === "*") return true;
  const b = c.v, d = compareVersions(v, b);
  switch (c.op) {
    case "=": return d === 0;
    case ">=": return d >= 0;
    case ">": return d > 0;
    case "<=": return d <= 0;
    case "<": return d < 0;
    case "~": return d >= 0 && compareVersions(v, ver(b.major, b.minor + 1, 0)) < 0;
    case "^": {
      const hi = b.major > 0 ? ver(b.major + 1, 0, 0) : b.minor > 0 ? ver(0, b.minor + 1, 0) : ver(0, 0, b.patch + 1);
      return d >= 0 && compareVersions(v, hi) < 0;
    }
  }
}
/** Does `version` satisfy `range`? Invalid input never matches. A pre-release matches only a comparator naming a pre-release of the same x.y.z. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  if (!v || !validRange(range)) return false;
  const cs = range.split(/\s+/).map((p) => parseComparator(p)!);
  if (v.pre.length && !cs.some((c) => c.op !== "*" && c.v.pre.length && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch)) return false;
  return cs.every((c) => holds(c, v));
}

// ---------------------------------------------------------------- resolving a consumer against the apps that provide

export interface ProviderCandidate { appId: string; version: string; features: string[]; enabled: boolean }
export type DownReason = "no_provider" | "disabled" | "incompatible" | "missing_features" | "timeout" | "stopped" | "crashed" | "no_handler" | "refused";
export type Resolution = { state: "up"; provider: ProviderCandidate } | { state: "down"; reason: DownReason };

/**
 * Pick the provider for one consumer entry: enabled, version in range, with every requested feature; the highest version wins,
 * then the lower app id. When none fits, the reason says which fix applies: nothing installed (`no_provider`), turned off
 * (`disabled`), installed but too old or too new (`incompatible`), or it lacks a feature (`missing_features`).
 */
export function resolveProvider(range: string, features: readonly string[], candidates: readonly ProviderCandidate[]): Resolution {
  if (!candidates.length) return { state: "down", reason: "no_provider" };
  const on = candidates.filter((c) => c.enabled);
  if (!on.length) return { state: "down", reason: "disabled" };
  const fit = on.filter((c) => satisfies(c.version, range));
  if (!fit.length) return { state: "down", reason: "incompatible" };
  const full = fit.filter((c) => features.every((f) => c.features.includes(f)));
  if (!full.length) return { state: "down", reason: "missing_features" };
  const best = [...full].sort((a, b) => compareVersions(parseVersion(b.version)!, parseVersion(a.version)!) || a.appId.localeCompare(b.appId))[0]!;
  return { state: "up", provider: best };
}

// ---------------------------------------------------------------- wire messages (validated by the shell; same limits here)

export const LINK_LIMITS = { stateChars: 8192, signalValues: 16, callArgsChars: 4096, name: 64, id: 64, features: 16 };
const LINK_ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const CALL_NAME = /^[A-Za-z0-9._:-]{1,64}$/;
const FEATURE = /^[a-z0-9.-]{1,40}$/;

export type LinkRole = "provider" | "consumer";
export type LinkIn =
  | { type: "link.hello"; link: string; role: "provider"; version: string; features: string[] }
  | { type: "link.hello"; link: string; role: "consumer"; range: string; features: string[]; version?: undefined }
  | { type: "link.bye"; link: string; role: LinkRole }
  | { type: "link.ping"; link: string; role: LinkRole }
  | { type: "link.publish"; link: string; kind: "state"; data: unknown }
  | { type: "link.publish"; link: string; kind: "signal"; data: number[] }
  | { type: "link.call"; id: string; link: string; name: string; args: unknown };

const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? 0; } catch { return Infinity; } };
const featureList = (v: unknown): string[] | null => (v === undefined ? [] : Array.isArray(v) && v.length <= LINK_LIMITS.features && v.every((f) => typeof f === "string" && FEATURE.test(f)) ? (v as string[]) : null);

/** Validate an app → shell link message (the envelope has been checked: `mini: 1`, source frame). Anything wrong returns null and is dropped. */
export function parseLinkMessage(d: unknown): LinkIn | null {
  if (!isRecord(d) || d.mini !== 1 || typeof d.type !== "string" || !d.type.startsWith("link.")) return null;
  if (typeof d.link !== "string" || !LINK_ID.test(d.link) || d.link.length > LINK_LIMITS.id) return null;
  const link = d.link;
  const role = d.role === "provider" || d.role === "consumer" ? d.role : null;
  switch (d.type) {
    case "link.hello": {
      const features = featureList(d.features);
      if (!features || !role) return null;
      if (role === "provider") return isVersion(d.version) ? { type: "link.hello", link, role, version: d.version, features } : null;
      return typeof d.range === "string" && validRange(d.range) ? { type: "link.hello", link, role, range: d.range, features } : null;
    }
    case "link.bye": case "link.ping": return role ? { type: d.type, link, role } : null;
    case "link.publish": {
      if (d.kind === "state") return jsonLen(d.data) <= LINK_LIMITS.stateChars && d.data !== undefined ? { type: "link.publish", link, kind: "state", data: d.data } : null;
      if (d.kind === "signal") return Array.isArray(d.data) && d.data.length >= 1 && d.data.length <= LINK_LIMITS.signalValues && d.data.every((n) => typeof n === "number" && Number.isFinite(n)) ? { type: "link.publish", link, kind: "signal", data: d.data as number[] } : null;
      return null;
    }
    case "link.call": {
      if (typeof d.id !== "string" || !d.id || d.id.length > 200 || typeof d.name !== "string" || !CALL_NAME.test(d.name)) return null;
      return jsonLen(d.args ?? null) <= LINK_LIMITS.callArgsChars ? { type: "link.call", id: d.id, link, name: d.name, args: d.args ?? null } : null;
    }
    default: return null;
  }
}

export interface LinkStatus {
  link: string;
  state: "up" | "down";
  reason?: DownReason;
  /** The other side, when up. */
  peer?: { appId: string; version: string; features: string[] };
}

// ---------------------------------------------------------------- the app-side client

type Handle = (name: string, fn: (args: unknown) => unknown) => () => void;
/** How long a publish waits for an animation frame before it leaves on a timer instead. */
const UNPAINTED_FLUSH_MS = 50;
/**
 * Run `fn` once, on the next animation frame or `UNPAINTED_FLUSH_MS` later, whichever comes first. A frame the browser does
 * not paint (hidden, 1px, off screen: a provider with no face of its own, such as Voice's session view) gets no animation
 * frames at all, and what it publishes must still leave it.
 */
function nextFlush(fn: () => void): void {
  const hasRaf = typeof requestAnimationFrame === "function";
  let done = false, frame = 0;
  const timer = setTimeout(() => { if (hasRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame); run(); }, hasRaf ? UNPAINTED_FLUSH_MS : 16);
  function run() { if (done) return; done = true; clearTimeout(timer); fn(); }
  if (hasRaf) frame = requestAnimationFrame(run);
}

export interface LinkConsumer {
  readonly status: LinkStatus;
  on(event: "status", fn: (s: LinkStatus) => void): () => void;
  on(event: "state", fn: (data: any) => void): () => void;
  on(event: "signal", fn: (values: number[]) => void): () => void;
  /** Ask the provider to do something. Rejects with `unavailable` while the link is down and `timeout` after `timeoutMs`. */
  call<T = unknown>(name: string, args?: unknown, timeoutMs?: number): Promise<T>;
  close(): void;
}
export interface LinkProvider {
  /** Send the whole current state (≤ 8 KB as JSON). Several calls within a frame are merged into the last. */
  publish(data: unknown): void;
  /** Send up to 16 numbers, for things that change every frame. Merged to one message per animation frame. */
  signal(values: number[]): void;
  close(): void;
}
export interface ConsumeOptions { range: string; features?: string[] }
export interface ProvideOptions {
  version: string;
  features?: string[];
  /** A consumer asks to connect. Return false (or throw) to refuse. */
  onOpen?(consumer: { appId: string; version: string }): boolean | void;
  onClose?(consumer: { appId: string }): void;
  /** A consumer asks for something. The return value is the answer. */
  onCall?(name: string, args: unknown, from: { appId: string }): unknown;
}
export interface MiniLink {
  consume(link: string, opts: ConsumeOptions): LinkConsumer;
  provide(link: string, opts: ProvideOptions): LinkProvider;
}

export const PING_MS = 3000;

export function makeLink(getBridge: () => Bridge, handle: Handle): MiniLink {
  const consumers = new Map<string, Set<{ status: LinkStatus; subs: { status: Set<(s: LinkStatus) => void>; state: Set<(d: unknown) => void>; signal: Set<(v: number[]) => void> } }>>();
  const providers = new Map<string, ProvideOptions>();
  const pendingCalls = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let wired = false, offHandlers: (() => void)[] = [], seq = 0;
  const pings = new Map<string, ReturnType<typeof setInterval>>();

  function wire() {
    if (wired) return;
    wired = true;
    const b = getBridge();
    b.on("link.status", (m) => {
      const link = String(m.link ?? "");
      const st: LinkStatus = { link, state: m.state === "up" ? "up" : "down", ...(typeof m.reason === "string" ? { reason: m.reason as DownReason } : {}), ...(isRecord(m.peer) ? { peer: { appId: String(m.peer.appId ?? ""), version: String(m.peer.version ?? ""), features: Array.isArray(m.peer.features) ? m.peer.features.map(String) : [] } } : {}) };
      for (const c of consumers.get(link) ?? []) { c.status = st; for (const f of [...c.subs.status]) safe(() => f(st)); }
    });
    b.on("link.data", (m) => {
      const link = String(m.link ?? "");
      for (const c of consumers.get(link) ?? []) {
        if (m.kind === "state") for (const f of [...c.subs.state]) safe(() => f(m.data));
        else if (m.kind === "signal" && Array.isArray(m.data)) for (const f of [...c.subs.signal]) safe(() => f(m.data as number[]));
      }
    });
    b.on("link.result", (m) => {
      const p = typeof m.re === "string" ? pendingCalls.get(m.re) : undefined;
      if (!p) return;
      pendingCalls.delete(m.re as string);
      clearTimeout(p.timer);
      if (m.ok === true) p.resolve(m.output);
      else { const e = isRecord(m.error) ? m.error : {}; p.reject(new MiniApiError((String(e.code ?? "upstream_error")) as never, String(e.message ?? "The other app could not do that."))); }
    });
    // Provider side: the shell asks over `command`, we answer with the command result (see mini.handle).
    offHandlers.push(handle("link.open", async (a) => {
      const o = isRecord(a) ? a : {}; const p = providers.get(String(o.link ?? ""));
      if (!p) return { accept: false, reason: "no_handler" };
      try {
        const consumer = isRecord(o.consumer) ? { appId: String(o.consumer.appId ?? ""), version: String(o.consumer.version ?? "") } : { appId: "", version: "" };
        if (p.onOpen && p.onOpen(consumer) === false) return { accept: false, reason: "refused" };
        return { accept: true, version: p.version, features: p.features ?? [] };
      } catch { return { accept: false, reason: "refused" }; }
    }));
    offHandlers.push(handle("link.close", (a) => { const o = isRecord(a) ? a : {}; const p = providers.get(String(o.link ?? "")); if (p && isRecord(o.consumer)) safe(() => p.onClose?.({ appId: String(o.consumer && (o.consumer as Record<string, unknown>).appId) })); return { ok: true }; }));
    offHandlers.push(handle("link.call", async (a) => {
      const o = isRecord(a) ? a : {}; const p = providers.get(String(o.link ?? ""));
      if (!p || !p.onCall) throw new MiniApiError("not_found", "This app does not handle that call.");
      return (await p.onCall(String(o.name ?? ""), o.args ?? null, { appId: isRecord(o.from) ? String(o.from.appId ?? "") : "" })) ?? null;
    }));
  }
  const safe = (f: () => void) => { try { f(); } catch (e) { console.error("[mini] link listener failed", e); } };
  const startPing = (key: string, link: string, role: LinkRole) => {
    if (pings.has(key)) return;
    pings.set(key, setInterval(() => getBridge().post("link.ping", { link, role }), PING_MS));
  };
  const stopPing = (key: string) => { const t = pings.get(key); if (t) clearInterval(t); pings.delete(key); };

  return {
    consume(link, opts) {
      wire();
      const c = { status: { link, state: "down", reason: "no_provider" } as LinkStatus, subs: { status: new Set<(s: LinkStatus) => void>(), state: new Set<(d: unknown) => void>(), signal: new Set<(v: number[]) => void>() } };
      let set = consumers.get(link);
      if (!set) consumers.set(link, (set = new Set()));
      set.add(c);
      const hello = () => getBridge().post("link.hello", { link, role: "consumer", range: opts.range, features: opts.features ?? [] });
      hello();
      const key = `c:${link}:${++seq}`;
      startPing(key, link, "consumer");
      return {
        get status() { return c.status; },
        on(event: "status" | "state" | "signal", fn: (a: never) => void) { (c.subs[event] as Set<unknown>).add(fn); return () => { (c.subs[event] as Set<unknown>).delete(fn); }; },
        call<T>(name: string, args?: unknown, timeoutMs = 2500) {
          if (c.status.state !== "up") return Promise.reject(new MiniApiError("not_found", `${link} is not available (${c.status.reason ?? "down"}).`, 0, { reason: c.status.reason, unavailable: true }));
          const id = `lc${++seq}`;
          return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => { pendingCalls.delete(id); reject(new MiniApiError("timeout", `${link}: ${name} did not answer within ${timeoutMs} ms.`)); }, timeoutMs);
            pendingCalls.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
            getBridge().post("link.call", { id, link, name, ...(args === undefined ? {} : { args }) });
          });
        },
        close() { set!.delete(c); stopPing(key); getBridge().post("link.bye", { link, role: "consumer" }); },
      } as LinkConsumer;
    },
    provide(link, opts) {
      wire();
      providers.set(link, opts);
      const hello = () => getBridge().post("link.hello", { link, role: "provider", version: opts.version, features: opts.features ?? [] });
      hello();
      const key = `p:${link}`;
      startPing(key, link, "provider");
      let state: { v: unknown } | null = null, signal: number[] | null = null, queued = false;
      const flush = () => {
        queued = false;
        const b = getBridge();
        if (state) { const s = state; state = null; b.post("link.publish", { link, kind: "state", data: s.v }); }
        if (signal) { const v = signal; signal = null; b.post("link.publish", { link, kind: "signal", data: v }); }
      };
      const schedule = () => { if (!queued) { queued = true; nextFlush(flush); } };
      return {
        publish(data) { state = { v: data }; schedule(); },
        signal(values) { signal = values; schedule(); },
        close() { providers.delete(link); stopPing(key); getBridge().post("link.bye", { link, role: "provider" }); },
      };
    },
  };
}
