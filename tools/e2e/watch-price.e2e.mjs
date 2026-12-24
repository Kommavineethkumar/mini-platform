// One price watched from start to finish (docs/design/shop-prices.md), in Mini's own shell on the real host: a person sets a target on a
// shop's page, the price moves, sells out and comes down, Mini tells them once, and Edit watch shows how it moved. Nothing is mocked but the shop.
// Not in gate-list.txt: Mini watches only public pages and this never loosens that, so the shop answers at a public address that belongs
// to this machine alone (a second address on `lo`, Linux, as root), and the shell has to be built:
//   MINI_WATCH_SITE=93.184.216.34:80 MINI_DEV_UI=$PWD/ui/shell/dist [MINI_SHOTS=dir] node tools/e2e/watch-price.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { createServer } from "node:http";

const [ip, port = "80"] = (process.env.MINI_WATCH_SITE ?? "93.184.216.34:80").split(":");
for (const k of ["NO_PROXY", "no_proxy"]) process.env[k] = `${process.env[k] ?? ""},${ip},127.0.0.1,localhost`;
const { check, done, setup, shots } = await import("./lib.mjs");
const site = `http://${ip}${port === "80" ? "" : `:${port}`}`, url = `${site}/in/kettle`;

// The shop. `shop` is what changes between checks. The page has what a real one has around its price: a crossed-out one, delivery, others.
const shop = { price: "1,299", out: false };
const CSS = "<style>body{font:16px/1.5 system-ui;margin:0;color:#1d2433;background:#f6f4f0}header{padding:14px 40px;background:#fff;border-bottom:1px solid #e6e2da}main{max-width:760px;margin:24px auto;padding:0 24px}.b{font-size:28px;font-weight:650}</style>";
const kettle = () => `<h1>Copper Kettle, 1.2 litre</h1><p>Hand-beaten copper with a tin lining and a wooden handle. It holds six cups and pours without a drip.</p>
  <p><del>₹1,599</del> <span class="b">₹${shop.price}</span></p><p>Free delivery over ₹500</p>${shop.out ? "<p>Sold out</p>" : "<button>Add to cart</button>"}
  <section><h2>You may also like</h2><ul><li><a href="/a">Brass tumbler</a> ₹449</li><li><a href="/b">Clay cup</a> ₹199</li></ul></section>`;
const lids = "<h1>Copper Pan</h1><p>A deep pan for slow cooking, tinned inside and polished by hand outside. It is wide enough for a whole cauliflower and sits flat on gas, induction and a wood fire.</p><p>Wash it by hand with warm water, and dry it at once so that it keeps its colour. The tin can be renewed after some years of use.</p><p>With lid ₹2,299</p><p>Without lid ₹1,899</p><button>Add to cart</button>";
const html = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} | Copper & Clay</title>${CSS}</head><body><header><b>Copper & Clay</b></header><main>${body}</main></body></html>`;
const srv = createServer((q, s) => {
  const page = q.url === "/in/kettle" ? html("Copper Kettle", kettle()) : q.url === "/in/pan" ? html("Copper Pan", lids) : "";
  s.writeHead(page ? 200 : 204, { "content-type": "text/html; charset=utf-8" }); s.end(page);
});
await new Promise((ok) => srv.listen(Number(port), ip, ok));

const t = await setup(), APP = "dev.mini.browser", told = [];
const invoke = async (op, input = {}) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action: `browser.watch.${op}.v1`, input }) });
  const v = await r.json();
  assert.ok(v.output, JSON.stringify(v));
  return v.output;
};
const socket = new WebSocket(`${t.host.url.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(t.host.shellToken)}`);
socket.onmessage = (m) => { try { const e = JSON.parse(m.data); if (e.type === "toast") told.push(e.text); } catch { /* not ours */ } };
let failed = false;
const step = async (name, fn) => { if (!failed) { failed = true; await check(name, async () => { await fn(); failed = false; }); } };
const look = async (id) => { const c = (await invoke("check", { id })).check; return c.result === "again" ? (await invoke("check", { id })).check : c; };

try {
  const { page, frame } = await t.open(APP, { shell: "Browser", w: 1240, h: 760 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/price-${name}.png` }); };
  const go = async (to) => {
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click();
    const field = page.getByRole("combobox", { name: "Address and search" }).first();
    await field.waitFor(); await field.fill(to); await page.waitForTimeout(400); await field.press("Enter"); await frame.waitForTimeout(2000);
  };
  const more = async (name) => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    const item = page.getByRole("menuitem", { name });
    if (!(await item.count())) { await page.getByRole("menuitem", { name: "More…", exact: true }).click(); await page.waitForTimeout(400); }
    if (!(await item.count())) { await page.getByRole("menuitem", { name: "More for this page" }).click(); await page.waitForTimeout(300); }
    await item.first().click();
  };
  const form = frame.locator(".wd-form"), kettles = async () => (await invoke("list")).watches.filter((w) => w.url === url);
  let id = "";

  await step("the shop's page offers a target, and typing replaces its amount", async () => {
    await go(url);
    await more("Watch this page…");
    await form.getByRole("button", { name: "When it costs ₹1,150 or less" }).click();
    await frame.waitForFunction(() => { const e = document.activeElement; return e?.tagName === "TEXTAREA" && e.value.slice(e.selectionStart, e.selectionEnd) === "1,150"; });
    await page.keyboard.type("1,100");
    assert.equal(await form.getByLabel("What should Mini look for?").inputValue(), "When it costs ₹1,100 or less");
    await form.getByText("It costs ₹1,299 now. Mini tells you when it’s ₹1,100 or less.").waitFor();
    await shot("1-target");
    await page.keyboard.press("Enter");
    await form.waitFor({ state: "detached" });
    const [w] = await kettles();
    assert.deepEqual([w.rule.kind, w.rule.below, w.rule.u, w.once], ["price", 1100, "INR", true]);
    id = w.id;
    for (let n = 0; n < 50 && !(await kettles())[0].lastOkAt; n++) await page.waitForTimeout(200);
    assert.ok((await kettles())[0].lastOkAt, "the first look is done by itself");
  });
  await step("a smaller drop and a sold-out bargain are kept, and told to nobody", async () => {
    shop.price = "1,199"; assert.equal((await look(id)).result, "no");
    Object.assign(shop, { price: "1,049", out: true }); assert.equal((await look(id)).result, "no");
    assert.deepEqual(told.filter((x) => /₹/.test(x)), []);
  });
  await step("at the target and for sale it is told, once, with the price", async () => {
    shop.out = false;
    const c = await look(id);
    assert.deepEqual([c.result, c.price?.n], ["match", 1049], JSON.stringify(c));
    await page.waitForTimeout(800);
    assert.equal(told.length, 1, JSON.stringify(told)); assert.match(told[0], /Copper Kettle.*₹1,049/);
    await page.getByText("This page changed: It costs ₹1,049 now").first().waitFor();
    await shot("2-told");
    assert.equal((await kettles())[0].status, "done");
  });
  await step("Edit watch shows how the price moved", async () => {
    await more("Watched pages");
    await frame.locator(".wp-row").first().waitFor(); await shot("3-list");
    await frame.locator(".wp-row .lnk").first().focus(); await page.keyboard.press("e");
    const so = form.getByRole("region", { name: "Price so far" });
    await so.waitFor();
    assert.match(await so.textContent(), /₹1,049/);
    assert.equal(await so.locator(".sr-only li").count(), 4);
    await shot("4-history");
    await page.keyboard.press("Escape");
  });
  await step("of two prices on one page the person chooses, and that one is watched", async () => {
    await go(`${site}/in/pan`);
    await more("Watch this page…");
    await form.getByLabel("What should Mini look for?").fill("When the price drops");
    await form.getByText("There is more than one price here. Choose yours:").waitFor();
    await shot("5-choose");
    await form.getByRole("button", { name: /Without lid/ }).click();
    await form.getByText("It costs ₹1,899 now. Mini tells you when it’s less.").waitFor();
    await frame.getByRole("button", { name: "Watch page", exact: true }).click();
    await form.waitFor({ state: "detached" });
    const w = (await invoke("list")).watches.find((x) => x.url.endsWith("/in/pan"));
    const c = await look(w.id);
    assert.deepEqual([c.result, c.price?.n], ["no", 1899], JSON.stringify(c));
  });
  if (failed) await shot("failed-here");
} finally {
  socket.close();
  await t.close();
  srv.close(); srv.closeAllConnections?.();
  done(t.errors.filter((e) => !/Failed to load resource|Permissions policy violation/.test(e)));
}
