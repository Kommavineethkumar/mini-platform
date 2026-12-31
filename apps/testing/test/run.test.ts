import { describe, expect, it } from "vitest";
import { EMPTY_BOOK, KEEP_RUNS, type Run, dayWord, noteRun, truth } from "../src/core/history";
import { practiceSet, practiceShop } from "../src/core/practice";
import { newCollection, newReq } from "../src/core/request";
import { type Deps, report, runAll, runOne, summary, troubleOf } from "../src/core/run";
import type { Check, Wire, WireAnswer } from "../src/core/types";

const status = (v: number): Check => ({ id: `s${v}`, on: "status", op: "is", value: String(v) });
function deps(answer: (w: Wire) => WireAnswer | Error): Deps & { sent: Wire[] } {
  let t = Date.UTC(2026, 11, 24, 10, 0);
  const sent: Wire[] = [];
  return { sent, now: () => (t += 5), send: async (w) => { sent.push(w); const a = answer(w); if (a instanceof Error) throw a; return a; } };
}
const ok = (body: unknown, s = 200): WireAnswer => ({ status: s, url: "", headers: {}, body: JSON.stringify(body) });
const names = (c: { requests: { id: string; name: string }[] }) => c.requests.map((r) => ({ id: r.id, name: r.name }));

describe("one request", () => {
  it("measures the time itself when the host does not say", async () => {
    const o = await runOne(newReq({ url: "a.test" }), () => undefined, deps(() => ok({})));
    expect(o).toMatchObject({ state: "passed", ms: 5, status: 200 });
    expect((await runOne(newReq({ url: "a.test" }), () => undefined, deps(() => ({ ...ok({}), elapsedMs: 41.6, size: 9, redirects: [{ status: 302, url: "x" }] })))).answer).toMatchObject({ ms: 42, size: 9, redirects: [{ status: 302, url: "x" }] });
  });
  it("without checks of its own, takes the server's word for it", async () => {
    expect(await runOne(newReq({ url: "a.test" }), () => undefined, deps(() => ok({}, 404)))).toMatchObject({ state: "failed", why: "expected a success, got 404" });
    expect(await runOne(newReq({ url: "a.test", checks: [status(404)] }), () => undefined, deps(() => ok({}, 404)))).toMatchObject({ state: "passed" });
  });
  it("is not sent while a value is missing", async () => {
    const d = deps(() => ok({}));
    expect(await runOne(newReq({ url: "a.test/{{id}}" }), () => undefined, d)).toMatchObject({ state: "blocked", missing: ["id"], why: "it was not sent: id has no value" });
    expect(d.sent).toEqual([]);
  });
  it("tells kinds of trouble apart", () => {
    const k = (m: string, code?: string) => troubleOf(Object.assign(new Error(m), code ? { code } : {})).kind;
    expect([k("could not reach `localhost`: io: Connection refused (os error 111)"), k("`x` did not answer within 30 seconds", "timeout"), k("could not reach `x`: invalid peer certificate: UnknownIssuer"), k("could not reach `x`: failed to lookup address information"), k("no", "request_denied"), k("hm")]).toEqual(["refused", "timeout", "certificate", "unknownSite", "saidNo", "other"]);
    // What the site is called is no part of it.
    expect([k("could not reach `ssl.shop.test`: io: Connection refused (os error 111)"), k("could not reach `dns.test`: io: Connection reset by peer"), k("could not reach `x`: no such address")]).toEqual(["refused", "other", "unknownSite"]);
    const why = (code: string, reason?: string, m = "no") => troubleOf(Object.assign(new Error(m), { code, detail: reason ? { reason } : undefined })).kind;
    expect([why("upstream_error", "certificate"), why("forbidden", "vault_locked"), why("forbidden", "insecure_send"), why("upstream_error", "packed_answer"), why("forbidden", "own_certificate_public"), why("forbidden", "secret_in_redirect"), why("forbidden", "blocked_address"), why("request_expired"), why("denied_by_rule"), why("not_found", undefined, "That saved item is not in your vault any more."), why("forbidden")])
      .toEqual(["certificate", "locked", "insecure", "packed", "notOwn", "keyPassedOn", "never", "noReply", "rule", "keyGone", "notAllowed"]);
  });
});

it("reads the JSON of a server that puts a mark before its text", async () => {
  const r = newReq({ url: "https://a.test", checks: [{ id: "c", on: "body", op: "is", path: ["name"], kind: "text", value: "Ada" }], keeps: [{ id: "k", name: "id", path: ["id"] }] });
  const o = await runOne(r, () => undefined, deps(() => ({ ...ok({}), body: '\ufeff{"id":7,"name":"Ada"}' })));
  expect([o.state, o.kept]).toEqual(["passed", [{ name: "id", value: "7" }]]);
});

describe("a collection", () => {
  const chain = () => newCollection("Orders", [
    newReq({ name: "Create order", method: "POST", url: "https://a.test/orders", checks: [status(201)], keeps: [{ id: "k", name: "id", path: ["id"] }] }),
    newReq({ name: "Read order", url: "https://a.test/orders/{{id}}" }),
    newReq({ name: "Leave", url: "https://a.test/bye" }),
  ]);
  it("hands a kept value on, exactly as it was written", async () => {
    const d = deps((w) => (w.method === "POST" ? { status: 201, url: "", headers: {}, body: '{"id": 12345678901234567891}' } : ok({}))), c = chain();
    const r = await runAll(c, undefined, d);
    expect(d.sent[1]?.url).toBe("https://a.test/orders/12345678901234567891");
    expect(summary(names(c), r.outcomes)).toBe("All 3 passed.");
  });
  it("stops at nothing, and says it in one sentence", async () => {
    const c = chain(), r = await runAll(c, undefined, deps((w) => (w.method === "POST" ? ok({ error: "x" }, 500) : ok({}))));
    expect(r.outcomes.map((o) => o.state)).toEqual(["failed", "blocked", "passed"]);
    expect(summary(names(c), r.outcomes)).toBe("1 of 3 passed. Create order failed: expected 201, got 500. 1 more failed.");
  });
  it("starts with nothing kept from before, and stops at the first failure when it is asked to", async () => {
    const c = { ...chain(), stopOnFail: true }, r = await runAll(c, { id: "s", name: "Test", values: [] }, deps(() => new Error("Connection refused")));
    expect(r.outcomes).toHaveLength(1);
    expect(summary(names(c), r.outcomes)).toBe("0 of 1 passed. Create order failed: nothing answered at that address. 2 not run.");
  });
  it("can be stopped, and a stopped run is not kept as a result", async () => {
    const c = chain();
    let n = 0;
    const r = await runAll(c, undefined, deps(() => ok({ id: 1 }, 201)), { stopped: () => n > 0, done: () => { n++; } });
    expect(r).toMatchObject({ stopped: true, outcomes: [{ state: "passed" }] });
    const b = noteRun(EMPTY_BOOK, c, r, "r1");
    expect(b.runs).toEqual([]);
    expect(Object.keys(b.last)).toHaveLength(1);
  });
  it("writes a report that holds nothing secret", async () => {
    const c = newCollection("Login", [newReq({ name: "Sign in", url: "https://a.test/login?token=abc", checks: [status(200), { id: "t", on: "body", op: "is", path: ["token"], kind: "text", value: "hunter2" }] })]);
    const r = await runAll(c, undefined, deps(() => ok({ token: "s3cr3t" }, 401)));
    const text = report(c, r, { set: "Live server", when: "24 Dec 2026, 10:42" });
    expect(text).toContain("Login: 0 of 1 passed. Sign in failed: expected 200, got 401.");
    expect(text).toContain("Failed  Sign in  (GET, 401 Not signed in, 5 ms)");
    expect(text).toContain("24 Dec 2026, 10:42, Live server");
    expect(text).not.toMatch(/s3cr3t|abc/);
  });
  it("runs the tea shop: three pass, one shows what a failure looks like", async () => {
    const shop = practiceShop(), c = practiceSet(), r = await runAll(c, undefined, deps(shop));
    expect(summary(names(c), r.outcomes)).toBe("3 of 4 passed. Look up the order failed: status should be “ready”, got “brewing”.");
    expect(shop({ method: "GET", url: "https://teashop.test/orders/T-1041", headers: {} }).status).toBe(404);
  });
});

describe("what is remembered", () => {
  const now = new Date(2026, 11, 24, 15, 0).getTime(), h = 3_600_000;
  const run = (at: number, pass: boolean): Run => ({ id: String(at), at, ms: 1, passed: pass ? 1 : 0, total: 1, facts: [{ r: "a", ok: pass }] });
  const say = (runs: Run[]) => truth(runs, now, "a", "en-GB")?.text;
  it("tells since when", () => {
    expect(say([])).toBeUndefined();
    expect(say([run(now - h, true)])).toBe("Passed 14:00");
    expect(say([run(now - 48 * h, true), run(now - h, true)])).toBe("Passed since Tuesday");
    expect(say([run(now - 48 * h, true), run(now - 2 * h, false), run(now - h, false)])).toBe("Started failing 13:00");
    expect(say([run(now - 24 * h, false), run(now - h, false)])).toBe("Failing since yesterday");
    expect(say([run(now - 24 * h, false), run(now - h, true)])).toBe("Passing again since 14:00");
    expect(dayWord(now - 30 * 24 * h, now, "en-GB")).toBe("24 Nov");
  });
  it("keeps the last 20 as small facts, with no answer and nothing a check expected", async () => {
    const c = newCollection("x", [newReq({ name: "a", url: "a.test", checks: [{ id: "k", on: "body", op: "is", path: ["name"], kind: "text", value: "Expected-Value" }] })]);
    let b = EMPTY_BOOK;
    for (let i = 0; i < KEEP_RUNS + 5; i++) b = noteRun(b, c, await runAll(c, undefined, deps(() => ok({ name: "Came-Back" }))), `r${i}`, "Test server");
    expect(b.runs).toHaveLength(KEEP_RUNS);
    expect(b.runs[0]?.id).toBe("r5");
    expect(JSON.stringify(b)).not.toMatch(/Expected-Value|Came-Back|a\.test/);
    expect(JSON.stringify(b).length).toBeLessThan(6000);
  });
});
