// Send to my phone (Remote's `share.url` and `share.text`), on the real host, in Mini's own shell, with a second page as the phone.
//
//   node tools/e2e/send-to-phone.e2e.mjs --binary target/debug/mini [--host-only]
//
// First the host alone, over HTTP (this part needs no browser: --host-only stops after it): which paired phones are handed what is
// held for them, and which may answer, by the scope they were paired at. Then the whole way in Chrome: an app in the shell sends a
// page and a list with no phone paired, the view keeps them and leads to pairing, a phone pairs over a direct link, shows both,
// opens nothing by itself, says it saw them, ticks, and is done; the computer says so and takes one back.
//
// The phone is headless Chrome in a phone's shape with an iPhone's name, over plain http on this machine. What only a real phone can
// show (its own browser opening the link, its share sheet, copying without a secure page, a locked or sleeping phone) is not here.
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { newItemId, readShare, toPhoneCommand, toPhoneItem } from "../../apps/remote/src/tophone.ts";
import { check, done, setup, shots, startRealHost } from "./lib.mjs";

const flag = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const binary = resolve(flag("--binary", "target/debug/mini"));
const hostOnly = process.argv.includes("--host-only");
const until = async (what, fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

// ================================================================ the host alone

async function hostChecks() {
  const host = await startRealHost(binary);
  const events = [];
  let ws;
  try {
    await host.install("dev.mini.notes");
    await host.install("dev.mini.remote");
    const call = async (base, token, method, path, body) => {
      const r = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const mac = (method, path, body) => call(host.url, host.shellToken, method, path, body);
    ws = new WebSocket(`${host.url.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(host.shellToken)}`);
    ws.addEventListener("message", (m) => { try { const v = JSON.parse(String(m.data)); if (v.type === "remote.command") events.push(v); } catch { /* not JSON */ } });
    await new Promise((ok, no) => { ws.addEventListener("open", ok, { once: true }); ws.addEventListener("error", no, { once: true }); });

    const read = readShare("share.text", { text: "- [ ] Socks\n- [ ] Tent", title: "Packing list" }, "dev.mini.notes", newItemId());
    assert.ok(read.ok);
    const held = { v: 1, items: [{ id: read.item.id, kind: "text", title: read.item.title, text: read.item.text, from: "Notes", at: Date.now() }], done: [] };
    const publish = () => mac("PUT", "/api/v1/remote/shell-state", { activeAppId: null, focusedItemId: null, openViews: [], activities: [], statusItems: [toPhoneItem(held)], presenting: false });
    const pair = async (scope, selectedApps = []) => {
      await mac("POST", "/api/v1/remote/pairing/stop", {});
      const p = (await mac("POST", "/api/v1/remote/pairing/start", { mode: "direct", scope, selectedApps, ttlMinutes: 5, deviceTtlMinutes: 5 })).body;
      const base = `http://127.0.0.1:${new URL(p.directPairingUrl).port}/api/v1/remote/client/${p.sessionId}`;
      const c = await call(base, null, "POST", "/pair", { code: p.pairCode, deviceName: "Mobile Safari" });
      assert.equal(c.status, 200, JSON.stringify(c.body));
      return { state: () => call(base, c.body.clientToken, "GET", "/state"), send: (cmd) => call(base, c.body.clientToken, "POST", "/command", { ...cmd, commandId: crypto.randomUUID(), deadline: Date.now() + 10_000 }), noToken: () => call(base, "nope", "GET", "/state") };
    };
    const itemIn = (r) => (r.body?.snapshot?.shell?.statusItems ?? []).find((x) => x.appId === "core.tophone")?.tophone;
    const seen = toPhoneCommand({ tophone: 1, kind: "seen", id: read.item.id, phone: "iPhone" });

    await check("host: Remote declares both intents, and the chooser is offered Send to my phone for a page and for words", async () => {
      for (const intent of ["share.url", "share.text"]) {
        const h = (await mac("GET", `/api/v1/intents?intent=${intent}&from=dev.mini.notes&context=current`)).body.handlers;
        assert.ok(h.some((x) => x.appId === "dev.mini.remote" && x.title === "Send to my phone" && x.kind === "view"), JSON.stringify(h));
      }
    });
    await check("host: a phone with full access is handed what is held, whole, and its word that it was seen reaches the shell as from a phone", async () => {
      const phone = await pair("full");
      await publish();
      assert.deepEqual(itemIn(await phone.state()), held);
      events.length = 0;
      assert.equal((await phone.send({ ...seen, via: "host" })).status, 200);
      const ev = await until("the shell's event", async () => events.find((e) => e.viewId === "tophone"));
      assert.equal(ev.via, "paired", "the host says who sent it, whatever the phone wrote");
      assert.equal(ev.appId, "core");
      assert.equal(ev.openIfClosed, false);
      assert.deepEqual(ev.params, seen.params);
      assert.notEqual((await phone.noToken()).status, 200, "no token, no state");
    });
    await check("host: this computer's own word is never marked as a phone's", async () => {
      events.length = 0;
      assert.equal((await mac("POST", "/api/v1/remote/act", { ...toPhoneCommand({ tophone: 1, kind: "takeback", id: read.item.id }), via: "paired" })).status, 200);
      const ev = await until("the shell's event", async () => events.find((e) => e.viewId === "tophone"));
      assert.equal(ev.via, undefined);
    });
    await check("host: a read only phone is handed it but may not answer", async () => {
      const phone = await pair("read_only");
      await publish();
      assert.deepEqual(itemIn(await phone.state()), held);
      events.length = 0;
      const r = await phone.send(seen);
      assert.equal(r.status, 403);
      assert.equal(r.body?.error?.code, "forbidden");
      assert.equal(events.length, 0);
    });
    await check("host: a phone paired for approvals only or for some apps is never handed it, not even when Remote and Notes are those apps", async () => {
      for (const [scope, apps] of [["approvals_only", []], ["selected_apps", ["dev.mini.notes", "dev.mini.remote"]]]) {
        const phone = await pair(scope, apps);
        await publish();
        const s = await phone.state();
        assert.equal(s.status, 200);
        assert.equal(itemIn(s), undefined);
        assert.equal(JSON.stringify(s.body).includes("Socks"), false);
        assert.equal((await phone.send(seen)).status, 403);
      }
    });
  } finally {
    ws?.close();
    await host.close();
  }
}

// ================================================================ the whole way

async function browserChecks() {
  const t = await setup();
  const S = (name) => join(shots, `send-to-phone-${name}.png`);
  const flat = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  let phone;
  try {
    for (const a of ["dev.mini.notes", "dev.mini.browser", "dev.mini.remote"]) await t.host.install(a);
    const { page, frame: notes } = await t.open("dev.mini.notes", { shell: "Notes", w: 1360, h: 780 });
    await page.waitForTimeout(800);
    /** What any app's Send to… does, from Notes' own frame: the bridge message, asking to choose. */
    const share = async (intent, data) => {
      await notes.evaluate(([i, d]) => { parent.postMessage({ mini: 1, id: `e2e${Date.now()}`, type: "intent.send", intent: i, data: d, choose: true }, "*"); }, [intent, data]);
      const chooser = page.getByRole("dialog").filter({ hasText: "Send to my phone" });
      await chooser.waitFor();
      await page.screenshot({ path: S(`chooser-${intent.slice(6)}`) });
      await chooser.getByRole("option", { name: /Send to my phone/ }).or(chooser.getByRole("button", { name: /Send to my phone/ })).first().click();
    };
    /** The Remote frame that has `selector`. */
    const remote = (selector) => until(`Remote with ${selector}`, async () => {
      for (const f of page.frames()) if (f.url().includes("/apps/dev.mini.remote/") && !f.isDetached() && await f.locator(selector).first().isVisible().catch(() => false)) return f;
      return null;
    }, 20000);

    await check("with no phone paired, a page sent to the phone is kept, and the view says so and leads to pairing", async () => {
      await share("share.url", { url: "https://ferry.example/times", title: "Ferry times" });
      const f = await remote(".tp-strip, .tp");
      await until("the words", async () => /Kept here until a phone is paired|No phone is paired yet/.test(flat(await f.locator("#app").textContent())));
      await page.screenshot({ path: S("unpaired") });
      await f.locator(".tp-next button", { hasText: "Pair a phone" }).click();
      const p = await remote(".pairing");
      assert.match(flat(await p.locator(".pairing").textContent()), /“Ferry times” goes to your phone as soon as it is paired/);
      await page.screenshot({ path: S("pairing") });
    });

    await check("a phone pairs, finds the page waiting, says it saw it, and opens nothing by itself", async () => {
      const f = await remote(".pairing");
      await f.getByRole("button", { name: "Pair on this network" }).click();
      await f.getByText(/Expires in/).waitFor();
      const url = new URL(await f.locator('input[aria-label="Pairing link"]').inputValue());
      url.hostname = "127.0.0.1";
      const ctx = await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
      // Headless Chrome's speech recogniser crashes the tab when asked whether it works on the device (labs-round12-a.e2e.mjs).
      await ctx.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; });
      phone = await ctx.newPage();
      phone.setDefaultTimeout(15000);
      await phone.goto(url.href);
      await phone.locator(".fc-card").waitFor({ timeout: 20000 });
      assert.equal(await phone.locator(".fc-title").first().textContent(), "Ferry times");
      assert.equal(await phone.locator(".fc-site").first().textContent(), "ferry.example");
      const a = phone.locator(".fc-acts a").first();
      assert.deepEqual([await a.getAttribute("href"), await a.getAttribute("target"), await a.getAttribute("rel")], ["https://ferry.example/times", "_blank", "noopener noreferrer"]);
      assert.equal(ctx.pages().length, 1, "nothing opened by itself");
      await phone.screenshot({ path: S("phone-link") });
      await f.locator(".pair-joined").waitFor();
      await page.screenshot({ path: S("joined") });
      await f.locator(".pair-joined").getByRole("button", { name: "Done" }).click();
      const seen = await remote(".tp-row, .tp-strip");
      await until("Seen on iPhone", async () => /Seen on iPhone/.test(flat(await seen.locator("#app").textContent())));
      await page.screenshot({ path: S("seen") });
    });

    await check("a list is in the hand a moment later, as text, with boxes ticked on the phone only", async () => {
      await share("share.text", { title: "Packing list", text: "For Friday\n- [ ] Socks\n- [x] Tent\n<img src=x onerror=alert(1)>" });
      const card = phone.locator(".fc-card", { hasText: "Packing list" });
      await card.waitFor({ timeout: 20000 });
      assert.equal(await card.locator("img").count(), 0);
      assert.match(flat(await card.textContent()), /<img src=x onerror=alert\(1\)>/);
      await card.getByText("Socks").click();
      assert.deepEqual(await card.locator("input[type=checkbox]").evaluateAll((els) => els.map((e) => e.checked)), [true, true]);
      await phone.screenshot({ path: S("phone-list") });
      await phone.emulateMedia({ colorScheme: "dark" });
      await phone.waitForTimeout(300);
      await phone.screenshot({ path: S("phone-list-dark") });
      await phone.emulateMedia({ colorScheme: "light" });
    });

    await check("Done on the phone takes it away on both ends, and it stays away when the phone's page is opened again", async () => {
      await phone.getByRole("button", { name: "Done with “Packing list”" }).click();
      await phone.locator(".fc-undo").waitFor();
      const f = await remote(".tp-row, .tp-strip");
      await until("Done on iPhone", async () => /Done on iPhone/.test(flat(await f.locator("#app").textContent())), 20000);
      await page.screenshot({ path: S("done") });
      await phone.reload();
      await phone.locator(".fc-card", { hasText: "Ferry times" }).waitFor();
      assert.equal(await phone.locator(".fc-card", { hasText: "Packing list" }).count(), 0);
    });

    await check("starting the shell again sends nothing twice, and what is held is still there", async () => {
      await page.reload();
      await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
      await page.waitForTimeout(4000);
      assert.equal(await phone.locator(".fc-card").count(), 1);
    });

    await check("Take it back on the computer takes the card off the phone", async () => {
      await page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Remote", exact: true }).first().click().catch(() => undefined);
      await notesShareAgain();
      const f = await remote(".tp-strip button, .tp-row button");
      await page.screenshot({ path: S("again") });
      await f.getByRole("button", { name: /Take it back|Take back “Ferry times”/ }).first().click();
      await until("the card gone", async () => (await phone.locator(".fc-card").count()) === 0, 20000);
    });
    /** The same page sent again is one card, not two; the shell page was started again, so Notes has a new frame. */
    async function notesShareAgain() {
      const nf = await until("the Notes frame", async () => page.frames().find((x) => x.url().includes("/apps/dev.mini.notes/") && x.url().includes("view=main") && !x.isDetached()), 20000);
      await nf.evaluate(() => { parent.postMessage({ mini: 1, id: `e2e${Date.now()}`, type: "intent.send", intent: "share.url", data: { url: "https://ferry.example/times", title: "Ferry times" }, choose: true }, "*"); });
      const chooser = page.getByRole("dialog").filter({ hasText: "Send to my phone" });
      await chooser.waitFor();
      await chooser.getByText("Send to my phone").first().click();
      await phone.waitForTimeout(1500);
      assert.equal(await phone.locator(".fc-card").count(), 1);
    }
  } finally { await t.close(); }
}

await hostChecks();
if (!hostOnly) await browserChecks();
done();
