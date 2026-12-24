import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import { newCollection, newReq } from "../src/core/request";
import type { Deps } from "../src/core/run";
import { loadWatches, saveCollection, saveOrder, saveValues, saveWatch } from "../src/core/store";
import type { Collection, ValueSet, Wire, WireAnswer } from "../src/core/types";
import { AGAIN_MS, type Watch, askKey, blockers, runWatch, tryOut } from "../src/core/watch";
import worker from "../src/worker";
import { fakeKv, json } from "./fakeHost";

const set: ValueSet = { id: "a", name: "Test server", values: [{ id: "1", name: "base", value: "https://api.x.test" }, { id: "2", name: "token", value: "typed-by-hand" }] };
const ok = (v: number) => [{ id: "k", on: "status" as const, op: "is" as const, value: String(v) }];
const health = (over: Partial<Collection> = {}): Collection => ({ ...newCollection("Health", [newReq({ id: "up", name: "Is it up", url: "{{base}}/up", checks: ok(200) })]), ...over });
/** A server and a clock. `asks` milliseconds of each call were spent waiting for the person. */
function world(serve: (w: Wire, n: number) => Partial<WireAnswer> | Error = () => ({}), asks: (w: Wire, n: number) => number = () => 0) {
  let t = Date.UTC(2026, 11, 24, 10), n = 0;
  const sent: string[] = [], waited: number[] = [], deps: Deps = { now: () => t, send: async (w) => { sent.push(w.url); const a = serve(w, ++n); t += 50 + asks(w, n); if (a instanceof Error) throw a; return { status: 200, url: w.url, headers: {}, body: "{}", elapsedMs: 40, ...a }; } };
  return { deps, sent, waited, wait: async (ms: number) => { waited.push(ms); t += ms; } };
}
const fail = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {});
const watch = (over: Partial<Watch> = {}): Watch => ({ every: 60, set: "a", quiet: [], last: { at: 1, ok: true, passed: 1, total: 1 }, ...over });

describe("what may not run with nobody there", () => {
  it("names a request that changes data, a value that is not saved and a key that was only typed", () => {
    const c = newCollection("C", [newReq({ name: "Create", method: "POST", url: "{{base}}/a" }), newReq({ name: "Read", url: "{{base}}/{{who}}" }), newReq({ name: "Signed", url: "{{base}}/b", signIn: { as: "bearer", name: "", user: "", secret: "typed-by-hand" } }), newReq({ name: "By name", url: "{{base}}/c", headers: [{ id: "h", name: "X-Key", value: "{{token}}" }] }), newReq({ name: "Fine", url: "{{base}}/d", keeps: [{ id: "k", name: "id", path: ["id"] }] }), newReq({ name: "Next", url: "{{base}}/{{id}}" }), newReq({ name: "Page", page: { check: "p", host: "x", steps: 1, blanks: [] } })]);
    expect(blockers(c, set).map((b) => `${b.name} ${b.why}`)).toEqual(["Create changes data on the server (POST)", "Read who has no saved value in Test server", "Signed the token is not saved. Keep it in Vault, and it can be used", "By name token has no saved value in Test server"]);
    expect(blockers(health(), set)).toEqual([]);
  });
  it("knows what Mini would ask about: a server on the own network, and a saved key to each server", () => {
    const w = (url: string, attach?: Wire["attach"]): Wire => ({ method: "GET", url, headers: {}, ...(attach ? { attach } : {}) });
    expect([w("https://api.example.com/a"), w("http://10.0.0.5:8080/a"), w("https://API.example.com/a", { itemId: "v1", as: "bearer" })].map(askKey)).toEqual([undefined, "http://10.0.0.5:8080", "https://api.example.com#v1"]);
  });
});

const own = () => health({ requests: [newReq({ id: "up", name: "Is it up", url: "http://10.0.0.5:8080/up", checks: ok(200) })] });
describe("the try before it is turned on", () => {
  it("sends once when nothing is asked, and keeps how it went", async () => {
    const w = world();
    expect(await tryOut(health(), set, 15, w.deps)).toMatchObject({ ok: true, watch: { every: 15, set: "a", quiet: [], last: { ok: true, passed: 1, total: 1 } } });
    expect(w.sent).toHaveLength(1);
  });
  it("a question is answered on the first try, and a yes for good shows on the second", async () => {
    const w = world(undefined, (_x, n) => (n === 1 ? 4000 : 0));
    expect(await tryOut(own(), undefined, 60, w.deps)).toMatchObject({ ok: true, watch: { quiet: ["http://10.0.0.5:8080"] } });
    expect(w.sent).toHaveLength(2);
  });
  it("a yes for that once is not enough, nor is a no, and it says what to do", async () => {
    expect(await tryOut(own(), undefined, 60, world(undefined, () => 4000).deps)).toEqual({ ok: false, why: ["Mini asks you each time before it reaches 10.0.0.5:8080 on your own network. Choose Always allow when it asks."] });
    expect(await tryOut(own(), undefined, 60, world(() => fail("no", "request_denied")).deps)).toMatchObject({ ok: false });
  });
  it("does not claim a server that takes long to fail asked nothing", async () => {
    expect(await tryOut(own(), undefined, 60, world(() => fail("did not answer within 30 seconds", "timeout"), () => 30_000).deps)).toEqual({ ok: false, why: ["It could not be seen whether Mini asks you before it reaches 10.0.0.5:8080 on your own network. Try again when that server answers."] });
  });
});

describe("one run with nobody there", () => {
  const down = () => ({ status: 500 });
  it("says nothing while nothing changes, whichever way it is", async () => {
    const a = world(), b = world(down);
    expect(await runWatch(health(), set, watch(), a.deps, a.wait)).toMatchObject({ changed: false, watch: { last: { ok: true } } });
    const still = await runWatch(health(), set, watch({ last: { at: 1, ok: false, passed: 0, total: 1 } }), b.deps, b.wait);
    expect([still.notice, still.changed, b.waited]).toEqual([undefined, false, []]);
  });
  it("tries a failure again before it says it started failing, and says when it works again", async () => {
    const blip = world((_w, n) => (n === 1 ? down() : {})), bad = world(down), back = world();
    expect((await runWatch(health(), set, watch(), blip.deps, blip.wait)).notice).toBeUndefined();
    const res = await runWatch(health(), set, watch(), bad.deps, bad.wait);
    expect([res.notice, res.changed, bad.waited, bad.sent.length]).toEqual([{ bad: true, text: "Health started failing. Is it up: expected 200, got 500." }, true, [AGAIN_MS], 2]);
    expect((await runWatch(health(), set, res.watch, back.deps, back.wait)).notice).toEqual({ bad: false, text: "Health works again. The one request passed." });
  });
  it("sends nothing Mini would ask about, and stops, once", async () => {
    const w = world(), res = await runWatch(own(), undefined, watch({ set: undefined }), w.deps, w.wait);
    expect(w.sent).toEqual([]);
    expect(res).toMatchObject({ watch: { stopped: { why: "Mini would ask you before it reaches 10.0.0.5:8080 on your own network" } }, notice: { text: "Health no longer runs by itself. Mini would ask you before it reaches 10.0.0.5:8080 on your own network." } });
    const ran = world();
    expect((await runWatch(own(), undefined, watch({ set: undefined, quiet: ["http://10.0.0.5:8080"] }), ran.deps, ran.wait)).watch.stopped).toBeUndefined();
  });
  it("stops when the yes was taken back, when a request now changes data, and when its values are gone", async () => {
    const no = world(() => fail("Nobody answered", "request_expired")), w = world();
    expect((await runWatch(own(), undefined, watch({ set: undefined, quiet: ["http://10.0.0.5:8080"] }), no.deps, no.wait)).watch.stopped?.why).toMatch(/^Mini asked you before it reaches 10\.0\.0\.5:8080/);
    expect((await runWatch(health({ requests: [newReq({ name: "Create", method: "POST", url: "{{base}}/a" })] }), set, watch(), w.deps, w.wait)).watch.stopped?.why).toBe("Create: changes data on the server (POST)");
    expect((await runWatch(health(), undefined, watch(), w.deps, w.wait)).watch.stopped?.why).toBe("Its set of values is gone");
    expect(w.sent).toEqual([]);
  });
  it("waits for one more time when nothing at all answers, and when Vault is locked it is no result", async () => {
    const off = world(() => fail("failed to lookup address information")), one = await runWatch(health(), set, watch(), off.deps, off.wait);
    expect([one.notice, one.result, one.watch.held?.offline, one.watch.last.ok]).toEqual([undefined, undefined, true, true]);
    expect((await runWatch(health(), set, one.watch, off.deps, off.wait)).notice?.text).toBe("Health started failing. Is it up: no site has that name.");
    const locked = world(() => Object.assign(fail("Vault is locked", "forbidden"), { detail: { reason: "vault_locked" } })), res = await runWatch(health(), set, watch(), locked.deps, locked.wait);
    expect([res.notice, res.watch.held?.why]).toEqual([undefined, "Is it up: it was not sent, because Vault is locked"]);
  });
  it("leaves page checks out, and says so in the result", async () => {
    const w = world(), c = health(); c.requests.push(newReq({ id: "p", name: "Page", page: { check: "p", host: "x", steps: 1, blanks: [] } }));
    const res = await runWatch(c, set, watch(), w.deps, w.wait);
    expect(res.watch.last).toMatchObject({ ok: true, passed: 1, total: 1 });
    expect(res.result?.outcomes[1]).toMatchObject({ state: "notrun", why: "it needs the Browser open, and a run by itself does not open it" });
  });
});

describe("the worker, called by Mini's schedule", () => {
  const SELF = { kind: "app", appId: "dev.mini.testing" };
  async function made(status: () => number) {
    const s = fakeKv(), c = health(), notices: { text: string; tone?: string; view: unknown }[] = [], gone: string[] = [];
    await saveCollection(s.cap, c); await saveOrder(s.cap, [c.id]); await saveValues(s.cap, { active: "b", sets: [set, { id: "b", name: "Other", values: [] }] }); await saveWatch(s.cap, c.id, watch());
    let sent = 0;
    const ctx = (actor: unknown, o: { task?: string; on?: boolean } = {}) => ({ actor, task: o.task, settings: { labsWatchTests: o.on ?? true }, context: {}, log() {}, invoke: async () => ({}), cap: async (cap: string, op: string, a: unknown) => {
      if (cap === "net.fetch") { sent++; return json({ said: "PRIVATE" }, status()); }
      if (cap === "notify") { notices.push(a as { text: string; view: unknown }); return {}; }
      if (cap === "schedule") { gone.push(`${op} ${(a as { id: string }).id}`); return {}; }
      return s.cap(cap, op, a);
    } }) as unknown as WorkerCtx;
    return { ...s, c, ctx, notices, gone, sent: () => sent, run: (x: WorkerCtx) => worker["testing.watch.run.v1"]({ collection: c.id }, x) };
  }
  it("tells once when it works again, with a way to the result, and keeps no answer", async () => {
    const w = await made(() => 200);
    await saveWatch(w.cap, w.c.id, watch({ last: { at: 1, ok: false, passed: 0, total: 1 } }));
    expect(await w.run(w.ctx(SELF))).toEqual({ ran: true, told: true });
    expect(await w.run(w.ctx(SELF))).toEqual({ ran: true, told: false });
    expect(w.notices).toEqual([{ text: "Health works again. The one request passed.", action: "Open", view: { viewId: "main", params: { collection: w.c.id } }, deliver: true }]);
    expect((w.kv.get(`runs:${w.c.id}`) as { runs: { set: string }[] }).runs.map((r) => r.set)).toEqual(["Test server"]); // The second run changed nothing.
    expect(w.writes.join()).not.toContain("PRIVATE");
  });
  it("does nothing for anyone but the schedule", async () => {
    const w = await made(() => 200);
    for (const [a, o] of [[{ kind: "user" }], [{ kind: "agent" }], [{ kind: "external" }], [{ kind: "app", appId: "dev.mini.recipes" }], [SELF, { task: "run_1" }]] as [unknown, { task?: string }?][]) await expect(w.run(w.ctx(a, o))).rejects.toMatchObject({ code: "forbidden" });
    expect(w.sent()).toBe(0);
  });
  it("with the switch off, or once it was turned off, it sends nothing and takes its time away", async () => {
    const w = await made(() => 200);
    expect(await w.run(w.ctx(SELF, { on: false }))).toEqual({ ran: false, told: false });
    expect([w.sent(), w.gone]).toEqual([0, [`remove watch:${w.c.id}`]]);
    expect(Object.keys(await loadWatches(w.cap, [w.c.id]))).toEqual([w.c.id]); // Kept, so turning the switch on again goes on with it.
  });
});
