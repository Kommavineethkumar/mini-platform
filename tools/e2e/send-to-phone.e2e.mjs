// Send to my phone (Remote's `share.url` and `share.text`) on the real host, over HTTP, with no browser.
//
//   node tools/e2e/send-to-phone.e2e.mjs --binary target/debug/mini
//
// Which paired phones are handed what is held for them, and which may answer, by the scope they were paired at; and that a phone's
// word is always marked as a phone's. What each end shows is in apps/remote/test/tophone.ui.test.tsx.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { newItemId, readShare, toPhoneCommand, toPhoneItem } from "../../apps/remote/src/tophone.ts";
import { check, done, startRealHost } from "./lib.mjs";

const flag = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const binary = resolve(flag("--binary", "target/debug/mini"));
const until = async (what, fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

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

await hostChecks();
done();
