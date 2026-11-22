import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Bridge } from "../src/bridge";
import { compareVersions, makeLink, parseLinkMessage, parseVersion, resolveProvider, satisfies, validRange, type ProviderCandidate } from "../src/link";
import { makeShell, INIT } from "./harness";

const doc = JSON.parse(readFileSync(new URL("../contract/link-ranges.cases.json", import.meta.url), "utf8")) as { cases: { range: string; version: string; valid?: boolean; matches?: boolean }[] };

describe("version ranges: the cases the Rust side is checked against too", () => {
  for (const c of doc.cases) {
    it(`${c.version} in "${c.range}"`, () => {
      if (c.valid !== undefined) expect(validRange(c.range)).toBe(c.valid);
      if (c.matches !== undefined) expect(satisfies(c.version, c.range)).toBe(c.matches);
    });
  }
  it("compares like semver", () => {
    const v = (s: string) => parseVersion(s)!;
    expect(compareVersions(v("1.0.0"), v("1.0.0-rc.1"))).toBe(1);
    expect(compareVersions(v("1.0.0-alpha"), v("1.0.0-alpha.1"))).toBe(-1);
    expect(compareVersions(v("1.0.0-alpha.2"), v("1.0.0-alpha.10"))).toBe(-1);
    expect(compareVersions(v("1.0.0+a"), v("1.0.0+b"))).toBe(0);
    expect(compareVersions(v("1.2.10"), v("1.2.9"))).toBe(1);
  });
});

const cand = (appId: string, version: string, extra: Partial<ProviderCandidate> = {}): ProviderCandidate => ({ appId, version, features: [], enabled: true, ...extra });
describe("resolveProvider: why a link is down", () => {
  it("up with the highest compatible version, ties by app id", () => {
    expect(resolveProvider("^1.0.0", [], [cand("b", "1.2.0"), cand("a", "1.4.0"), cand("c", "2.0.0")])).toEqual({ state: "up", provider: cand("a", "1.4.0") });
    expect(resolveProvider("^1.0.0", [], [cand("b", "1.0.0"), cand("a", "1.0.0")])).toMatchObject({ provider: { appId: "a" } });
  });
  it("names the fix", () => {
    expect(resolveProvider("^1.0.0", [], [])).toEqual({ state: "down", reason: "no_provider" });
    expect(resolveProvider("^1.0.0", [], [cand("a", "1.0.0", { enabled: false })])).toEqual({ state: "down", reason: "disabled" });
    expect(resolveProvider("^2.0.0", [], [cand("a", "1.9.0")])).toEqual({ state: "down", reason: "incompatible" });
    expect(resolveProvider("^1.2.0", [], [cand("a", "1.1.0")])).toEqual({ state: "down", reason: "incompatible" });
    expect(resolveProvider("^1.0.0", ["level-signal"], [cand("a", "1.0.0", { features: ["x"] })])).toEqual({ state: "down", reason: "missing_features" });
    expect(resolveProvider("^1.0.0", ["level-signal"], [cand("a", "1.0.0", { features: ["level-signal"] })])).toMatchObject({ state: "up" });
  });
  it("a disabled newer provider does not hide an enabled older one that fits", () => {
    expect(resolveProvider("^1.0.0", [], [cand("new", "1.9.0", { enabled: false }), cand("old", "1.0.0")])).toMatchObject({ provider: { appId: "old" } });
  });
});

describe("parseLinkMessage drops anything malformed", () => {
  const m = (o: Record<string, unknown>) => parseLinkMessage({ mini: 1, ...o });
  it("accepts well-formed messages", () => {
    expect(m({ type: "link.hello", link: "voice.session", role: "provider", version: "1.0.0", features: ["a"] })).toMatchObject({ role: "provider" });
    expect(m({ type: "link.hello", link: "voice.session", role: "consumer", range: "^1.0.0" })).toMatchObject({ role: "consumer", features: [] });
    expect(m({ type: "link.publish", link: "voice.session", kind: "signal", data: [0.1, 0.2] })).toBeTruthy();
    expect(m({ type: "link.publish", link: "voice.session", kind: "state", data: { a: 1 } })).toBeTruthy();
    expect(m({ type: "link.call", id: "c1", link: "voice.session", name: "done" })).toMatchObject({ args: null });
    expect(m({ type: "link.ping", link: "voice.session", role: "consumer" })).toBeTruthy();
  });
  it("rejects bad ids, versions, ranges, sizes and numbers", () => {
    expect(m({ type: "link.hello", link: "Voice", role: "provider", version: "1.0.0" })).toBeNull();
    expect(m({ type: "link.hello", link: "voice.session", role: "provider", version: "1.0" })).toBeNull();
    expect(m({ type: "link.hello", link: "voice.session", role: "consumer", range: "1.x" })).toBeNull();
    expect(m({ type: "link.hello", link: "voice.session", role: "boss", version: "1.0.0" })).toBeNull();
    expect(m({ type: "link.hello", link: "voice.session", role: "provider", version: "1.0.0", features: ["BAD"] })).toBeNull();
    expect(m({ type: "link.publish", link: "voice.session", kind: "signal", data: [NaN] })).toBeNull();
    expect(m({ type: "link.publish", link: "voice.session", kind: "signal", data: new Array(17).fill(0) })).toBeNull();
    expect(m({ type: "link.publish", link: "voice.session", kind: "signal", data: [] })).toBeNull();
    expect(m({ type: "link.publish", link: "voice.session", kind: "state", data: "x".repeat(9000) })).toBeNull();
    expect(m({ type: "link.call", id: "", link: "voice.session", name: "done" })).toBeNull();
    expect(m({ type: "link.call", id: "c", link: "voice.session", name: "bad name" })).toBeNull();
    expect(m({ type: "link.nope", link: "voice.session" })).toBeNull();
    expect(parseLinkMessage({ mini: 2, type: "link.ping", link: "a.b", role: "provider" })).toBeNull();
    expect(parseLinkMessage(null)).toBeNull();
  });
});

async function pair() {
  const shell = makeShell();
  const b = new Bridge(shell.bridge);
  await b.handshake(500);
  const handlers = new Map<string, (a: unknown) => unknown>();
  const link = makeLink(() => b, (n, f) => { handlers.set(n, f); return () => handlers.delete(n); });
  const posts = () => shell.fromApp.filter((x) => String(x.type).startsWith("link."));
  const tick = () => new Promise((r) => setTimeout(r, 30));
  return { shell, link, handlers, posts, tick };
}

describe("client", () => {
  it("a consumer says hello, follows link.status and gets state and signals", async () => {
    const { shell, link, posts, tick } = await pair();
    const c = link.consume("voice.session", { range: "^1.0.0" });
    await tick();
    expect(posts()[0]).toMatchObject({ type: "link.hello", link: "voice.session", role: "consumer", range: "^1.0.0" });
    expect(c.status).toMatchObject({ state: "down", reason: "no_provider" });
    const seen: string[] = [];
    c.on("status", (s) => seen.push(s.state)); c.on("state", (d: any) => seen.push(`state:${d.face}`)); c.on("signal", (v) => seen.push(`signal:${v[0]}`));
    shell.send({ type: "link.status", link: "voice.session", state: "up", peer: { appId: "dev.mini.voice", version: "1.1.0", features: ["level-signal"] } });
    shell.send({ type: "link.data", link: "voice.session", kind: "state", data: { face: "listening" } });
    shell.send({ type: "link.data", link: "voice.session", kind: "signal", data: [0.5] });
    shell.send({ type: "link.data", link: "other.thing", kind: "signal", data: [9] });
    await tick();
    expect(seen).toEqual(["up", "state:listening", "signal:0.5"]);
    expect(c.status.peer?.version).toBe("1.1.0");
  });
  it("call rejects at once while down, resolves with the answer, times out when nobody answers", async () => {
    const { shell, link, posts, tick } = await pair();
    const c = link.consume("voice.session", { range: "^1.0.0" });
    await expect(c.call("done")).rejects.toMatchObject({ detail: { unavailable: true, reason: "no_provider" } });
    shell.send({ type: "link.status", link: "voice.session", state: "up" });
    await tick();
    const p = c.call("done", { x: 1 });
    await tick();
    const call = posts().find((x) => x.type === "link.call")!;
    expect(call).toMatchObject({ link: "voice.session", name: "done", args: { x: 1 } });
    shell.send({ type: "link.result", re: call.id, ok: true, output: { ended: true } });
    await expect(p).resolves.toEqual({ ended: true });
    await expect(c.call("slow", undefined, 40)).rejects.toMatchObject({ code: "timeout" });
    const p2 = c.call("bad");
    await tick();
    const bad = posts().filter((x) => x.type === "link.call").at(-1)!;
    shell.send({ type: "link.result", re: bad.id, ok: false, error: { code: "not_found", message: "no such control" } });
    await expect(p2).rejects.toMatchObject({ code: "not_found", message: "no such control" });
  });
  it("a provider answers link.open and link.call through command handlers and coalesces publishes to one per frame", async () => {
    const { shell, link, handlers, posts, tick } = await pair();
    const opened: string[] = [];
    const p = link.provide("voice.session", { version: "1.0.0", features: ["level-signal"], onOpen: (c) => { opened.push(c.appId); return c.appId !== "dev.bad"; }, onCall: (n, a) => ({ n, a }) });
    await tick();
    expect(posts()[0]).toMatchObject({ type: "link.hello", role: "provider", version: "1.0.0", features: ["level-signal"] });
    expect(await handlers.get("link.open")!({ link: "voice.session", consumer: { appId: "dev.mini.island", version: "1.0.0" } })).toEqual({ accept: true, version: "1.0.0", features: ["level-signal"] });
    expect(await handlers.get("link.open")!({ link: "voice.session", consumer: { appId: "dev.bad", version: "1.0.0" } })).toEqual({ accept: false, reason: "refused" });
    expect(await handlers.get("link.open")!({ link: "other.thing", consumer: {} })).toEqual({ accept: false, reason: "no_handler" });
    expect(await handlers.get("link.call")!({ link: "voice.session", name: "done", args: 1, from: { appId: "x" } })).toEqual({ n: "done", a: 1 });
    await expect(Promise.resolve(handlers.get("link.call")!({ link: "other.thing", name: "x" }))).rejects.toMatchObject({ code: "not_found" });
    const before = posts().length;
    for (let i = 0; i < 20; i++) { p.signal([i / 20]); p.publish({ face: "listening", i }); }
    await new Promise((r) => setTimeout(r, 60));
    const out = posts().slice(before);
    expect(out.map((x) => x.kind)).toEqual(["state", "signal"]);
    expect(out[0].data).toEqual({ face: "listening", i: 19 });
    expect(out[1].data).toEqual([19 / 20]);
    p.close();
    await tick();
    expect(posts().at(-1)).toMatchObject({ type: "link.bye", role: "provider" });
    void INIT; void vi; void shell;
  });
  // The shell keeps Voice's session view in a 1px frame nobody sees: the browser paints nothing there, so it never gets an
  // animation frame. What it publishes (the state the Island shows, the level under the orb) must leave it all the same.
  it("a provider in a frame that gets no animation frames still publishes, once per change", async () => {
    const { link, posts, tick } = await pair();
    const cancelled: number[] = [];
    vi.stubGlobal("requestAnimationFrame", () => 7);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { cancelled.push(id); });
    try {
      const p = link.provide("voice.session", { version: "1.0.0" });
      await tick();
      const before = posts().length;
      for (let i = 0; i < 5; i++) { p.signal([i / 5]); p.publish({ face: "listening", i }); }
      await new Promise((r) => setTimeout(r, 150));
      const out = posts().slice(before).filter((x) => x.type === "link.publish");
      expect(out.map((x) => x.kind)).toEqual(["state", "signal"]);
      expect(out[0].data).toEqual({ face: "listening", i: 4 });
      expect(cancelled).toEqual([7]);
      p.publish({ face: "thinking" });
      await new Promise((r) => setTimeout(r, 150));
      expect(posts().filter((x) => x.type === "link.publish" && x.kind === "state").at(-1)!.data).toEqual({ face: "thinking" });
      p.close();
    } finally { vi.unstubAllGlobals(); }
  });
});
