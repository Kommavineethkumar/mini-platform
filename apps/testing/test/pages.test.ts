import { describe, expect, it } from "vitest";
import { writeFile } from "../src/core/file";
import { EMPTY_BOOK, noteRun, truth } from "../src/core/history";
import { sender } from "../src/core/older";
import { LIST, type PageAnswer, type PageCheck, RUN, fillBlanks, freshRef, pageReq, pageRunner, readList, sayPage, whyNotRun } from "../src/core/pages";
import { newCollection, newReq } from "../src/core/request";
import { type Deps, report, runAll, summary } from "../src/core/run";
import { scrubCollection, secretValue } from "../src/core/secrets";
import type { Cap } from "../src/core/store";
import type { Collection, Wire } from "../src/core/types";
import { sayTests, setsScreen, testsWidget } from "../src/core/widgets";

const CHECK: PageCheck = { id: "c1", name: "Sign up", host: "shop.example", steps: 3, blanks: [{ name: "email", preset: "ada@a.test" }, { name: "order_id" }] };
const passed = (over: Partial<PageAnswer> = {}): PageAnswer => ({ ok: true, ms: 900, said: "Passed in 0.9 s, 3 steps", steps: [{ say: "Open shop.example", state: "passed", ms: 400 }], kept: {}, picture: false, ...over });
const refuse = (code: string, message: string, detail?: unknown) => Object.assign(new Error(message), { code, detail });
const names = (c: Collection) => c.requests.map((r) => ({ id: r.id, name: r.name }));
/** Makes an order, signs up on the page with its id, then asks for what the page showed. */
const chain = () => newCollection("Orders", [
  newReq({ name: "Create order", method: "POST", url: "https://a.test/orders", keeps: [{ id: "k", name: "order_id", path: ["id"] }] }),
  pageReq(CHECK),
  newReq({ name: "Read the receipt", url: "https://a.test/receipts/{{receipt}}" }),
]);
function deps(page?: Deps["page"]): Deps & { sent: Wire[] } {
  const sent: Wire[] = [];
  let t = 1000;
  return { sent, now: () => (t += 5), send: async (w) => { sent.push(w); return { status: 200, url: w.url, headers: {}, body: '{"id": 9007199254740993}' }; }, ...(page ? { page } : {}) };
}

describe("a page check in a collection", () => {
  it("gets what a request kept, and hands on what it kept", async () => {
    const asked: unknown[] = [], d = deps(async (id, values) => { asked.push([id, values]); return passed({ kept: { receipt: "R-7" } }); }), c = chain(), r = await runAll(c, undefined, d);
    expect(asked).toEqual([["c1", { order_id: "9007199254740993" }]]);
    expect(d.sent[1]?.url).toBe("https://a.test/receipts/R-7");
    expect(summary(names(c), r.outcomes)).toBe("All 3 passed.");
  });
  it("fails in one sentence with the rest, and the report has its step", async () => {
    const c = chain(), r = await runAll(c, undefined, deps(async () => passed({ ok: false, said: "Failed at step 2: could not find a button named “Join”", steps: [{ say: "Open shop.example", state: "passed", ms: 4 }, { say: "Click “Join”", state: "failed", ms: 9, note: "There is a button “Start”" }] })));
    expect(summary(names(c), r.outcomes)).toBe("1 of 3 passed. Sign up failed: step 2: could not find a button named “Join”. 1 more failed.");
    const text = report(c, r, { when: "today" });
    expect(text).toContain("Failed  Sign up  (page check, 900 ms)\n    Step 2, Click “Join”: There is a button “Start”");
  });
  it("counts as not run, neither passed nor failed, when the Browser cannot run it", async () => {
    const c = { ...chain(), stopOnFail: true };
    c.requests.pop();
    c.requests.push(newReq({ name: "Bye", url: "https://a.test/bye" }));
    const off = async () => { throw refuse("conflict", "Turn on Page checks in Labs first."); }, r = await runAll(c, undefined, deps(off));
    expect(r.outcomes.map((o) => o.state)).toEqual(["passed", "notrun", "passed"]);
    expect(summary(names(c), r.outcomes)).toBe("2 of 3 passed. Sign up was not run: page checks are switched off in the Browser.");
    const book = noteRun(noteRun(EMPTY_BOOK, c, await runAll(c, undefined, deps(async () => passed())), "u1"), c, r, "u2");
    expect(truth(book.runs, 2000, undefined, "en-GB")).toMatchObject({ ok: false, part: true, text: expect.stringMatching(/^Partly run /), detail: "1 page check could not run. The rest passed." });
    expect(testsWidget([{ c, book }], 2000, "x")).toMatchObject({ items: [{ badge: "1 not run", icon: "info" }], glance: { text: "Not all run" } });
    expect(setsScreen([{ c, book }], 2000).items[0]).toMatchObject({ subtitle: expect.stringMatching(/^2 requests and 1 page check/), tags: [{ text: "1 not run" }] });
    expect(summary(names(chain()), (await runAll(chain(), undefined, deps())).outcomes)).toMatch(/not run: the Browser is not available here\./);
  });
  it("is asked for a value nothing fills, before anything on the page is done", async () => {
    const c = newCollection("x", [pageReq(CHECK)]), r = await runAll(c, undefined, deps(async () => passed()));
    expect(r.outcomes[0]).toMatchObject({ state: "blocked", missing: ["order_id"], why: "it was not run: order_id has no value" });
  });
  it("never types a password or key from here", () => {
    const page = pageReq({ ...CHECK, blanks: [{ name: "token" }, { name: "note" }, { name: "email" }] }).page, look = (n: string) => ({ token: "abc", note: "Bearer abcdef12345", email: "a@a.test" })[n];
    expect(page && fillBlanks(page, look)).toEqual({ values: { email: "a@a.test" }, missing: [], secret: ["token", "note"] });
  });
  it("knows an e-mail address from an address with a password in it", () => {
    expect([secretValue("email", "ada@example.com"), secretValue("base", "https://ada:pw@a.test"), secretValue("base", "ada:pw@a.test"), secretValue("base", "https://ada@a.test")]).toEqual([false, true, true, true]);
  });
  it("takes a typed text with places in it over the value of the same name", () => {
    const page = pageReq(CHECK).page;
    if (page) expect(fillBlanks({ ...page, blanks: [{ name: "email", value: "t+{{n}}@a.test" }, { name: "order_id", value: "" }] }, (n) => ({ n: "7", email: "x", order_id: "1" })[n]).values).toEqual({ email: "t+7@a.test", order_id: "1" });
  });
  it("follows the check as it is changed in the Browser, and keeps what was typed here", () => {
    const ref = { check: "c1", host: "old", steps: 1, blanks: [{ name: "email", value: "b@b.test" }] };
    expect(freshRef(ref, CHECK)).toEqual({ check: "c1", host: "shop.example", steps: 3, blanks: [{ name: "email", value: "b@b.test", has: true }, { name: "order_id", value: "" }] });
    expect(freshRef(ref, undefined)).toBe(ref);
    expect(sayPage(ref)).toBe("1 step on old");
  });
  it("stays out of a file, which says so, and no recorded text is written down", () => {
    const c = chain(), f = writeFile(c);
    expect(f.left).toEqual(["The page check Sign up, which stays in your Browser"]);
    expect(f.text).not.toContain("Sign up");
    expect(JSON.stringify(scrubCollection(c))).not.toContain("ada@a.test");
    expect(sayTests(c)).toBe("2 requests and 1 page check");
  });
});

describe("asking the Browser", () => {
  const clock = () => { let t = 100; return { now: () => t, wait: async (ms: number) => { t += ms; } }; };
  it("trusts nothing of what comes back", async () => {
    expect(readList({ checks: [{ id: "a", name: "A", steps: "x", inputs: [{ name: "{{" }, { name: "ok", default: 4 }] }, { id: 5 }, null] })).toEqual([{ id: "a", name: "A", host: "", steps: 0, blanks: [{ name: "ok" }] }]);
    const run = pageRunner(async () => ({ ok: "yes", steps: [{ state: "odd" }], kept: { a: "1", b: 2, "": "3" } }), clock());
    expect(await run("a", {})).toEqual({ ok: false, ms: 0, said: "", picture: false, steps: [{ say: "", state: "skipped", ms: 0 }], kept: { a: "1" } });
  });
  it("waits for the result of one that takes longer than Mini waits for a view", async () => {
    let asked = 0;
    const run = pageRunner(async (action) => { if (action === RUN) throw refuse("timeout", "Browser did not answer within 30 s. Is its view open?"); expect(action).toBe(LIST); return { checks: [{ id: "a", name: "A", last: ++asked < 3 ? { ok: false, at: 50, ms: 1, said: "old" } : { ok: true, at: 900, ms: 41_000, said: "Passed in 41 s" } }] }; }, clock());
    expect(await run("a", {})).toMatchObject({ ok: true, ms: 41_000, said: "Passed in 41 s", steps: [] });
    expect(asked).toBe(3);
    await expect(run("a", {}, () => true)).rejects.toMatchObject({ code: "timeout" });
  });
  it("tries again while a Browser that was not open is starting", async () => {
    let asked = 0;
    const cold = refuse("not_found", `This view does not handle ${RUN}.`), run = pageRunner(async () => { if (++asked < 4) throw cold; return { ok: true }; }, clock());
    expect(await run("a", {})).toMatchObject({ ok: true });
    await expect(pageRunner(async () => { throw cold; }, clock())("a", {})).rejects.toBe(cold);
    expect(whyNotRun(cold)).toBe("the Browser did not answer");
    const unread = refuse("not_found", "There is no page check with that id."), listed = (ids: string[], ok: () => boolean) => pageRunner(async (action) => { if (action === LIST) return { checks: ids.map((id) => ({ id, name: id })) }; if (!ok()) throw unread; return { ok: true }; }, clock());
    let tries = 0;
    expect(await listed(["a"], () => ++tries > 2)("a", {})).toMatchObject({ ok: true });
    await expect(listed(["b"], () => ++tries > 99)("a", {})).rejects.toBe(unread);
    expect(tries).toBe(4);
  });
  it("says in words why one was not run", () => {
    expect([refuse("conflict", "x", { reason: "labs_off" }), refuse("not_found", "There is no page check with that id."), refuse("internal", "Browser did not start in time."), refuse("not_found", "No action"), refuse("conflict", "Another page check is running."), refuse("conflict", "The project is not here."), null].map(whyNotRun))
      .toEqual(["page checks are switched off in the Browser", "it is no longer in the Browser", "the Browser did not answer", "the Browser is not available here", "the Browser is busy with another page check", "the project is not here", "the Browser could not start it"]);
  });
});

describe("a saved key on an older Mini", () => {
  const wire: Wire = { method: "GET", url: "https://a.test", headers: {}, attach: { itemId: "v", as: "bearer" } };
  const mini = (knows: boolean) => { const calls: Wire[] = [], cap = (async (_c: string, _o: string, a: Wire) => { calls.push(a); if (a.timeoutMs === 1) throw knows ? refuse("invalid_input", "`timeoutMs` must be between 1000 and 120000") : refuse("upstream_error", "Connection refused"); return { status: 200 }; }) as unknown as Cap; return { calls, send: sender(cap) }; };
  it("is never left out in silence: nothing is sent", async () => {
    const old = mini(false);
    await expect(old.send(wire)).rejects.toMatchObject({ detail: { reason: "older_mini" } });
    expect(old.calls.map((c) => c.url)).toEqual(["http://127.0.0.1:1/"]);
    await old.send({ ...wire, attach: undefined });
    expect(old.calls).toHaveLength(2);
  });
  it("asks a Mini that can only once", async () => {
    const now = mini(true);
    await now.send(wire);
    await now.send(wire);
    expect(now.calls.map((c) => c.attach?.as)).toEqual([undefined, "bearer", "bearer"]);
  });
});
