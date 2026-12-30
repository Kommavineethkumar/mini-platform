// Island, end to end on the real host: the pane (status, the two saved settings), and the bar the shell keeps in the top band
// (idle pill, a live Focus timer, the card with its row buttons, dismiss, keyboard, a finished entry), plus the Voice link
// coming up when Voice is installed afterwards. Run: node tools/e2e/island.e2e.mjs --binary target/release/mini
import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";
import { renderedText } from "./rendered-text.mjs";

const t = await setup();
const { host } = t;
const call = async (path, body, method = "POST") => {
  const r = await fetch(`${host.url}${path}`, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const invoke = (action, input) => call("/api/v1/actions/invoke", { action, input });
const view = (page, v) => page.frames().find((f) => !f.isDetached() && f.url().includes("/apps/dev.mini.island/") && new URL(f.url()).searchParams.get("view") === v);
const bar = async (page) => { const f = view(page, "bar"); assert.ok(f, "the island bar frame is mounted by the shell"); return f; };
const waitUntil = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms; let last;
  for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } if (Date.now() > end) throw new Error(`timed out: ${what}${last ? ` (${last.message.split("\n")[0]})` : ""}`); await new Promise((r) => setTimeout(r, 150)); }
};
const pillText = async (page) => renderedText((await bar(page)).locator(".pill .d-title").first());
// The island bar's iframe is resized by the shell (island.dock) after the card is drawn; a click during that lands on the page underneath.
// So click only once (1) the app's own finite animations are over (the card's 180 ms fade-and-drop, the row-bar width transition: nothing
// else in the bar moves, measured: the pill and the frame never move at all, idle or open), (2) the target's box is identical two animation
// frames apart (0.01 px: float noise only), and (3) the page shows the bar frame, and the frame shows the target (or something inside it),
// at the target's centre.
const settledClick = async (page, loc) => {
  await waitUntil(async () => {
    const ended = await loc.evaluate((el) => el.ownerDocument.getAnimations().every((an) => !Number.isFinite(an.effect?.getTiming().iterations) || an.playState === "finished"));
    if (!ended) return false;
    const a = await loc.boundingBox(); if (!a) return false;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const b = await loc.boundingBox(); if (!b || ["x", "y", "width", "height"].some((k) => Math.abs(a[k] - b[k]) > 0.01)) return false;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    if (!(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName === "IFRAME", [x, y]))) return false;
    return loc.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = el.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && (hit === el || el.contains(hit)); });
  }, "click target settled and reachable");
  await loc.click();
};

// Each open uses its own browser (`fresh`): system Chrome on this Mac is killed ~30 s after launch by something outside the repo, so no browser may live that long.
try {
  const { page, frame: pane } = await t.open("dev.mini.island", { fresh: true, shell: "Island", view: "main", w: 1100, h: 700 });

  // Choosing an app in "All apps" closes the launcher; its scrim would swallow every click on the bar. Nothing is worked around here:
  // if the launcher stayed open, this fails with its own name instead of every card check timing out.
  await check("shell: choosing Island in All apps closes the launcher (no scrim left over the page)", async () => {
    await page.locator(".lc-scrim").waitFor({ state: "detached", timeout: 5000 });
    assert.equal(await page.getByRole("dialog").count(), 0);
  });

  await check("pane: says what the island is, and nothing of Voice while Voice is not installed", async () => {
    // biome-ignore lint/performance/useDomNodeTextContent: asserts on the text a person can see, not hidden nodes
    const txt = await pane.evaluate(() => document.body.innerText);
    assert.match(txt, /The island is the pill in the middle of the top bar\. It shows what your apps are doing/);
    assert.doesNotMatch(txt, /voice/i);
    assert.equal(await pane.getByRole("button", { name: "Start voice" }).count(), 0);
    assert.equal(await pane.locator("select").inputValue(), "3", "the documented default is 3 entries");
    assert.equal(await pane.getByRole("switch", { name: "Voice button" }).count(), 0);
  });

  await check("bar: with nothing running the island rests as an idle 'Mini' pill", async () => {
    await waitUntil(async () => (await bar(page)).locator(".pill.idle").count(), "idle pill");
    assert.equal(await (await bar(page)).locator(".pill.idle").getAttribute("aria-label"), "Mini is idle");
  });

  await check("bar: a Focus timer appears as the live pill with its time left", async () => {
    await host.install("dev.mini.focus");
    const r = await invoke("focus.session.start.v1", { minutes: 15, title: "Writing" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const time = async () => renderedText((await bar(page)).locator(".pill .d-num").first());
    await waitUntil(async () => /^Focus$/.test(await pillText(page)) && /^1[45]:\d\d$/.test(await time()), "Focus pill");
    const first = await time();
    await waitUntil(async () => (await time()) < first, "the pill counts down");
    // The app's name arrives with the shell's app list, a moment after the entry itself.
    await waitUntil(async () => /^Focus, Focus, Counting down to the end of the block, 1[45]:\d\d\. Open activity$/.test(await (await bar(page)).locator(".pill").first().getAttribute("aria-label")), "pill label names the app 'Focus'");
  });

  await check("card: clicking the pill opens the list; clicking it again, or clicking outside it, closes it", async () => {
    const b = await bar(page); const pill = b.locator(".pill").first();
    await settledClick(page, pill);
    await b.locator('.card[role="dialog"]').waitFor();
    assert.equal(await pill.getAttribute("aria-expanded"), "true");
    assert.equal(await b.locator(".row").count(), 1);
    assert.match(await renderedText(b.locator(".row-app")), /^Focus$/);
    await settledClick(page, pill);
    await b.locator(".card").waitFor({ state: "detached" });
    await settledClick(page, pill); await b.locator(".card").waitFor();
    await pane.locator("body").click({ position: { x: 5, y: 5 } }); // the shell turns a click outside the bar into island.collapse
    await b.locator(".card").waitFor({ state: "detached" });
  });

  // The card closes on Escape.
  await check("card: Escape closes the card", async () => {
    const b = await bar(page);
    await settledClick(page, b.locator(".pill").first()); await b.locator(".card").waitFor();
    await page.keyboard.press("Escape");
    await b.locator(".card").waitFor({ state: "detached", timeout: 3000 });
  });

  await check("card: the row opens the owning app (Focus) in the workspace", async () => {
    const b = await bar(page);
    // The card may still be open from the check above (a person would click the pill again to fold it), then open it.
    if (!(await b.locator(".card").count())) { await settledClick(page, b.locator(".pill").first()); await b.locator(".card").waitFor(); }
    await settledClick(page, b.locator(".row-main"));
    const focusView = await waitUntil(() => page.frames().find((f) => !f.isDetached() && f.url().includes("/apps/dev.mini.focus/") && new URL(f.url()).searchParams.get("view") === "main"), "Focus view");
    await focusView.waitForSelector("#app > *", { timeout: 15000 }); // drawn and talking to the host before the next check dismisses its entry
    await b.locator(".card").waitFor({ state: "detached" }); // choosing a row folds the card (observed); the next check opens it afresh
  });

  await check("card: Dismiss hides the entry from the island but the Focus session keeps running", async () => {
    const b = await bar(page);
    await settledClick(page, b.locator(".pill").first()); await b.locator(".card").waitFor();
    const dismiss = b.getByRole("button", { name: /^Dismiss Focus/ });
    await settledClick(page, dismiss);
    await waitUntil(async () => (await bar(page)).locator(".pill.idle").count(), "idle again after dismiss");
    const s = await invoke("focus.session.status.v1", {});
    assert.equal(s.json.output?.session?.status, "active", JSON.stringify(s.json));
  });

  await check("bar: finishing the session shows it as a finished entry; cancelling a new one clears it", async () => {
    const label = async () => (await bar(page)).locator(".pill").first().getAttribute("aria-label");
    await invoke("focus.session.cancel.v1", {});
    const r = await invoke("focus.session.start.v1", { minutes: 15, title: "Reading" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await waitUntil(async () => /Focus/.test(await pillText(page)), "second Focus pill");
    const c = await invoke("focus.session.complete.v1", {});
    assert.equal(c.status, 200, JSON.stringify(c.json));
    await waitUntil(async () => /^Focus, Focus block complete, .*finished\. Open activity$/.test(await label()), "finished after completing");
    await invoke("focus.session.start.v1", { minutes: 15, title: "Sorting" });
    await waitUntil(async () => /1[45]:\d\d\. Open activity$/.test(await label()), "third Focus pill");
    const gone = await invoke("focus.session.cancel.v1", {});
    assert.equal(gone.status, 200, JSON.stringify(gone.json));
    await waitUntil(async () => !/\d\d:\d\d/.test(await label()), "nothing counts down after cancelling");
  });

  // Opening Focus from the card replaced the Island pane in the workspace: open it again the way a person does.
  await check("Voice: installed afterwards, its link comes up; the page then speaks of it and the bar gets its button", async () => {
    await host.install("dev.mini.voice");
    await waitUntil(async () => (await bar(page)).getByRole("button", { name: "Start voice" }).count(), "Start voice beside the pill");
    const v = await t.open("dev.mini.island", { fresh: true, shell: "Island", view: "main", w: 1100, h: 700 });
    await v.frame.getByText("Voice is connected.", { exact: false }).waitFor();
    await v.frame.getByRole("button", { name: "Start voice" }).waitFor();
    assert.equal(await v.frame.getByRole("switch", { name: "Voice button" }).getAttribute("aria-checked"), "true", "on by default");
    await v.page.close();
  });

  await check("settings: Entries shown and Voice button are saved and survive reloading the shell page", async () => {
    const p1 = await t.open("dev.mini.island", { fresh: true, shell: "Island", view: "main", w: 1100, h: 700 });
    await p1.frame.locator("select").selectOption("2");
    await p1.frame.getByRole("switch", { name: "Voice button" }).click();
    assert.equal(await p1.frame.getByRole("switch", { name: "Voice button" }).getAttribute("aria-checked"), "false");
    await waitUntil(async () => !(await (await bar(p1.page)).getByRole("button", { name: "Start voice" }).count()), "the button beside the pill goes with the switch");
    await p1.page.waitForTimeout(800);
    await p1.page.reload();
    const again = await waitUntil(async () => { const f = view(p1.page, "main"); if (f) { await f.waitForSelector("select", { timeout: 3000 }); return f; } return null; }, "island pane restored after reload", 30000);
    assert.equal(await again.locator("select").inputValue(), "2");
    assert.equal(await again.getByRole("switch", { name: "Voice button" }).getAttribute("aria-checked"), "false");
    await p1.page.close();
  });

  await check("settings: they also survive quitting and reopening Mini (host restart)", async () => {
    await page.close();
    await host.stop(); await host.restart();
    const p2 = await t.open("dev.mini.island", { fresh: true, shell: "Island", view: "main", w: 1100, h: 700 });
    assert.equal(await p2.frame.locator("select").inputValue(), "2");
    assert.equal(await p2.frame.getByRole("switch", { name: "Voice button" }).getAttribute("aria-checked"), "false");
  });

  await check("settings: Entries shown is clamped: a value outside 1-5 saved by hand shows as the nearest allowed", async () => {
    for (const [saved, shown] of [[99, "5"], [0, "1"]]) {
      const r = await call("/api/v1/apps/dev.mini.island/settings", { maxVisible: saved }, "PUT");
      assert.equal(r.status, 200, JSON.stringify(r.json));
      const p3 = await t.open("dev.mini.island", { fresh: true, shell: "Island", view: "main", w: 1100, h: 700 });
      assert.equal(await p3.frame.locator("select").inputValue(), shown, `saved ${saved}`);
      await p3.page.close();
    }
  });
} finally { await t.close(); }
// Chrome's notes on the shell page's own stylesheet preload say nothing about the island.
done(t.errors.filter((e) => !/preload/.test(e)));
