// Mixed-version contract tests (docs/INTEGRATION.md, "Contract tests"): the island, Voice and an app talk through the shell in every
// combination of present, absent, older and newer. Nothing here is mocked above the transport: the real broker, registry, SDK client
// and parsers run against fake frames and a fake host.
import { describe, expect, it } from "vitest";
import { makeActivities } from "@mini/sdk/activities";
import { emptyActivities } from "@mini/sdk/activities";
import { emptyVoiceSession, parseVoiceSession } from "@mini/sdk/voice-session";
import { MiniApiError } from "@mini/sdk";
import { applyIsland, type IslandEntry } from "./island";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";
import { activityState, buildPresented, receiveActivity } from "./islandActivities";

const tick = () => new Promise((r) => setTimeout(r, 0));
const BUILTIN = { link: "island.activities", version: "1.0.0", features: ["actions", "compact", "expanded"] };
const voiceApp = (version: string, features: string[] = ["level-signal", "controls", "history"]): BrokerApp => ({ id: "dev.mini.voice", version, enabled: true, provides: [{ id: "voice.session", version, features }] });
const islandApp: BrokerApp = { id: "dev.mini.island", version: "1.0.0", enabled: true, consumes: [{ id: "voice.session", range: "^1.0.0" }], provides: [{ id: "island.activities", version: "1.0.0", features: ["actions", "voice-surface"] }] };

function world(apps: BrokerApp[]) {
  let t = 1000;
  const frames = new Map<string, BrokerFrame & { posted: Record<string, unknown>[] }>();
  const mk = (frameId: string, appId: string, answer: (n: string) => Promise<any> = async () => ({ output: null })) => {
    const f = { frameId, appId, posted: [] as Record<string, unknown>[], post(m: Record<string, unknown>) { this.posted.push(m); }, command: (n: string) => answer(n) };
    frames.set(frameId, f);
    return f;
  };
  const b = new LinkBroker({ now: () => t, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} }, { builtins: [BUILTIN] });
  return { b, mk, apps, advance: (ms: number) => { t += ms; } };
}
const status = (f: { posted: Record<string, unknown>[] }) => f.posted.filter((m) => m.type === "link.status").map((m) => `${m.state}${m.reason ? `:${m.reason}` : ""}`);
const accept = (version: string) => async (n: string) => (n === "link.open" ? { output: { accept: true, version } } : { output: null });
const prov = (b: LinkBroker, f: BrokerFrame, link: string, version: string, features: string[] = []) => b.hello(f, { type: "link.hello", link, role: "provider", version, features });
const cons = (b: LinkBroker, f: BrokerFrame, link: string, range = "^1.0.0") => b.hello(f, { type: "link.hello", link, role: "consumer", range, features: [] });

describe("an old app (only notify/island) on the new host", () => {
  it("shows as a basic activity, ordered with the real ones, whoever presents", () => {
    activityState.value = emptyActivities();
    let islands = applyIsland({}, { appId: "old.app", state: "working", text: "Indexing", progress: 0.4 }, 500);
    receiveActivity({ v: 1, appId: "new.app", op: "start", id: "t", activity: { id: "t", kind: "timer", title: "Tea", priority: "high" } }, 600);
    const entries = Object.values(islands) as IslandEntry[];
    const list = buildPresented(activityState.value, entries, (id) => id, 700);
    expect(list.map((a) => [a.appId, a.legacy ? "legacy" : "api"])).toEqual([["new.app", "api"], ["old.app", "legacy"]]);
    expect(list[1]).toMatchObject({ title: "Indexing", progress: 0.4, kind: "progress" });
    islands = applyIsland(islands, { appId: "old.app", state: "rest" });
    expect(buildPresented(activityState.value, Object.values(islands) as IslandEntry[], (id) => id, 800).map((a) => a.appId)).toEqual(["new.app"]);
  });
});

describe("a new app on an old host (no `activity` op)", () => {
  it("falls back to the single notify/island entry and says so", async () => {
    const calls: [string, string, unknown][] = [];
    const c = { cap: async (cap: string, op: string, args: unknown) => { calls.push([cap, op, args]); if (op === "activity") throw new MiniApiError("invalid_input", "notify has no operation `activity`."); return { ok: true }; } } as never;
    const a = makeActivities(c, () => () => {});
    const h = await a.start({ id: "dl", kind: "download", title: "Downloading", progress: 0.2, actions: [{ id: "x", label: "Cancel" }] });
    await h.update({ progress: 0.6 });
    await h.end({ final: { title: "Downloaded" } });
    expect(a.support).toBe("basic");
    expect(calls.filter((x) => x[1] === "island").map((x) => x[2])).toEqual([
      { state: "working", text: "Downloading", progress: 0.2 }, { state: "working", text: "Downloading", progress: 0.6 }, { state: "done", text: "Downloaded" },
    ]);
  });
});

describe("a proactive trigger on an old host (no /api/v1/app-events)", () => {
  const caller = (reject?: MiniApiError) => {
    const calls: [string, ...unknown[]][] = [];
    const c = {
      cap: async (cap: string, op: string, args: unknown) => { calls.push([`${cap}/${op}`, args]); return {}; },
      request: async (m: string, path: string, body: unknown) => { calls.push([`${m} ${path}`, body]); if (reject) throw reject; return { sent: true }; },
    } as never;
    return { c, calls };
  };
  it("shows the one-line notify/island entry the app gave as its fallback, and asks the host only once", async () => {
    const { c, calls } = caller(new MiniApiError("not_found", "Not Found", 404));
    const a = makeActivities(c, () => () => {});
    const fb = { title: "Session ended in ~/work", priority: "high" as const };
    expect(await a.trigger("session.ended", { title: "work", exit: 1 }, fb)).toBe("fallback");
    expect(await a.trigger("session.ended", { title: "work", exit: 1 }, fb)).toBe("fallback");
    expect(calls.filter((x) => x[0].startsWith("POST"))).toHaveLength(1);
    expect(calls.filter((x) => x[0] === "notify/island").map((x) => x[1])).toEqual([{ state: "done", text: "Session ended in ~/work" }, { state: "done", text: "Session ended in ~/work" }]);
  });
  it("without a fallback an old host shows nothing and nothing throws", async () => {
    const { c, calls } = caller(new MiniApiError("not_found", "Not Found", 404));
    expect(await makeActivities(c, () => () => {}).trigger("x")).toBe("none");
    expect(calls.filter((x) => x[0] === "notify/island")).toHaveLength(0);
  });
  it("on a new host the event is sent and the fallback is not used", async () => {
    const { c, calls } = caller();
    expect(await makeActivities(c, () => () => {}).trigger("session.ended", { exit: 0 }, { title: "x" })).toBe("sent");
    expect(calls).toEqual([["POST /api/v1/app-events", { name: "session.ended", data: { exit: 0 } }]]);
  });
  it("another failure is the caller's to see, not mistaken for an old host", async () => {
    const { c } = caller(new MiniApiError("invalid_input", "data is an object of at most 4 KB", 400));
    await expect(makeActivities(c, () => () => {}).trigger("x", { a: 1 }, { title: "x" })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("Island absent", () => {
  it("the shell's own presenter is the provider, and Voice still works on its own", async () => {
    const w = world([voiceApp("1.0.0")]);
    const voice = w.mk("v", "dev.mini.voice");
    prov(w.b, voice, "voice.session", "1.0.0");
    expect(w.b.provider("island.activities")).toMatchObject({ appId: "core.builtin" });
    // Voice's own entry reaches the built-in presenter as an ordinary activity
    activityState.value = emptyActivities();
    receiveActivity({ v: 1, appId: "dev.mini.voice", op: "start", id: "voice.session", activity: { id: "voice.session", kind: "recording", title: "Listening", priority: "high" } }, 1);
    expect(buildPresented(activityState.value, [], (id) => id, 2).map((a) => a.title)).toEqual(["Listening"]);
  });
});

describe("Voice absent", () => {
  it("the Island link is down with a reason, the activities carry on", async () => {
    const w = world([islandApp]);
    const bar = w.mk("i", "dev.mini.island");
    prov(w.b, bar, "island.activities", "1.0.0", ["actions"]);
    cons(w.b, bar, "voice.session");
    expect(status(bar)).toEqual(["down:no_provider"]);
    expect(w.b.provider("island.activities")).toMatchObject({ appId: "dev.mini.island" });
  });
  it("connects by itself when Voice is installed later", async () => {
    const apps = [islandApp];
    const w = world(apps);
    const bar = w.mk("i", "dev.mini.island");
    cons(w.b, bar, "voice.session");
    apps.push(voiceApp("1.0.0"));
    const voice = w.mk("v", "dev.mini.voice", accept("1.0.0"));
    prov(w.b, voice, "voice.session", "1.0.0");
    await tick();
    expect(status(bar)).toEqual(["down:no_provider", "up"]);
  });
});

describe("Voice older or newer than the Island expects", () => {
  it("a newer minor works, and a state with fields the Island has never heard of still reads", async () => {
    const w = world([voiceApp("1.4.0"), islandApp]);
    const voice = w.mk("v", "dev.mini.voice", accept("1.4.0"));
    const bar = w.mk("i", "dev.mini.island");
    prov(w.b, voice, "voice.session", "1.4.0", ["level-signal", "controls", "history", "wake-word"]);
    cons(w.b, bar, "voice.session");
    await tick();
    expect(status(bar)).toEqual(["up"]);
    const future = { ...emptyVoiceSession(), phase: "listening", face: "listening", beamforming: { angle: 30 } };
    expect(parseVoiceSession(future)).toMatchObject({ phase: "listening" });
    expect("beamforming" in parseVoiceSession(future)!).toBe(false);
  });
  it("a newer major or an older minor than required is `incompatible`, not a crash", async () => {
    for (const [v, range] of [["2.0.0", "^1.0.0"], ["1.0.0", "^1.2.0"]] as const) {
      const w = world([voiceApp(v), islandApp]);
      const voice = w.mk("v", "dev.mini.voice", accept(v));
      const bar = w.mk("i", "dev.mini.island");
      prov(w.b, voice, "voice.session", v);
      cons(w.b, bar, "voice.session", range);
      await tick();
      expect(status(bar), `${v} vs ${range}`).toEqual(["down:incompatible"]);
    }
  });
  it("an Island that needs a feature an older Voice lacks is told which kind of problem it is", async () => {
    const w = world([voiceApp("1.0.0", ["controls"]), islandApp]);
    const voice = w.mk("v", "dev.mini.voice", accept("1.0.0"));
    const bar = w.mk("i", "dev.mini.island");
    prov(w.b, voice, "voice.session", "1.0.0", ["controls"]);
    w.b.hello(bar, { type: "link.hello", link: "voice.session", role: "consumer", range: "^1.0.0", features: ["level-signal"] });
    await tick();
    expect(status(bar)).toEqual(["down:missing_features"]);
  });
});

describe("Island crashes", () => {
  it("the built-in presenter takes over within the heartbeat window, and the Island takes back when it returns", async () => {
    const w = world([islandApp]);
    const bar = w.mk("i", "dev.mini.island");
    prov(w.b, bar, "island.activities", "1.0.0", ["actions"]);
    expect(w.b.provider("island.activities")?.appId).toBe("dev.mini.island");
    w.advance(10_001); w.b.tick();
    expect(w.b.provider("island.activities")?.appId).toBe("core.builtin");
    const again = w.mk("i2", "dev.mini.island");
    prov(w.b, again, "island.activities", "1.0.0", ["actions"]);
    expect(w.b.provider("island.activities")?.appId).toBe("dev.mini.island");
  });
});
