// @vitest-environment happy-dom
// Reading an app's own room in the person's other places: only for a listed app, on screen, while only the person is looking; a place
// that refuses is left out, one that cannot be reached is failed, and nothing but reads goes out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import type { AppMessage } from "./bridgeMsg";
import type { FrameCtx } from "../frame/bridge";

const h = vi.hoisted(() => ({
  team: (async () => ({})) as (path: string, signal?: AbortSignal) => Promise<unknown>,
  cap: (async () => ({})) as (token: string, op: string, args: Record<string, unknown>) => Promise<unknown>,
  token: (async () => ({})) as (id: string, view: { instance: string; context: Context }) => Promise<unknown>,
  calls: [] as string[],
  sent: [] as { type: string }[],
  central: new Map<string, (ctx: unknown, msg: unknown) => void>(),
}));
vi.mock("../api/client", async (o) => {
  const real = await o<typeof import("../api/client")>();
  return {
    ...real,
    req: (method: string, path: string, _body: unknown, init?: RequestInit) => { h.calls.push(`${method} ${path}`); return h.team(path, init?.signal ?? undefined); },
    api: {
      ...real.api,
      appToken: (id: string, view: { instance: string; context: Context }) => { h.calls.push(`token ${id} ${view.context.workspace}`); return h.token(id, view); },
      capAs: (token: string, cap: string, op: string, args: Record<string, unknown>) => { h.calls.push(`${cap} ${op}`); return h.cap(token, op, args); },
    },
  };
});
vi.mock("../frame/bridge", async (o) => ({
  ...(await o<object>()),
  handleCentrally: (type: string, fn: (ctx: unknown, msg: unknown) => void) => { h.central.set(type, fn); },
  post: (_ctx: unknown, m: { type: string }) => { h.sent.push(m); },
}));
const { HostError } = await import("../api/client");
const { ALL_MS, LANES, ONE_MS, countElsewhere, lookElsewhere, readElsewhere } = await import("./elsewhereStore");
const { visibleFrames } = await import("./frames");
const { presenting } = await import("./audience");
const { contexts } = await import("./store");

const CREATIVE = "dev.mini.creative";
const team = (n: number): ContextsTree => ({
  local: [{ id: "local:home", name: "Home" }],
  accounts: [{ id: "acc", portalUrl: "", user: { id: "u", email: "", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: [
    { id: "acc/w", name: "Design", role: "member", projects: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, role: "member" })) },
  ] }] }],
  active: { workspace: "local:home" },
});
const HOME: Context = { workspace: "local:home" }, SPACE: Context = { account: "acc", org: "acme", workspace: "acc/w" };
const frame = (context: Context | undefined = HOME, appId = CREATIVE, itemId = "i1") => ({ appId, itemId, context }) as unknown as FrameCtx;
const room = (entries: Record<string, unknown>) => ({ v: 1, room: "sessions", head: 3, entries, arrangement: {} });
const refuse = (status: number, code: string) => Promise.reject(new HostError(status, { code, message: "No." } as never));

beforeEach(() => {
  h.calls = []; h.sent = [];
  h.team = async () => room({ a: { value: { title: "A" }, seq: 1, by: "u", at: 1 }, b: { tomb: true, seq: 2, by: "u", at: 2 } });
  h.token = async (_id, view) => ({ token: `t:${view.context.workspace}`, context: view.context });
  h.cap = async (_t, op) => (op === "list" ? { keys: ["collab/v1/p/sessions/e/x"] } : { values: { "collab/v1/p/sessions/e/x": { value: { title: "X" }, seq: 1, by: "me", at: 1 } } });
  visibleFrames.value = new Set(["i1"]);
  contexts.value = team(1);
});
afterEach(() => { presenting.value = false; contexts.value = null; vi.useRealTimers(); });

describe("who is answered", () => {
  it("counts the other places for a listed app on screen, and none for anyone else, without a request", () => {
    expect(countElsewhere(frame())).toBe(2);
    expect(countElsewhere(frame(HOME, "dev.mini.notes"))).toBe(0);
    expect(countElsewhere(frame(HOME, CREATIVE, "off-screen"))).toBe(0);
    expect(countElsewhere({ appId: CREATIVE, itemId: "i1" })).toBe(0);
    presenting.value = true;
    expect(countElsewhere(frame())).toBe(0);
    expect(h.calls).toEqual([]);
  });
  it("reads nothing for another app, another room, a frame off screen, or while someone else may be looking", async () => {
    expect(await readElsewhere(frame(HOME, "dev.mini.notes"), "sessions")).toEqual({ ok: false, reason: "refused" });
    expect(await readElsewhere(frame(), "s-1")).toEqual({ ok: false, reason: "refused" });
    expect(await readElsewhere(frame(HOME, CREATIVE, "off-screen"), "sessions")).toEqual({ ok: false, reason: "failed" });
    presenting.value = true;
    expect(await readElsewhere(frame(), "sessions")).toEqual({ ok: false, reason: "hidden" });
    expect(h.calls).toEqual([]);
  });
  it("answers over the bridge, matched by the id", async () => {
    const say = (m: AppMessage) => h.central.get(m.type)?.(frame(), m);
    say({ type: "places.count", id: "q1" });
    say({ type: "places.read", id: "q2", room: "sessions" });
    await vi.waitFor(() => expect(h.sent).toHaveLength(2));
    expect(h.sent[0]).toEqual({ type: "places.count.result", re: "q1", count: 2 });
    expect(h.sent[1]).toMatchObject({ type: "places.read.result", re: "q2", answer: { ok: true } });
  });
});

describe("what is read", () => {
  it("reads team rooms with a GET and nothing else, without the deleted entries", async () => {
    expect(await readElsewhere(frame(), "sessions")).toEqual({ ok: true, places: [
      { context: SPACE, kind: "workspace", label: { workspace: "Design", org: "Acme" }, state: "ready", entries: [{ id: "a", value: { title: "A" } }] },
      { context: { ...SPACE, project: "p0" }, kind: "project", label: { workspace: "Design", org: "Acme", project: "P0" }, state: "ready", entries: [{ id: "a", value: { title: "A" } }] },
    ] });
    expect(h.calls).toEqual([expect.stringMatching(/^GET \/api\/v1\/collab\/workspace\//), expect.stringMatching(/^GET \/api\/v1\/collab\/project\/p0\/sessions\?/)]);
  });
  it("leaves out the frame's own place, not the window's, and reads a personal place with a token of that workspace", async () => {
    const cap = vi.fn(h.cap); h.cap = cap;
    const r = await readElsewhere(frame({ ...SPACE, project: "p0" }), "sessions");
    expect(r.ok && r.places.map((p) => p.kind)).toEqual(["workspace", "personal"]);
    expect(r.ok && r.places[1]).toMatchObject({ context: HOME, entries: [{ id: "x", value: { title: "X" } }] });
    expect(cap.mock.calls).toEqual([
      ["t:local:home", "list", { prefix: "collab/v1/p/sessions/e/", expectedWorkspace: "local:home" }],
      ["t:local:home", "getMany", { keys: ["collab/v1/p/sessions/e/x"], expectedWorkspace: "local:home" }],
    ]);
  });
  it("does not read with a token the host made for another workspace", async () => {
    h.token = async () => ({ token: "t", context: { workspace: "local:other" } });
    const r = await readElsewhere(frame(SPACE), "sessions");
    expect(r.ok && r.places.find((p) => p.kind === "personal")?.state).toBe("failed");
    expect(h.calls.filter((c) => c.startsWith("storage.kv"))).toEqual([]);
  });
  it("leaves out a place that refuses or has nothing, and marks one that cannot be reached", async () => {
    contexts.value = team(3);
    h.token = () => refuse(404, "not_found"); // the app is not installed there
    h.team = (path) => (path.includes("/p0/") ? refuse(403, "forbidden") : path.includes("/p1/") ? refuse(502, "upstream_error") : path.includes("/p2/") ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve({ nonsense: true }));
    const r = await readElsewhere(frame({ account: "acc", org: "other", workspace: "acc/x" }), "sessions");
    expect(r.ok && r.places.map((p) => [p.label.project ?? p.label.workspace, p.state, p.entries])).toEqual([["Design", "failed", []], ["P1", "failed", []], ["P2", "failed", []]]);
  });
  it("reads at most forty places and says how many it left out", async () => {
    contexts.value = team(45);
    const r = await readElsewhere(frame(SPACE), "sessions");
    expect(r).toMatchObject({ ok: true, more: 6 });
    expect(r.ok && r.places).toHaveLength(40);
    expect(h.calls).toHaveLength(40);
  });
});

describe("while it reads", () => {
  it("says hidden, not what it read, when someone else may be looking by the end", async () => {
    let done = (_: unknown) => {};
    h.team = () => new Promise((r) => { done = r; });
    contexts.value = team(0);
    const p = readElsewhere(frame(), "sessions");
    presenting.value = true;
    done(room({ a: { value: 1, seq: 1, at: 1 } }));
    expect(await p).toEqual({ ok: false, reason: "hidden" });
  });
  it("gives a second ask of the same frame the same reading, and reads anew after it", async () => {
    const f = frame();
    const [a, b] = await Promise.all([readElsewhere(f, "sessions"), readElsewhere(f, "sessions")]);
    expect(a).toBe(b);
    expect(h.calls).toHaveLength(2);
    await readElsewhere(f, "sessions");
    expect(h.calls).toHaveLength(4);
  });
  it("keeps a few going at once, gives up on each, and on all of them, in time", async () => {
    vi.useFakeTimers();
    contexts.value = team(19);
    let open = 0, most = 0, stopped = 0;
    h.team = (_p, signal) => { most = Math.max(most, ++open); signal?.addEventListener("abort", () => { open--; stopped++; }); return new Promise(() => {}); };
    let r: Awaited<ReturnType<typeof readElsewhere>> | undefined;
    void readElsewhere(frame(), "sessions").then((x) => { r = x; });
    await vi.advanceTimersByTimeAsync(ONE_MS);
    expect(stopped).toBe(LANES);
    await vi.advanceTimersByTimeAsync(ALL_MS - ONE_MS - 1);
    expect(r).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(most).toBe(LANES);
    expect(h.calls).toHaveLength(3 * LANES);
    expect(r?.ok && r.places.map((p) => p.state)).toEqual(Array(20).fill("failed"));
  });
  it("tells a frame that was given an answer once, and only it, when someone else may be looking from now on", async () => {
    const given = frame(), refused = frame(HOME, "dev.mini.notes", "i2");
    visibleFrames.value = new Set(["i1", "i2"]);
    for (const f of [given, refused]) h.central.get("places.read")?.(f, { id: "m1", room: "sessions" });
    await vi.waitFor(() => expect(h.sent.filter((m) => m.type === "places.read.result")).toHaveLength(2));
    h.sent = [];
    presenting.value = true;
    expect(h.sent).toEqual([{ type: "command", name: "places.hide" }]);
    presenting.value = false;
    presenting.value = true;
    expect(h.sent).toHaveLength(1);
  });
});

describe("looking into one room of one place", () => {
  const P0: Context = { ...SPACE, project: "p0" }, ROOM = "s.abc";
  it("reads that room there with one GET, for a place of the same organisation", async () => {
    expect(await lookElsewhere(frame(SPACE), P0, ROOM)).toEqual({ ok: true, entries: [{ id: "a", value: { title: "A" } }] });
    expect(h.calls).toEqual([expect.stringMatching(/^GET \/api\/v1\/collab\/project\/p0\/s\.abc\?/)]);
  });
  it("reads a personal workspace from anywhere, with a token of that workspace", async () => {
    h.cap = async (_t, op) => (op === "list" ? { keys: ["collab/v1/p/s.abc/e/x"] } : { values: { "collab/v1/p/s.abc/e/x": { value: 7, at: 1 } } });
    expect(await lookElsewhere(frame(SPACE), HOME, ROOM)).toEqual({ ok: true, entries: [{ id: "x", value: 7 }] });
    expect(h.calls).toEqual([`token ${CREATIVE} local:home`, "storage.kv list", "storage.kv getMany"]);
  });
  it("refuses, without a request, another app or room, and a place that is not one of the person's others", async () => {
    const no = { ok: false, reason: "refused" };
    expect(await lookElsewhere(frame(SPACE, "dev.mini.notes"), P0, ROOM)).toEqual(no);
    expect(await lookElsewhere(frame(SPACE), P0, "sessions")).toEqual(no);
    for (const c of [SPACE, { ...SPACE, project: "nope" }, { ...P0, account: "x" }, { ...P0, org: "x" }, { workspace: "acc/w" }, { workspace: "local:nope" }, { ...HOME, account: "acc" }]) expect(await lookElsewhere(frame(SPACE), c, ROOM)).toEqual(no);
    expect(h.calls).toEqual([]);
  });
  it("refuses a team's room to a place outside its organisation", async () => {
    contexts.value = { ...team(1), accounts: [...team(1).accounts, ...team(1).accounts.map((a) => ({ ...a, orgs: a.orgs.map((o) => ({ ...o, id: "beta", workspaces: o.workspaces.map((w) => ({ ...w, id: "acc/b" })) })) }))] };
    for (const here of [HOME, { account: "acc", org: "beta", workspace: "acc/b" }]) expect(await lookElsewhere(frame(here), P0, ROOM)).toEqual({ ok: false, reason: "refused" });
    expect(h.calls).toEqual([]);
  });
  it("says hidden while someone else may be looking, also when that began meanwhile, and failed off screen", async () => {
    expect(await lookElsewhere(frame(SPACE, CREATIVE, "off"), P0, ROOM)).toEqual({ ok: false, reason: "failed" });
    let done = (_: unknown) => {};
    h.team = () => new Promise((r) => { done = r; });
    const p = lookElsewhere(frame(SPACE), P0, ROOM);
    presenting.value = true;
    done(room({ a: { value: 1, at: 1 } }));
    expect(await p).toEqual({ ok: false, reason: "hidden" });
    h.calls = [];
    expect(await lookElsewhere(frame(SPACE), P0, ROOM)).toEqual({ ok: false, reason: "hidden" });
    expect(h.calls).toEqual([]);
  });
  it("says gone where the person may not or cannot open it, and failed when there is no answer in time", async () => {
    for (const [status, reason] of [[403, "gone"], [404, "gone"], [502, "failed"]] as const) { h.team = () => refuse(status, "x"); expect(await lookElsewhere(frame(SPACE), P0, ROOM)).toEqual({ ok: false, reason }); }
    vi.useFakeTimers();
    h.team = () => new Promise(() => {});
    const p = lookElsewhere(frame(SPACE), P0, ROOM);
    await vi.advanceTimersByTimeAsync(ONE_MS);
    expect(await p).toEqual({ ok: false, reason: "failed" });
  });
  it("ends the look before when the frame asks again", async () => {
    const f = frame(SPACE), real = h.team;
    h.team = () => new Promise(() => {});
    const one = lookElsewhere(f, P0, ROOM);
    h.team = real;
    expect(await lookElsewhere(f, P0, "s.b")).toMatchObject({ ok: true });
    expect(await one).toEqual({ ok: false, reason: "failed" });
  });
  it("answers over the bridge, and tells the frame when to take it off the screen", async () => {
    h.central.get("places.look")?.(frame(SPACE), { type: "places.look", id: "q1", context: P0, room: ROOM });
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0]).toMatchObject({ type: "places.look.result", re: "q1", answer: { ok: true } });
    presenting.value = true;
    expect(h.sent[1]).toEqual({ type: "command", name: "places.hide" });
  });
});
