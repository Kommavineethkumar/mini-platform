// Run from apps/browser with node ../editor/test/run-browser.mjs src/core/partsPicker.browser.mjs
// Picking one part of a page in a real Chromium: with the pointer, with the keyboard alone, inside a component and a frame, and that a
// frame of another site is refused. What is picked is then looked for in the page read as text and in the page opened again.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const body = (status, extra = "") => `<!doctype html><title>Orders</title><style>body{font:14px sans-serif;margin:20px} td,th{padding:4px 12px} .hid{display:none}</style>
<nav><a href="/">Home</a></nav><main>${extra}<h1>Your account</h1>
<section class="orders"><h2>Orders</h2><table id="t"><thead><tr><th>Order</th><th>Status</th></tr></thead><tbody>
<tr><td><a href="/orders/48213">Order 48213</a></td><td>Delivered</td></tr><tr><td><a href="/orders/48377">Order 48377</a></td><td id="cell-9917">${status}</td></tr></tbody></table></section>
<section><h2>Rate</h2><x-rate></x-rate></section>
<section><h2>Queue</h2><iframe title="Queue" style="width:300px;height:80px;border:3px solid" srcdoc="<body style='margin:0'><p>In front of you: <b class='n'>12</b></p></body>"></iframe></section>
<section><h2>Partner</h2><iframe id="far" title="Partner" style="width:300px;height:60px" src="https://partner.example/box"></iframe></section>
<p><input value="my secret words"><span class="hid">Not shown</span></p></main>
<script>customElements.define("x-rate", class extends HTMLElement { connectedCallback(){ this.attachShadow({mode:"open"}).innerHTML = "<div class='box'><span class='l'>Dollar:</span> <b class='v'>" + (window.__rate || "84.91") + "</b></div>"; } });</script>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  let html = body("In transit");
  await page.route("https://shop.example/**", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await page.route("https://partner.example/**", (r) => r.fulfill({ contentType: "text/html", body: "<p>Partner offer</p>" }));
  const lab = await browser.newPage();
  await lab.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await lab.goto(`${process.env.TEST_BASE_URL}/fixture`);
  const s = await lab.evaluate(async () => { const m = await import("/src/core/partsPicker.ts"), t = await import("/src/core/pagePartTree.ts"); return { start: m.partsPickerScript({ max: 1, one: true, deep: true, tip: "Pick" }), say: m.PICKER_SAY, stop: m.PICKER_STOP, widen: m.PICKER_WIDEN, picked: m.PICKER_OUTLINE, outline: t.outlineScript() }; });
  /** Describe what is picked, then look for it in the page as it is now: read as text, and open. */
  const follow = async (raw, now, text) => lab.evaluate(async ([raw, now, text]) => {
    const { describePart, findPart, readPartRef } = await import("/src/core/pagePart.ts"), { treeOfAnswer, treeOfHtml, linesOf } = await import("/src/core/pagePartTree.ts");
    const tree = treeOfAnswer(raw), d = tree && tree.picked !== null ? describePart(tree, tree.picked) : null;
    if (!d?.ok) return { why: d?.why ?? "none" };
    const ref = readPartRef(JSON.parse(JSON.stringify(d.ref))), look = (t) => { const f = findPart(t, ref); return f.el ? linesOf(t, f.el) : f.why; };
    return { name: ref.name, says: ref.says, deep: ref.deep, open: look(treeOfAnswer(now)), text: look(treeOfHtml(text)) };
  }, [raw, now, text]);
  const say = () => page.evaluate(s.say), key = (k) => page.keyboard.press(k);
  const open = async () => { await page.goto("https://shop.example/account"); await page.waitForTimeout(150); assert.equal(await page.evaluate(s.start), true); };
  /** The page changes, and the part is looked for in it. */
  const later = async (status, extra, rate) => {
    const raw = await page.evaluate(s.picked);
    assert.ok(!JSON.stringify(raw).includes("secret words"), "what people type is not read");
    assert.ok(!JSON.stringify(raw).includes("Not shown"), "nor what the page hides");
    html = body(status, extra).replace("<script>", `<script>window.__rate=${JSON.stringify(rate)};`);
    await page.goto("https://shop.example/account"); await page.waitForTimeout(150);
    const out = await follow(raw, await page.evaluate(s.outline), html);
    html = body("In transit");
    return out;
  };
  const extra = "<section class='promo'><h2>Sale</h2><p>Half price</p></section>";

  // 1. With the pointer: a cell of a table, then the row around it.
  await open();
  await page.mouse.move(5, 5); await page.click("#cell-9917");
  assert.equal((await say()).parts[0].says, "In transit");
  let got = await later("Delivered", extra);
  assert.deepEqual([got.open, got.text], [["Delivered"], ["Delivered"]], JSON.stringify(got));
  await open(); await page.click("#cell-9917"); await page.evaluate(s.widen);
  assert.equal((await say()).parts[0].says, "Order 48377 In transit");
  got = await later("Out for delivery", extra);
  assert.deepEqual([got.open, got.text], [["Order 48377 Out for delivery"], ["Order 48377 Out for delivery"]]);
  // Another press stands in the place of the first: room for one.
  await open(); await page.click("#cell-9917"); await page.click("h1");
  assert.deepEqual((await say()).parts.map((p) => p.says), ["Your account"]);

  // 2. Inside a component: a part that is only a number, and that the page's text does not hold.
  await open(); await page.locator("x-rate .v").click();
  assert.equal((await say()).parts[0].says, "84.91");
  got = await later("In transit", extra, "85.02");
  assert.deepEqual([got.deep, got.open, got.text], ["shadow", ["85.02"], "gone"], JSON.stringify(got));

  // 3. Inside a frame of the same site; the outline stands where the part is.
  await open(); await page.frameLocator("iframe[title=Queue]").locator(".n").click();
  assert.equal((await say()).parts[0].says, "12");
  got = await later("In transit", extra);
  assert.deepEqual([got.deep, got.open, got.text], ["frame", ["12"], "gone"], JSON.stringify(got));

  // 4. A frame of another site can't be followed, and says so.
  await open(); const far = await page.locator("#far").boundingBox(); await page.mouse.move(far.x + 40, far.y + 30); await page.mouse.click(far.x + 40, far.y + 30);
  let now = await say();
  assert.deepEqual([now.parts, now.refused?.why], [[], "frame"]);

  // 5. The keyboard alone: into the page, along, down, take, done.
  await open(); await page.mouse.move(1, 1);
  for (const k of ["ArrowDown", "ArrowRight", "ArrowDown", "ArrowRight"]) await key(k);
  await key("Enter");
  now = await say();
  assert.equal(now.end, "done"); assert.match(now.parts[0].says, /^Order Status Order 48213 Delivered/);
  await open(); await key("ArrowDown"); await key(" "); assert.equal((await say()).parts.length, 1); await key(" "); assert.equal((await say()).parts.length, 0);
  await key("Escape"); assert.equal((await say()).end, "stopped");
  // The arrows moved the outline, not the page's own things; and nothing is left behind.
  assert.equal(await page.evaluate(() => document.documentElement.children.length), 2);
  await page.evaluate(s.stop); assert.equal(await say(), null);

  if (process.env.SHOT) { await open(); await page.click("#cell-9917"); await page.mouse.move(120, 250); await page.waitForTimeout(100); await page.screenshot({ path: process.env.SHOT }); }
  console.log("parts picker: ok");
} finally { await browser.close(); }
