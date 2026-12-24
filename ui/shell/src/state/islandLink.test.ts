import { describe, expect, it } from "vitest";
import { heartbeat, LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

type Posted = Record<string, unknown>;
class Fake {
  t = 1000;
  timers: { at: number; fn: () => void }[] = [];
  raf: (() => void)[] = [];
  apps: BrokerApp[] = [];
  frames = new Map<string, BrokerFrame & { posted: Posted[]; answer: (name: string, args: unknown) => Promise<any> }>();
  frame(frameId: string, appId: string, answer: (name: string, args: unknown) => Promise<any> = async () => ({ output: null })) {
    const f = { frameId, appId, posted: [] as Posted[], answer, post(m: Posted) { this.posted.push(m); }, command(name: string, args: unknown) { return this.answer(name, args); } };
    this.frames.set(frameId, f);
    return f;
  }
  env = {
    now: () => this.t,
    apps: () => this.apps,
    frame: (id: string) => this.frames.get(id),
    schedule: (fn: () => void) => { this.raf.push(fn); },
    after: (ms: number, fn: () => void) => { const e = { at: this.t + ms, fn }; this.timers.push(e); return () => { this.timers = this.timers.filter((x) => x !== e); }; },
  };
  advance(ms: number) { this.t += ms; for (const e of this.timers.filter((x) => x.at <= this.t)) { this.timers = this.timers.filter((x) => x !== e); e.fn(); } }
  flush() { const q = this.raf; this.raf = []; q.forEach((f) => f()); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const voice: BrokerApp = { id: "dev.mini.voice", version: "1.2.0", enabled: true, provides: [{ id: "voice.session", version: "1.2.0", features: ["level-signal"] }] };
const island: BrokerApp = { id: "dev.mini.island", version: "1.0.0", enabled: true, consumes: [{ id: "voice.session", range: "^1.0.0" }], provides: [{ id: "island.activities", version: "1.0.0", features: ["actions"] }] };
const statusOf = (f: { posted: Posted[] }) => f.posted.filter((m) => m.type === "link.status").map((m) => `${m.state}${m.reason ? ":" + m.reason : ""}`);
const accept = (version = "1.2.0") => async (name: string) => (name === "link.open" ? { output: { accept: true, version, features: ["level-signal"] } } : { output: { ok: 1 } });

function setup(opts: { voiceAnswer?: (n: string, a: unknown) => Promise<any>; apps?: BrokerApp[] } = {}) {
  const fk = new Fake();
  fk.apps = opts.apps ?? [voice, island];
  const b = new LinkBroker(fk.env, { builtins: [{ link: "island.activities", version: "1.0.0", features: ["actions"] }] });
  const vf = fk.frame("v1", "dev.mini.voice", opts.voiceAnswer ?? accept());
  const bar = fk.frame("i1", "dev.mini.island");
  return { fk, b, vf, bar };
}
const provide = (b: LinkBroker, f: BrokerFrame, version = "1.2.0") => b.hello(f, { type: "link.hello", link: "voice.session", role: "provider", version, features: ["level-signal"] });
const consume = (b: LinkBroker, f: BrokerFrame, range = "^1.0.0") => b.hello(f, { type: "link.hello", link: "voice.session", role: "consumer", range, features: [] });

describe("LinkBroker", () => {
  it("opens the provider, then tells the consumer it is up, and relays state and signals", async () => {
    const { fk, b, vf, bar } = setup();
    provide(b, vf); consume(b, bar);
    await tick();
    expect(statusOf(bar)).toEqual(["up"]);
    b.publish("v1", { type: "link.publish", link: "voice.session", kind: "state", data: { phase: "listening" } });
    expect(bar.posted.at(-1)).toMatchObject({ type: "link.data", kind: "state", data: { phase: "listening" } });
    // signals are merged to the latest value per animation frame
    for (let i = 0; i < 5; i++) b.publish("v1", { type: "link.publish", link: "voice.session", kind: "signal", data: [i] });
    expect(bar.posted.filter((m) => m.kind === "signal")).toHaveLength(0);
    fk.flush();
    const sig = bar.posted.filter((m) => m.kind === "signal");
    expect(sig).toHaveLength(1);
    expect(sig[0]!.data).toEqual([4]);
    expect(b.stats.droppedSignals).toBe(4);
  });

  it("tells the shell every state a provider publishes, even with no consumer, and when it leaves (Talk and point follows Voice)", () => {
    const { b, vf } = setup();
    const seen: unknown[] = [];
    b.onState = (link, appId, data) => { seen.push([link, appId, data]); };
    provide(b, vf);
    b.publish("v1", { type: "link.publish", link: "voice.session", kind: "state", data: { phase: "listening" } });
    b.publish("v1", { type: "link.publish", link: "voice.session", kind: "signal", data: [0.5] });
    b.bye("v1", "voice.session", "provider");
    expect(seen).toEqual([["voice.session", "dev.mini.voice", { phase: "listening" }], ["voice.session", "dev.mini.voice", undefined]]);
  });

  it("replays the last state to a consumer that joins later", async () => {
    const { b, vf, bar } = setup();
    provide(b, vf);
    b.publish("v1", { type: "link.publish", link: "voice.session", kind: "state", data: { phase: "idle" } });
    consume(b, bar); await tick();
    expect(bar.posted.map((m) => m.type)).toEqual(["link.status", "link.data"]);
  });

  it("reports no_provider when nobody provides, then comes up when a provider arrives", async () => {
    const { b, vf, bar } = setup({ apps: [island] });
    consume(b, bar);
    expect(statusOf(bar)).toEqual(["down:no_provider"]);
    // the Voice app is installed later
    const fk = (b as any).env; fk.apps().push(voice);
    provide(b, vf); await tick();
    expect(statusOf(bar)).toEqual(["down:no_provider", "up"]);
  });

  it("reports incompatible when the provider is too old, and missing_features when a feature is absent", async () => {
    const old: BrokerApp = { ...voice, provides: [{ id: "voice.session", version: "0.9.0" }] };
    const { b, vf, bar } = setup({ apps: [old, island] });
    provide(b, vf, "0.9.0"); consume(b, bar); await tick();
    expect(statusOf(bar)).toEqual(["down:incompatible"]);
    const s2 = setup();
    provide(s2.b, s2.vf);
    s2.b.hello(s2.bar, { type: "link.hello", link: "voice.session", role: "consumer", range: "^1.0.0", features: ["wake-word"] });
    await tick();
    expect(statusOf(s2.bar)).toEqual(["down:missing_features"]);
  });

  it("refuses a frame whose app did not declare the role", async () => {
    const { b, bar } = setup({ apps: [{ id: "dev.mini.island", version: "1.0.0", enabled: true, provides: [], consumes: [] }, voice] });
    consume(b, bar);
    expect(statusOf(bar)).toEqual(["down:refused"]);
  });

  it("treats a first-party app on an older host (manifest fields dropped) as declared", async () => {
    const bare = (a: BrokerApp): BrokerApp => ({ id: a.id, version: a.version, enabled: true });
    const { b, vf, bar } = setup({ apps: [bare(voice), bare(island)] });
    provide(b, vf); consume(b, bar); await tick();
    expect(statusOf(bar)).toEqual(["up"]);
    // but an unknown app gets no such pass
    const x = setup({ apps: [bare({ ...voice, id: "com.evil.app" })] });
    x.fk.frame("e1", "com.evil.app");
    x.b.hello(x.fk.frames.get("e1")!, { type: "link.hello", link: "voice.session", role: "provider", version: "1.0.0", features: [] });
    expect(x.b.snapshot()).toHaveLength(0);
  });

  it("goes down with `timeout` when the provider never answers, and retries with a growing delay", async () => {
    let n = 0;
    const { fk, b, vf, bar } = setup({ voiceAnswer: async () => { n++; return { error: { code: "timeout" } }; } });
    provide(b, vf); consume(b, bar); await tick();
    expect(statusOf(bar)).toEqual(["down:timeout"]);
    fk.advance(1000); await tick();
    expect(n).toBe(2);
    fk.advance(2999); await tick();
    expect(n).toBe(2);
    fk.advance(1); await tick();
    expect(n).toBe(3);
    // statuses are not repeated while nothing changes
    expect(statusOf(bar)).toEqual(["down:timeout"]);
  });

  it("recovers on retry when the provider becomes ready", async () => {
    let ready = false;
    const { fk, b, vf, bar } = setup({ voiceAnswer: async () => (ready ? { output: { accept: true, version: "1.2.0" } } : { error: { code: "not_found" } }) });
    provide(b, vf); consume(b, bar); await tick();
    expect(statusOf(bar)).toEqual(["down:no_handler"]);
    ready = true; fk.advance(1000); await tick();
    expect(statusOf(bar)).toEqual(["down:no_handler", "up"]);
  });

  it("goes down when the provider leaves, is disabled, or stops pinging", async () => {
    for (const how of ["bye", "disabled", "stale", "frame"] as const) {
      const { fk, b, vf, bar } = setup();
      provide(b, vf); consume(b, bar); await tick();
      if (how === "bye") b.bye("v1", "voice.session", "provider");
      if (how === "disabled") { fk.apps = [{ ...voice, enabled: false }, island]; b.appsChanged(); }
      if (how === "stale") { fk.advance(5000); b.ping("i1", "voice.session", "consumer"); fk.advance(5001); b.tick(); }
      if (how === "frame") b.frameGone("v1");
      const last = statusOf(bar).at(-1);
      expect(last, how).toMatch(/^down:/);
      expect(last).toBe({ bye: "down:stopped", disabled: "down:disabled", stale: "down:crashed", frame: "down:stopped" }[how]);
    }
  });

  it("connects both again when they are heard after a long silence, as after sleep, and not once they left", async () => {
    const { fk, b, vf, bar } = setup();
    provide(b, vf); consume(b, bar); await tick();
    // The computer slept: everybody was silent, and the first thing to run is the sweep.
    fk.t += 3_600_000; b.tick(); await tick();
    expect(b.provider("voice.session")).toBeNull();
    b.ping("v1", "voice.session", "provider"); b.ping("i1", "voice.session", "consumer"); await tick();
    expect(statusOf(bar).at(-1)).toBe("up");
    b.publish("v1", { type: "link.publish", link: "voice.session", kind: "state", data: { phase: "off" } });
    expect(bar.posted.at(-1)).toMatchObject({ type: "link.data", data: { phase: "off" } });
    fk.t += 20_000; b.tick();
    b.bye("v1", "voice.session", "provider"); b.frameGone("i1");
    b.ping("v1", "voice.session", "provider"); b.ping("i1", "voice.session", "consumer"); await tick();
    expect(b.provider("voice.session")).toBeNull();
    // Another app's frame cannot use what one said before it.
    b.ping("x1", "voice.session", "provider");
    expect(b.provider("voice.session")).toBeNull();
  });

  it("keeps the island app while this window was away: its silence then says nothing, and a real crash is still noticed", async () => {
    const { fk, b, vf } = setup();
    const seen: string[] = [];
    b.onChange = () => { seen.push(b.provider("voice.session") ? "up" : "gone"); };
    provide(b, vf); await tick();
    const beat = heartbeat(b);
    beat(fk.t); fk.t += 1000; b.ping("v1", "voice.session", "provider"); beat(fk.t);
    seen.length = 0;
    // An hour hidden or asleep, no ping, and the first thing to run is the sweep.
    fk.t += 3_600_000; beat(fk.t);
    expect(seen).toEqual([]);
    expect(b.provider("voice.session")).not.toBeNull();
    // It is awake and still says nothing: gone after the usual time.
    for (let i = 0; i < 12; i += 1) { fk.t += 1000; beat(fk.t); }
    expect(b.provider("voice.session")).toBeNull();
    expect(seen.at(-1)).toBe("gone");
  });

  it("answers calls by relaying them to the provider, with an error when the link is down", async () => {
    const { b, vf, bar } = setup({ voiceAnswer: async (name, args) => (name === "link.open" ? { output: { accept: true, version: "1.2.0" } } : { output: { echoed: (args as any).name } }) });
    await b.call("i1", { type: "link.call", id: "c0", link: "voice.session", name: "end", args: null });
    expect(bar.posted.at(-1)).toMatchObject({ type: "link.result", re: "c0", ok: false });
    provide(b, vf); consume(b, bar); await tick();
    await b.call("i1", { type: "link.call", id: "c1", link: "voice.session", name: "end", args: null });
    expect(bar.posted.at(-1)).toMatchObject({ type: "link.result", re: "c1", ok: true, output: { echoed: "end" } });
  });

  it("maps a provider error or timeout on a call to an error result", async () => {
    let fail: any = { error: { code: "invalid_input", message: "no" } };
    const { b, vf, bar } = setup({ voiceAnswer: async (n) => (n === "link.open" ? { output: { accept: true, version: "1.2.0" } } : fail) });
    provide(b, vf); consume(b, bar); await tick();
    await b.call("i1", { type: "link.call", id: "c1", link: "voice.session", name: "x", args: null });
    expect(bar.posted.at(-1)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    fail = new Promise(() => {}); // never answered
    const rejecting = { error: { code: "timeout" } };
    fail = rejecting;
    await b.call("i1", { type: "link.call", id: "c2", link: "voice.session", name: "x", args: null });
    expect(bar.posted.at(-1)).toMatchObject({ ok: false, error: { code: "timeout" } });
  });

  it("rate limits a provider that floods state", async () => {
    const { b, vf, bar } = setup();
    provide(b, vf); consume(b, bar); await tick();
    for (let i = 0; i < 400; i++) b.publish("v1", { type: "link.publish", link: "voice.session", kind: "state", data: { i } });
    expect(bar.posted.filter((m) => m.kind === "state").length).toBe(150);
    expect(b.stats.rateLimited).toBe(250);
  });

  it("thins a signal source faster than the display instead of cutting it off for the rest of the second", async () => {
    const { fk, b, vf, bar } = setup();
    provide(b, vf); consume(b, bar); await tick();
    // 250 a second for three seconds on a 60 Hz display: one flush per 16.7 ms frame, each second still has most of its frames
    const sig = () => bar.posted.filter((m) => m.kind === "signal").length;
    let sent = 0, frames = 0;
    const perSecond: number[] = [];
    for (let ms = 0, before = sig(), next = 0; ms < 3000; ms += 4) {
      fk.t = 1000 + ms;
      b.publish("v1", { type: "link.publish", link: "voice.session", kind: "signal", data: [(sent++ % 100) / 100] });
      if (ms >= next) { fk.flush(); frames++; next += 1000 / 60; }
      if ((ms + 4) % 1000 === 0) { perSecond.push(sig() - before); before = sig(); }
    }
    expect(perSecond).toHaveLength(3);
    for (const n of perSecond) { expect(n).toBeGreaterThan(55); expect(n).toBeLessThanOrEqual(61); }
    expect(b.stats.rateLimited).toBe(0);
    expect(sent).toBe(750);
    expect(frames).toBeGreaterThan(170);
  });

  it("ignores publishes from a frame that never said hello", () => {
    const { b } = setup();
    b.publish("zz", { type: "link.publish", link: "voice.session", kind: "state", data: 1 });
    expect(b.stats.dropped).toBe(1);
  });

  it("offers the built-in presenter for island.activities until the Island app is live, then prefers the app", async () => {
    const { b } = setup();
    expect(b.provider("island.activities")).toMatchObject({ appId: "core.builtin" });
    const fk = new Fake(); fk.apps = [island];
    const b2 = new LinkBroker(fk.env, { builtins: [{ link: "island.activities", version: "1.0.0", features: ["actions"] }] });
    const f = fk.frame("i1", "dev.mini.island");
    b2.hello(f, { type: "link.hello", link: "island.activities", role: "provider", version: "1.0.0", features: ["actions", "voice-surface"] });
    expect(b2.provider("island.activities")).toMatchObject({ appId: "dev.mini.island", frameId: "i1" });
    // it crashes (no pings): the built-in takes over again
    fk.advance(10_001); b2.tick();
    expect(b2.provider("island.activities")).toMatchObject({ appId: "core.builtin" });
  });

  it("an app loaded anew in the same frame is opened again, and a consumer loaded anew leaves nothing open behind", async () => {
    const calls: string[] = [];
    const { b, vf, bar } = setup({ voiceAnswer: async (name) => { calls.push(name); return accept()(name); } });
    provide(b, vf); consume(b, bar); await tick();
    provide(b, vf); await tick(); // updated: the new code has heard of nobody
    expect(calls).toEqual(["link.open", "link.open"]);
    expect(statusOf(bar)).toEqual(["up", "down:stopped", "up"]);
    consume(b, bar); await tick();
    expect(calls).toEqual(["link.open", "link.open", "link.close", "link.open"]);
    expect(statusOf(bar).at(-1)).toBe("up");
  });

  it("notifies the shell when providers change", async () => {
    const { b, vf } = setup();
    let n = 0; b.onChange = () => n++;
    provide(b, vf); b.bye("v1", "voice.session", "provider");
    expect(n).toBe(2);
  });
});
