// A website as an API on a made-up shop with a sign-in, in whatever browser is handed in: what the recorder notes while the page is used,
// that no token's value ever leaves the page, what is made of it, and that the calls work from another page of the site.
// In Chromium: api.browser.mjs. In WebKitGTK, which Mini uses on Linux: tools/perf/website-apis/check.mjs.
import assert from "node:assert/strict";
import { shop } from "./shop.fixture.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** `b`: { page(name) → { open(url), eval(expression) }, clear() }. `core`: pageScript.ts, learn.ts and answer.ts in one. */
export async function scenario(b, core) {
  const s = shop(), site = await s.listen();
  try {
    const K = "__mtest", page = b.page("account"), { recorder, runner, candidates, answered } = core;
    const click = (p, text) => p.eval(`([].slice.call(document.querySelectorAll("button")).filter(function(x){return x.innerText===${JSON.stringify(text)}})[0].click(),true)`);
    const fill = (p, sel, v) => p.eval(`(function(e){e.value=${JSON.stringify(v)};e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return true})(document.querySelector(${JSON.stringify(sel)}))`);
    const until = async (p, js) => { for (let i = 0; i < 200; i++) { if (await p.eval(js)) return; await wait(20); } throw new Error(`waited for ${js}`); };
    const shows = (p, word) => until(p, `document.getElementById("order").textContent.indexOf(${JSON.stringify(word)})>=0`);
    // The way in as a person takes it: the cookie is one that no script can read.
    const signIn = async (p) => { await p.open(`${site}/signin`); await p.eval(`(document.querySelector("[name=user]").value="ada",document.querySelector("form").submit(),true)`); await until(p, `location.pathname==="/account"&&!!document.getElementById("ready")&&document.getElementById("ready").textContent==="ready"`); };
    await signIn(page);
    const me = [...s.sessions.values()][0];
    assert.equal(await page.eval(recorder.on(K)), "new");
    assert.equal(await page.eval(recorder.on(K)), "on");
    await page.eval(recorder.again(K, { hosts: [], skip: [], max: 12 }));
    await fill(page, "#q", "rope"); await click(page, "Search"); await wait(150);
    await fill(page, "#q", "lamp"); await click(page, "Search");
    await fill(page, "#no", "1042"); await click(page, "Show order"); await shows(page, "ladder");
    await fill(page, "#why", "Too late"); await click(page, "Cancel order"); await shows(page, "cancelled");
    await click(page, "Your points"); await shows(page, "Mate"); await click(page, "Add to basket"); await shows(page, "addToBasket"); await wait(200);
    const took = await page.eval(recorder.take(K)), forms = await page.eval(recorder.forms(K)), told = JSON.stringify([took, forms]);
    for (const secret of [me.csrf, me.bearer]) assert.ok(!told.includes(secret), "a token left the page");
    assert.ok(took.calls.length >= 7, `${took.calls.length} calls`);

    const made = candidates({ url: took.url, title: took.title, calls: took.calls, forms }), by = Object.fromEntries(made.map((c) => [c.call.name, c]));
    if (process.env.SHOW) console.log(JSON.stringify(made.map((c) => [c.call.name, c.call.title, c.call.effect, c.on, c.call.inputs.map((i) => i.id), c.cannot, c.score, c.call.at, c.call.light]), null, 1));
    assert.deepEqual([by.cancel_order?.call.effect, by.cancel_order?.on, by.cancel_order?.cannot], ["change", ["order_number", "reason"], undefined]);
    assert.equal(by.add_to_basket?.call.effect, "change");
    assert.ok(!made.some((c) => /metrics/.test(c.key)), "what counts visitors is no API");

    const run = async (on, name, input) => {
      const c = by[name].call, all = Object.fromEntries(c.inputs.map((i) => [i.id, i.kind === "number" ? Number(i.example) : i.kind === "yesno" ? i.example === "true" : i.example])), key = `__m${Math.random().toString(36).slice(2)}`;
      await on.eval(runner.run(key, { origin: site, page: c.page, send: c.send, at: c.at, before: c.before, input: { ...all, ...input }, ms: 8000, max: 1_500_000 }));
      for (;;) { const r = await on.eval(runner.result(key)); if (r.done || r.gone || r.moved) return answered(r, c.answer, c.effect); await wait(10); }
    };
    // From a page of the site that is as light as can be, where only the cookies and the storage are the same.
    const light = b.page("light"), named = (re) => made.find((c) => re.test(c.key)).call.name;
    await light.open(`${site}/robots.txt`);
    const search = named(/products$/), list = await run(light, search, { search_products: "ladder" });
    assert.deepEqual([by[search].call.light, by[search].call.title, list.ok, list.data?.results.map((x) => x.name)], [true, "Search products", true, ["Rope ladder"]]);
    assert.deepEqual((await run(light, named(/points/), {})).data, { points: 240, level: "Mate" });
    const orders = await run(light, named(/v1\/orders$/), {});
    assert.deepEqual([orders.data.orders.length, orders.data.sessionToken], [3, "…"]);
    // The token against forged requests stands on the page, so this one is called from there. Its key is new each time.
    const second = b.page("second");
    await second.open(`${site}/account`);
    const gone = await run(second, "cancel_order", { order_number: "1043", reason: "Changed my mind" });
    assert.deepEqual([gone.ok, s.orders.get(1043).status, s.orders.get(1043).reason], [true, "cancelled", "Changed my mind"]);
    const keys = s.log.filter((x) => /cancel/.test(x.url)).map((x) => x.headers["idempotency-key"]);
    assert.equal(new Set(keys).size, 2);
    const no = await run(second, "cancel_order", { order_number: "1041" });
    assert.deepEqual([no.ok, no.problem, no.done, no.says], [false, "refused", "no", "It was delivered already"]);
    // The answer was lost on its way: nobody can say it did not happen.
    s.orders.get(1042).status = "on its way"; s.mode = "silent";
    const lost = await run(second, "cancel_order", { order_number: "1042" });
    assert.deepEqual([lost.problem, lost.done, s.orders.get(1042).status], ["site_error", "unknown", "cancelled"]);
    s.mode = "";
    // Where the token is not, the call is not sent.
    const token = await run(light, "cancel_order", {});
    assert.deepEqual([token.problem, token.done], ["site_changed", "no"]);

    // A plain form.
    await page.open(`${site}/contact`); await page.eval(recorder.on(K));
    const [write] = candidates({ url: `${site}/contact`, title: "", calls: [], forms: await page.eval(recorder.forms(K)) });
    by.write = write;
    assert.deepEqual([write.call.title, write.call.effect, write.on, write.call.inputs[1].choices], ["Send message", "change", ["your_name", "topic", "message"], ["order", "other"]]);
    const sent = await run(page, "write", { your_name: "Ada", topic: "other", message: "Hello" });
    assert.match(sent.data.text, /We got your message about other, Ada/);
    // A page with a password in a form gives nothing of it.
    await page.open(`${site}/signin`); await page.eval(recorder.on(K));
    assert.deepEqual(await page.eval(recorder.forms(K)), []);
    await fill(page, "[type=password]", "correct horse");
    await page.eval(`(fetch("/api/login",{method:"POST",body:JSON.stringify({user:"ada",password:"correct horse"})}),true)`); await wait(200);
    assert.deepEqual((await page.eval(recorder.take(K))).calls, []);
    // Signed out.
    await b.clear();
    assert.equal((await run(light, search, { search_products: "x" })).problem, "signed_out");
    return s.log.length;
  } finally { await s.close(); }
}
