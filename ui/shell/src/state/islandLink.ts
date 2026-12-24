// The shell's link broker (docs/INTEGRATION.md): connects an app that consumes an interface to the app that provides it.
// Pure logic with the browser parts injected, so it runs under plain vitest with fake frames.
//
//   • Static check: the manifests (`provides` / `consumes`) say who may play which role and which versions fit.
//   • Runtime handshake: a frame says `link.hello` for a role; the broker asks the chosen provider frame `link.open` (a command,
//     answered within `openTimeoutMs`), and only then tells the consumer `link.status {state: "up"}`.
//   • Data plane: provider state and signals are relayed to the consumers bound to it; signals are merged to one per frame.
//   • Failure: a bye, a missed heartbeat, a disabled or removed app, a refused or unanswered open all end in
//     `link.status {state: "down", reason}`, and the broker tries again (another provider first) with a growing delay.
//   • Nothing is shared: each side only ever sees messages the broker validated and forwarded.
import { resolveProvider, satisfies, type DownReason, type LinkIn, type ProviderCandidate } from "@mini/sdk/link";

export interface BrokerApp {
  id: string;
  version: string;
  enabled: boolean;
  provides?: { id: string; version: string; features?: string[] }[];
  consumes?: { id: string; range: string; optional?: boolean; features?: string[] }[];
}
export interface BrokerFrame {
  frameId: string;
  appId: string;
  post(msg: Record<string, unknown>): void;
  /** Send a shell → app `command` and wait for its `commandResult`. */
  command(name: string, args: unknown, timeoutMs: number): Promise<{ output?: unknown; error?: { code?: string; message?: string } }>;
}
export interface Builtin { link: string; version: string; features: string[] }
export interface BrokerEnv {
  now(): number;
  apps(): BrokerApp[];
  frame(frameId: string): BrokerFrame | undefined;
  /** Run `fn` once, soon (an animation frame). */
  schedule(fn: () => void): void;
  after(ms: number, fn: () => void): () => void;
}
export interface BrokerOptions { openTimeoutMs?: number; callTimeoutMs?: number; staleMs?: number; retryMs?: number[]; builtins?: Builtin[]; maxPublishPerSec?: number; maxSignalsPerSec?: number; maxCallsPerSec?: number }

/** First-party apps whose manifests were read by a host that drops `provides` / `consumes`: assumed to declare these. */
export const INFERRED: Record<string, { provides?: [string, string, string[]][]; consumes?: [string, string][] }> = {
  "dev.mini.voice": { provides: [["voice.session", "1.0.0", ["level-signal"]]], consumes: [["voice.session", "^1.0.0"]] },
  "dev.mini.island": { provides: [["island.activities", "1.0.0", ["actions", "expanded", "compact", "voice-surface"]]], consumes: [["voice.session", "^1.0.0"]] },
};

interface Reg {
  frameId: string;
  appId: string;
  link: string;
  role: "provider" | "consumer";
  lastSeen: number;
  // provider
  version?: string;
  features?: string[];
  lastState?: unknown;
  // consumer
  range?: string;
  want?: string[];
  state?: "down" | "opening" | "up";
  reason?: DownReason;
  bound?: { frameId: string; appId: string; version: string; features: string[] };
  attempts?: number;
  cancelRetry?: () => void;
  pendingSignal?: number[];
  buckets?: { t: number; pub: number; sig: number; calls: number };
}

const key = (frameId: string, link: string, role: string) => `${frameId}|${link}|${role}`;

export class LinkBroker {
  private regs = new Map<string, Reg>();
  /** What the frames that fell silent had said: a computer that slept or stood still has not lost its apps, and they say hello only once. */
  private silent = new Map<string, Extract<LinkIn, { type: "link.hello" }>>();
  readonly stats = { relayedState: 0, relayedSignals: 0, droppedSignals: 0, dropped: 0, rateLimited: 0 };
  private flushing = false;
  private o: Required<Omit<BrokerOptions, "builtins">> & { builtins: Builtin[] };
  /** Called when the set of live providers changes (the shell re-reads which presenter to use). */
  onChange: () => void = () => {};
  /** Called with every state a provider publishes, and with `undefined` when a provider that had published goes away (the shell follows Voice's session for Talk and point). */
  onState: (link: string, appId: string, data: unknown) => void = () => {};

  constructor(private env: BrokerEnv, opts: BrokerOptions = {}) {
    this.o = { openTimeoutMs: 2500, callTimeoutMs: 2500, staleMs: 10_000, retryMs: [1000, 3000, 10_000, 30_000], builtins: [], maxPublishPerSec: 150, maxSignalsPerSec: 1000, maxCallsPerSec: 30, ...opts };
  }

  // ------------------------------------------------------------ declared roles
  private declared(appId: string, link: string, role: "provider" | "consumer"): boolean {
    const app = this.env.apps().find((a) => a.id === appId);
    if (!app) return false;
    const list = role === "provider" ? app.provides : app.consumes;
    if (list?.some((x) => x.id === link)) return true;
    // An older host drops the fields; then only the first-party apps we know are taken at their word.
    if (!app.provides && !app.consumes) { const i = INFERRED[appId]; return !!(role === "provider" ? i?.provides?.some((x) => x[0] === link) : i?.consumes?.some((x) => x[0] === link)); }
    return false;
  }
  private manifestProviders(link: string): ProviderCandidate[] {
    const out: ProviderCandidate[] = [];
    for (const a of this.env.apps()) {
      const d = a.provides?.find((x) => x.id === link) ?? (!a.provides && !a.consumes ? INFERRED[a.id]?.provides?.filter((x) => x[0] === link).map((x) => ({ id: x[0], version: x[1], features: x[2] }))[0] : undefined);
      if (d) out.push({ appId: a.id, version: d.version, features: d.features ?? [], enabled: a.enabled });
    }
    return out;
  }
  private liveProviders(link: string): { cand: ProviderCandidate; reg?: Reg }[] {
    const now = this.env.now();
    const out: { cand: ProviderCandidate; reg?: Reg }[] = [];
    for (const r of this.regs.values()) {
      if (r.role !== "provider" || r.link !== link || now - r.lastSeen > this.o.staleMs) continue;
      const app = this.env.apps().find((a) => a.id === r.appId);
      if (!app?.enabled) continue;
      out.push({ cand: { appId: r.appId, version: r.version!, features: r.features ?? [], enabled: true }, reg: r });
    }
    for (const b of this.o.builtins) if (b.link === link) out.push({ cand: { appId: "core.builtin", version: b.version, features: b.features, enabled: true } });
    return out;
  }

  /** The app (or the shell's built-in) that currently provides `link` at a version in `range`; the Island app is preferred over the built-in. */
  provider(link: string, range = "*", features: string[] = []): { appId: string; version: string; features: string[]; frameId?: string } | null {
    const live = this.liveProviders(link);
    const apps = live.filter((x) => x.reg);
    const pool = apps.length ? apps : live;
    const r = resolveProvider(range, features, pool.map((x) => x.cand));
    if (r.state !== "up") {
      if (apps.length && live.some((x) => !x.reg)) { const b = resolveProvider(range, features, live.filter((x) => !x.reg).map((x) => x.cand)); if (b.state === "up") return { ...b.provider, frameId: undefined }; }
      return null;
    }
    const hit = pool.find((x) => x.cand.appId === r.provider.appId && x.cand.version === r.provider.version);
    return { ...r.provider, frameId: hit?.reg?.frameId };
  }

  // ------------------------------------------------------------ messages from frames
  hello(frame: BrokerFrame, msg: Extract<LinkIn, { type: "link.hello" }>) {
    if (!this.declared(frame.appId, msg.link, msg.role)) { frame.post({ type: "link.status", link: msg.link, state: "down", reason: "refused" }); return; }
    const k = key(frame.frameId, msg.link, msg.role);
    // The same frame again: its app was loaded anew (updated, or reloaded), and knows nothing of who was on the other side. The old
    // side ends first, so that a provider is asked to open again and is told that a consumer it had is gone.
    this.remove(k, "stopped");
    this.silent.delete(k);
    const reg: Reg = { frameId: frame.frameId, appId: frame.appId, link: msg.link, role: msg.role, lastSeen: this.env.now(), buckets: { t: this.env.now(), pub: 0, sig: 0, calls: 0 } };
    if (msg.role === "provider") { reg.version = msg.version; reg.features = msg.features; }
    else { reg.range = msg.range; reg.want = msg.features; reg.state = "down"; reg.attempts = 0; }
    this.regs.set(k, reg);
    this.reconcile();
    this.onChange();
  }
  bye(frameId: string, link: string, role: "provider" | "consumer") { this.silent.delete(key(frameId, link, role)); if (this.remove(key(frameId, link, role), "stopped")) this.onChange(); }
  ping(frameId: string, link: string, role: "provider" | "consumer") {
    const k = key(frameId, link, role), r = this.regs.get(k);
    if (r) { r.lastSeen = this.env.now(); return; }
    // Heard again after it was taken for gone: it is connected as when it first said hello.
    const was = this.silent.get(k), frame = this.env.frame(frameId);
    if (was && frame) this.hello(frame, was);
  }
  /** A frame went away (unmounted, reloaded, its app stopped). */
  frameGone(frameId: string, reason: DownReason = "stopped") {
    let any = false;
    for (const k of [...this.silent.keys()]) if (k.startsWith(`${frameId}|`)) this.silent.delete(k);
    for (const [k, r] of [...this.regs]) if (r.frameId === frameId) any = this.remove(k, reason) || any;
    if (any) this.onChange();
  }
  /** Manifests or enabled flags changed. */
  appsChanged() {
    for (const [k, r] of [...this.regs]) {
      const app = this.env.apps().find((a) => a.id === r.appId);
      if (!app || !app.enabled) this.remove(k, "disabled");
    }
    this.reconcile();
    this.onChange();
  }
  /**
   * This window was away (hidden, or the computer slept) and the frames' clocks stood still with it, so what they did not say
   * meanwhile says nothing about them: each has the usual time again from now. Without it the sweep on the way back takes a
   * healthy Island app for a crashed one, and the shell's own island flashes in the top bar until the next ping.
   */
  awake() {
    const now = this.env.now();
    for (const r of this.regs.values()) r.lastSeen = now;
  }
  /** Heartbeat sweep: a frame that stopped pinging is treated as crashed. Call about once a second. */
  tick() {
    const now = this.env.now();
    let changed = false;
    for (const [k, r] of [...this.regs]) {
      if (!this.env.frame(r.frameId)) changed = this.remove(k, "stopped") || changed; // the iframe is gone (closed, reloaded)
      else if (now - r.lastSeen > this.o.staleMs) {
        this.silent.set(k, r.role === "provider" ? { type: "link.hello", link: r.link, role: "provider", version: r.version ?? "", features: r.features ?? [] } : { type: "link.hello", link: r.link, role: "consumer", range: r.range ?? "", features: r.want ?? [] });
        changed = this.remove(k, "crashed") || changed;
      }
    }
    for (const k of [...this.silent.keys()]) if (!this.env.frame(k.slice(0, k.indexOf("|")))) this.silent.delete(k);
    if (changed) { this.reconcile(); this.onChange(); }
  }

  private remove(k: string, reason: DownReason): boolean {
    const r = this.regs.get(k);
    if (!r) return false;
    this.regs.delete(k);
    r.cancelRetry?.();
    if (r.role === "consumer") {
      if (r.bound) this.env.frame(r.bound.frameId)?.command("link.close", { link: r.link, consumer: { appId: r.appId } }, 500).catch(() => {});
    } else {
      if (r.lastState !== undefined) this.onState(r.link, r.appId, undefined);
      for (const c of this.regs.values()) if (c.role === "consumer" && c.link === r.link && c.bound?.frameId === r.frameId) this.setDown(c, reason);
    }
    this.reconcile();
    return true;
  }

  private setDown(c: Reg, reason: DownReason) {
    const changed = c.state !== "down" || c.reason !== reason;
    c.state = "down"; c.reason = reason; c.bound = undefined;
    if (changed) this.env.frame(c.frameId)?.post({ type: "link.status", link: c.link, state: "down", reason });
  }

  // ------------------------------------------------------------ matching consumers with providers
  private reconcile() {
    for (const c of this.regs.values()) {
      if (c.role !== "consumer" || c.state === "opening") continue;
      const best = this.provider(c.link, c.range, c.want);
      if (c.state === "up" && best && c.bound && (best.frameId ?? "builtin") === (c.bound.frameId || "builtin") && best.version === c.bound.version) continue;
      if (c.state === "up" && c.bound && (!best || (best.frameId ?? "builtin") !== (c.bound.frameId || "builtin"))) {
        // our provider is gone or a better one appeared; the stale binding is dropped
        if (!best || !this.regs.get(key(c.bound.frameId, c.link, "provider"))) this.setDown(c, "stopped");
        else continue;
      }
      if (!best) {
        const m = resolveProvider(c.range!, c.want ?? [], this.manifestProviders(c.link));
        this.setDown(c, m.state === "up" ? (c.state === "down" && c.reason ? c.reason : "stopped") : m.reason);
        continue;
      }
      if (!best.frameId) { this.bind(c, { frameId: "", appId: best.appId, version: best.version, features: best.features }); continue; }
      void this.open(c, best as { appId: string; version: string; features: string[]; frameId: string });
    }
  }

  private bind(c: Reg, to: NonNullable<Reg["bound"]>) {
    c.state = "up"; c.reason = undefined; c.bound = to; c.attempts = 0;
    const f = this.env.frame(c.frameId);
    f?.post({ type: "link.status", link: c.link, state: "up", peer: { appId: to.appId, version: to.version, features: to.features } });
    const p = to.frameId ? this.regs.get(key(to.frameId, c.link, "provider")) : undefined;
    if (p && p.lastState !== undefined) f?.post({ type: "link.data", link: c.link, kind: "state", data: p.lastState });
  }

  private async open(c: Reg, p: { appId: string; version: string; features: string[]; frameId: string }) {
    const pf = this.env.frame(p.frameId);
    if (!pf) { this.setDown(c, "stopped"); return; }
    c.state = "opening";
    const app = this.env.apps().find((a) => a.id === c.appId);
    let answer: Awaited<ReturnType<BrokerFrame["command"]>>;
    try { answer = await pf.command("link.open", { link: c.link, consumer: { appId: c.appId, version: app?.version ?? "0.0.0" }, range: c.range, features: c.want ?? [] }, this.o.openTimeoutMs); }
    catch { answer = { error: { code: "timeout" } }; }
    if (this.regs.get(key(c.frameId, c.link, "consumer")) !== c) return; // the consumer left meanwhile
    const out = (answer.output ?? {}) as { accept?: boolean; version?: string; features?: string[]; reason?: string };
    if (!answer.error && out.accept === true && typeof out.version === "string" && satisfies(out.version, c.range!)) {
      this.bind(c, { frameId: p.frameId, appId: p.appId, version: out.version, features: Array.isArray(out.features) ? out.features : p.features });
      return;
    }
    c.state = "down";
    const code = answer.error?.code;
    const reason: DownReason = code === "timeout" ? "timeout" : code === "not_found" || out.reason === "no_handler" ? "no_handler" : out.accept === true ? "incompatible" : "refused";
    this.setDown(c, reason);
    // try again later (a provider that was still starting, a hiccup); the delay grows and stops at the last step
    const n = c.attempts ?? 0;
    c.attempts = n + 1;
    const delay = this.o.retryMs[Math.min(n, this.o.retryMs.length - 1)]!;
    c.cancelRetry = this.env.after(delay, () => { c.cancelRetry = undefined; if (this.regs.get(key(c.frameId, c.link, "consumer")) === c && c.state === "down") this.reconcile(); });
  }

  // ------------------------------------------------------------ data plane
  // State is relayed message for message, so it has the tight cap. A signal is merged to one per frame whatever the source does, so its cap
  // is only an abuse guard: a source faster than the display (250 a second measured) must be thinned, never cut off for the rest of the second.
  private allow(r: Reg, what: "pub" | "sig" | "calls"): boolean {
    const b = r.buckets!, now = this.env.now();
    if (now - b.t >= 1000) { b.t = now; b.pub = 0; b.sig = 0; b.calls = 0; }
    const max = what === "pub" ? this.o.maxPublishPerSec : what === "sig" ? this.o.maxSignalsPerSec : this.o.maxCallsPerSec;
    if (b[what] >= max) { this.stats.rateLimited++; return false; }
    b[what]++;
    return true;
  }
  private consumersOf(p: Reg) { return [...this.regs.values()].filter((c) => c.role === "consumer" && c.link === p.link && c.state === "up" && c.bound?.frameId === p.frameId); }

  publish(frameId: string, msg: Extract<LinkIn, { type: "link.publish" }>) {
    const p = this.regs.get(key(frameId, msg.link, "provider"));
    if (!p) { this.stats.dropped++; return; }
    p.lastSeen = this.env.now();
    if (!this.allow(p, msg.kind === "state" ? "pub" : "sig")) return;
    if (msg.kind === "state") {
      p.lastState = msg.data;
      this.onState(p.link, p.appId, msg.data);
      for (const c of this.consumersOf(p)) { this.env.frame(c.frameId)?.post({ type: "link.data", link: p.link, kind: "state", data: msg.data }); this.stats.relayedState++; }
      return;
    }
    for (const c of this.consumersOf(p)) {
      if (c.pendingSignal) this.stats.droppedSignals++; // a newer value replaces one the consumer's frame never got to see
      c.pendingSignal = msg.data;
    }
    if (!this.flushing) { this.flushing = true; this.env.schedule(() => this.flushSignals()); }
  }
  private flushSignals() {
    this.flushing = false;
    for (const c of this.regs.values()) {
      if (c.role !== "consumer" || !c.pendingSignal) continue;
      const v = c.pendingSignal; c.pendingSignal = undefined;
      if (c.state === "up") { this.env.frame(c.frameId)?.post({ type: "link.data", link: c.link, kind: "signal", data: v }); this.stats.relayedSignals++; }
    }
  }
  /** The last state a provider published (for the shell's own use, e.g. to size the island). */
  lastState(link: string): unknown { for (const r of this.regs.values()) if (r.role === "provider" && r.link === link && r.lastState !== undefined) return r.lastState; return undefined; }

  async call(frameId: string, msg: Extract<LinkIn, { type: "link.call" }>) {
    const c = this.regs.get(key(frameId, msg.link, "consumer"));
    const reply = (m: Record<string, unknown>) => this.env.frame(frameId)?.post({ type: "link.result", re: msg.id, ...m });
    if (!c || c.state !== "up" || !c.bound) return reply({ ok: false, error: { code: "not_found", message: `${msg.link} is not available.` } });
    c.lastSeen = this.env.now();
    if (!this.allow(c, "calls")) return reply({ ok: false, error: { code: "conflict", message: "Too many calls." } });
    const pf = c.bound.frameId ? this.env.frame(c.bound.frameId) : undefined;
    if (!pf) return reply({ ok: false, error: { code: "not_found", message: `${msg.link} is not available.` } });
    let r: Awaited<ReturnType<BrokerFrame["command"]>>;
    try { r = await pf.command("link.call", { link: msg.link, name: msg.name, args: msg.args, from: { appId: c.appId } }, this.o.callTimeoutMs); } catch { r = { error: { code: "timeout", message: "The other app did not answer." } }; }
    if (r.error) reply({ ok: false, error: { code: r.error.code === "timeout" ? "timeout" : r.error.code ?? "upstream_error", message: r.error.message ?? "The other app could not do that." } });
    else reply({ ok: true, output: r.output ?? null });
  }

  /** For tests and diagnostics. */
  snapshot() { return [...this.regs.values()].map((r) => ({ frame: r.frameId, app: r.appId, link: r.link, role: r.role, state: r.state, reason: r.reason, bound: r.bound?.appId })); }
}

/** A sweep this long after the last one means that this window's own clock stood still: it was hidden, or the computer slept. */
export const AWAY_MS = 5000;
/** The once-a-second sweep. After a gap the frames are given their time again before any is taken for gone. */
export function heartbeat(b: Pick<LinkBroker, "tick" | "awake">): (now: number) => void {
  let last: number | null = null;
  return (now) => {
    if (last !== null && now - last > AWAY_MS) b.awake();
    last = now;
    b.tick();
  };
}
