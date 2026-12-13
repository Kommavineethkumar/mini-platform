#!/usr/bin/env node
// Visible hands, end to end in the real desktop window (Linux): the Agent drives a native Browser page and the engine's page
// layer draws its cursor and the trail of its last target. Nothing here stands in for the product except the model.
//
//   pnpm -r --filter "@mini-app/browser..." --filter "@mini-app/agent..." --filter "@mini/shell..." build
//   node tools/pack-apps.mjs --apps browser,agent --out /tmp/hands-agent-pkgs
//   cargo build -p mini --offline
//   MINI_HANDS_AGENT_OUT=/tmp/hands-agent-out timeout 400 xvfb-run -a -s "-screen 0 1440x900x24" dbus-run-session -- \
//     node tools/hands-agent-check.mjs --binary target/debug/mini --packages /tmp/hands-agent-pkgs
//
// Each pass starts `mini --dev` (the desktop app, the real shell from ui/shell/dist through MINI_DEV_UI=1) on a fresh temporary
// profile (developer mode: a freshly packed dev.mini.* package installs from a file, recorded as `dev`), installs the Browser and the Agent, registers a scripted OpenAI-compatible mock model, opens the Browser in a pane,
// and asks the Agent (agent.ask.v1) to buy something on a local test page. The mock answers with tool calls: navigate to the
// page, snapshot it, click "Add to cart", click "Checkout", then a final answer. It holds its answer after each click while
// this script photographs the screen (ImageMagick `import -window root`) and the page itself (host.webview `capture`), so the
// pictures show the moment between two of the agent's steps. Pending requests the run raises are allowed, as a person would in
// Requests. The page reports each click to the test server, which is how the click is confirmed.
//
// Pass 1 turns on the Browser's Labs switch `labsHands` (PUT /api/v1/apps/dev.mini.browser/settings) and expects, after the
// second click, the agent's cursor on Checkout and a trail mark around "Add to cart"; then a real pointer (xdotool) over the
// cursor's body lights up its press target, and a press there shows the hint, pauses the agent's tab and does not click the
// page. Pass 2 (negative control) leaves the switch off and expects the cursor (drawn without Labs too), no trail and no press
// target. Pictures named `*-at-once` are taken 250 ms after a step ended; the others once the native page is on screen (on
// Linux a pop-up over the page, such as the "agent opened" toast, hides it for a while; the timeline in the log says how long).
// `*-screen.png` is the real window (import -window root); `*-page.png` is the engine's own capture of the page.
//
// Output: pictures and logs in $MINI_HANDS_AGENT_OUT (default /tmp/mini-hands-agent), and a last line
// "HANDS-AGENT RESULT OK" or "HANDS-AGENT RESULT FAIL". Flags: --only on|off runs one pass. KEEP=1 keeps the profiles.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const BIN = resolve(arg("binary", join(root, "target/debug/mini")));
const PKGS = resolve(arg("packages", join(root, "packages/.local")));
const ONLY = arg("only", "");
const OUT = resolve(process.env.MINI_HANDS_AGENT_OUT ?? "/tmp/mini-hands-agent");
const BROWSER = "dev.mini.browser", AGENT = "dev.mini.agent";
const MARK = "HANDSCHECK";
const FINAL = "Done: the item is in the cart and the order is placed.";

mkdirSync(OUT, { recursive: true });
const failures = [];
const log = (...a) => console.log("HANDS-AGENT", ...a);
const check = (pass, label, ok, detail = "") => {
  log(`${ok ? "ok  " : "FAIL"} [${pass}] ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(`[${pass}] ${label}${detail ? `: ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const [what, p] of [["binary", BIN], ["shell", join(root, "ui/shell/dist/index.html")], ["Browser package", join(PKGS, `${BROWSER}.minipkg`)], ["Agent package", join(PKGS, `${AGENT}.minipkg`)]]) {
  if (!existsSync(p)) { log(`missing ${what}: ${p} (see the build steps at the top of this file)`); log("RESULT FAIL"); process.exit(1); }
}
if (!process.env.DISPLAY) { log("no DISPLAY: run under xvfb-run (see the top of this file)"); log("RESULT FAIL"); process.exit(1); }

// ---------------------------------------------------------------- the test page

/** Where the two buttons sit in the page (CSS pixels of its viewport), so the pictures can be checked without trusting the run. */
const ADD = { x: 80, y: 150, w: 160, h: 44 };
const CHECKOUT = { x: 460, y: 300, w: 160, h: 44 };
/** A lime square at a known spot of the page: finds the page's origin in a picture of the whole screen. */
const MARKER = { x: 20, y: 20, s: 16 };
const PAGE = `<!doctype html><meta charset="utf-8"><title>Shop checkout</title>
<body style="margin:0;background:#fff;font:16px sans-serif;color:#222">
<div style="position:absolute;left:${MARKER.x}px;top:${MARKER.y}px;width:${MARKER.s}px;height:${MARKER.s}px;background:#00ff00"></div>
<h1 style="position:absolute;left:80px;top:50px;margin:0;font-size:26px">Tiny shop</h1>
<button id="add" style="position:absolute;left:${ADD.x}px;top:${ADD.y}px;width:${ADD.w}px;height:${ADD.h}px;font-size:16px">Add to cart</button>
<button id="checkout" style="position:absolute;left:${CHECKOUT.x}px;top:${CHECKOUT.y}px;width:${CHECKOUT.w}px;height:${CHECKOUT.h}px;font-size:16px">Checkout</button>
<p id="status" style="position:absolute;left:80px;top:420px;margin:0">Cart is empty.</p>
<script>
  const hit = (b, e) => fetch('/hit?b=' + b + '&trusted=' + e.isTrusted).catch(() => {});
  document.getElementById('add').onclick = (e) => { document.getElementById('status').textContent = 'One item in the cart.'; hit('add', e); };
  document.getElementById('checkout').onclick = (e) => { document.getElementById('status').textContent = 'Order placed.'; hit('checkout', e); };
</script>`;

const hits = [];
const site = createServer((q, r) => {
  const u = new URL(q.url, "http://x");
  if (u.pathname === "/hit") { hits.push({ b: u.searchParams.get("b"), trusted: u.searchParams.get("trusted"), at: Date.now() }); r.end("ok"); return; }
  if (u.pathname === "/favicon.ico") { r.statusCode = 404; r.end(); return; }
  r.setHeader("content-type", "text/html; charset=utf-8");
  r.end(PAGE);
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const SITE = `http://127.0.0.1:${site.address().port}`;
const PAGE_URL = `${SITE}/shop`;

// ---------------------------------------------------------------- the mock model

/** Scripted OpenAI-compatible model. `stage(name)` is awaited before it answers after each click (the harness photographs). */
const model = { requests: [], stage: async () => {}, notes: [] };
const modelServer = createServer(async (req, res) => {
  if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
  let raw = "";
  for await (const c of req) raw += c;
  let body = {};
  try { body = JSON.parse(raw || "{}"); } catch { /* answered below */ }
  const msgs = body.messages ?? [];
  const text = (c) => (typeof c === "string" ? c : JSON.stringify(c ?? ""));
  const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
  const ours = msgs.some((m) => m.role === "user" && text(m.content).includes(MARK));
  const names = (body.tools ?? []).map((t) => t.function?.name ?? t.name).filter(Boolean);
  const find = (re) => names.find((n) => re.test(n));
  // What the agent did so far in this turn: each tool call with its result.
  const calls = [];
  const byId = new Map();
  for (const m of msgs.slice(Math.max(0, lastUser))) {
    if (m.role === "assistant") for (const tc of m.tool_calls ?? []) { const c = { name: tc.function?.name, args: tc.function?.arguments, result: undefined }; calls.push(c); byId.set(tc.id, c); }
    if (m.role === "tool") { const c = byId.get(m.tool_call_id); if (c) c.result = text(m.content); }
  }
  const did = (re) => calls.filter((c) => re.test(c.name ?? ""));
  if (ours && calls.length) { const c = calls.at(-1); model.notes.push({ tool: c.name, args: c.args, result: (c.result ?? "").slice(0, 1500) }); }
  const NAV = /^browser_+navigate_+v1$/, SNAP = /^browser_+snapshot_+v1$/, CLICK = /^browser_+click_+v1$/;
  let plan;
  if (!ours) plan = { text: "OK." };
  else if (!find(NAV) && names.includes("activate_tools") && !did(/^activate_tools$/).length) plan = { tool: ["activate_tools", { namespaces: ["browser"] }] };
  else if (!find(NAV)) plan = { text: `I could not find the Browser's tools (offered: ${names.join(", ")}).` };
  else if (!did(NAV).length) plan = { tool: [find(NAV), { url: PAGE_URL, newTab: true }] };
  else if (!did(SNAP).length) plan = { tool: [find(SNAP), {}] };
  else {
    const snap = did(SNAP)[0].result ?? "";
    const refOf = (label) => { const i = snap.indexOf(label); const m = i >= 0 ? /ref=([A-Za-z0-9_-]+)/.exec(snap.slice(i, i + 160)) : null; return m?.[1]; };
    const clicks = did(CLICK);
    if (clicks.length === 0) { const ref = refOf("Add to cart"); plan = { tool: [find(CLICK), ref ? { ref } : { text: "Add to cart" }] }; }
    else if (clicks.length === 1) { await model.stage("click1"); const ref = refOf("Checkout"); plan = { tool: [find(CLICK), ref ? { ref } : { text: "Checkout" }] }; }
    else { await model.stage("click2"); plan = { text: FINAL }; }
  }
  model.requests.push({ ours, tools: names.length, calls: calls.map((c) => c.name), plan: plan.tool ? `${plan.tool[0]} ${JSON.stringify(plan.tool[1])}` : `text: ${plan.text}` });
  if (ours) log(`model step ${model.requests.filter((r) => r.ours).length}: ${model.requests.at(-1).plan}`);
  const id = `chatcmpl_${model.requests.length}_${Date.now()}`;
  if (body.stream === false) {
    res.writeHead(200, { "content-type": "application/json" });
    const message = plan.tool ? { role: "assistant", content: null, tool_calls: [{ id: `call_${model.requests.length}`, type: "function", function: { name: plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } : { role: "assistant", content: plan.text };
    res.end(JSON.stringify({ id, object: "chat.completion", model: body.model, choices: [{ index: 0, message, finish_reason: plan.tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 500, completion_tokens: 20, total_tokens: 520 } }));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
  send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
  if (plan.text) send({ choices: [{ index: 0, delta: { content: plan.text } }] });
  if (plan.tool) send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${model.requests.length}`, type: "function", function: { name: plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: plan.tool ? "tool_calls" : "stop" }] });
  send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
  res.end("data: [DONE]\n\n");
});
await new Promise((ok) => modelServer.listen(0, "127.0.0.1", ok));
const MODEL_URL = `http://127.0.0.1:${modelServer.address().port}/v1`;

// ---------------------------------------------------------------- pictures

/** A PNG as raw RGB, read with ImageMagick. */
function rgb(file) {
  const [w, h] = execFileSync("identify", ["-format", "%w %h", file]).toString().trim().split(/\s+/).map(Number);
  const buf = execFileSync("convert", [file, "-depth", "8", "rgb:-"], { maxBuffer: 1 << 28 });
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? null : [buf[(y * w + x) * 3], buf[(y * w + x) * 3 + 1], buf[(y * w + x) * 3 + 2]]);
  return { w, h, at };
}
/** The agent's colour (#6d5efc), solid: the cursor's fill. */
const solidAgent = ([r, g, b]) => r >= 85 && r <= 140 && g >= 70 && g <= 125 && b >= 225;
/** The agent's colour at the trail's opacity (.55 over white is about 175,166,253), or anything bluer-purple than grey. */
const agentTint = ([r, g, b]) => b >= 220 && b - r >= 40 && b - g >= 45;
const lime = ([r, g, b]) => g >= 235 && r <= 30 && b <= 30;
const count = (img, x0, y0, w, h, pred, ox = 0, oy = 0, scale = 1) => {
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const p = img.at(Math.round((ox + x) * scale), Math.round((oy + y) * scale)); if (p && pred(p)) n++; }
  return n;
};
/** Where the page's (0,0) is in a picture of the screen, from the lime marker. */
function pageOrigin(img) {
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const p = img.at(x, y);
    if (p && lime(p) && img.at(x + MARKER.s - 2, y + MARKER.s - 2) && lime(img.at(x + MARKER.s - 2, y + MARKER.s - 2))) return { x: x - MARKER.x, y: y - MARKER.y };
  }
  return null;
}
const center = (box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
/** What a picture shows: the agent's cursor at `at` (the centre of the button it acted on) and a trail mark around `trailBox`. */
function measure(img, ox, oy, scale, at = CHECKOUT, trailBox = ADD) {
  const c = center(at);
  // The cursor's arrow sits down and right of its tip (the tip is the point it acts on): a 14 px box over its body.
  const cursor = count(img, c.x + 1, c.y + 1, 14, 14, solidAgent, ox, oy, scale);
  // The trail mark is a 2 px dashed outline 4 px outside the button's box: its top and bottom edges.
  const tx = trailBox.x - 4, ty = trailBox.y - 4, tw = trailBox.w + 8, th = trailBox.h + 8;
  const trail = count(img, tx, ty, tw, 2, agentTint, ox, oy, scale) + count(img, tx, ty + th - 2, tw, 2, agentTint, ox, oy, scale);
  // Control: the same outline shifted 30 px further out, where nothing of the agent's should be.
  const blank = count(img, tx - 30, ty - 30, tw + 60, 2, agentTint, ox, oy, scale);
  // The press target is a 22 px circle at the tip + (4, 5); hovered it shows a tinted disc and ring. Counted where the arrow is not.
  const press = count(img, c.x + 4, c.y + 18, 22, 9, agentTint, ox, oy, scale);
  // The hint after a grab: a dark label (#1f1d2b) at the tip + (18, 18).
  const hint = count(img, c.x + 18, c.y + 18, 160, 18, ([r, g, b]) => r < 50 && g < 50 && b < 70, ox, oy, scale);
  return { cursor, trail, blank, press, hint };
}

const screenshot = (file) => { try { execFileSync("import", ["-window", "root", file]); return file; } catch (e) { log(`import failed: ${e.message}`); return null; } };

// ---------------------------------------------------------------- one pass

async function pass(name, handsOn) {
  log(`---- pass "${name}" (labsHands ${handsOn ? "on" : "off"})`);
  const dir = mkdtempSync(join(tmpdir(), `mini-hands-agent-${name}-`));
  const profile = join(dir, "profile"), workspace = join(dir, "workspace");
  mkdirSync(profile, { recursive: true }); mkdirSync(workspace, { recursive: true });
  let out = "";
  const proc = spawn(BIN, ["--profile", profile, "--dev"], {
    env: { ...process.env, MINI_HOME: join(dir, "home"), MINI_KEYSTORE: "keyfile", MINI_DEV_UI: "1", MINI_WEBVIEW_CONSOLE: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => { out += d; }); proc.stderr.on("data", (d) => { out += d; });
  let approving = true;
  const stop = async () => {
    approving = false;
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGTERM");
      await Promise.race([new Promise((r) => proc.once("exit", r)), sleep(8000)]);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
    }
    writeFileSync(join(OUT, `${name}-desktop.log`), out);
    if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true });
  };
  try {
    // The host writes runtime.json once it listens.
    let rt;
    for (let i = 0; i < 160 && !rt; i++) {
      try { rt = JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8")); await fetch(`http://127.0.0.1:${rt.port}/api/v1/status`); } catch { rt = undefined; await sleep(250); }
      if (proc.exitCode !== null) throw new Error(`mini exited (${proc.exitCode}):\n${out.slice(-2000)}`);
    }
    if (!rt) throw new Error(`mini did not start within 40 s:\n${out.slice(-2000)}`);
    const host = `http://127.0.0.1:${rt.port}`;
    const call = async (method, path, body, token = rt.shellToken) => {
      const r = await fetch(host + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const t = await r.text();
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${t.slice(0, 400)}`);
      try { return JSON.parse(t); } catch { return t; }
    };
    log(`host ${host}`);
    // Install at once: the shell shows first-run onboarding (which covers every pane) only when it boots with no apps.
    const ws = await call("POST", "/api/v1/local/workspaces", { name: "hands", folder: workspace });
    await call("PUT", "/api/v1/contexts/active", { workspace: ws.id });
    for (const app of [BROWSER, AGENT]) {
      const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: join(PKGS, `${app}.minipkg`) } });
      if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
      log(`installed ${app}`);
    }
    await sleep(3000);
    screenshot(join(OUT, `${name}-0-started.png`));
    if (handsOn) log(`labsHands -> ${JSON.stringify((await call("PUT", `/api/v1/apps/${BROWSER}/settings`, { labsHands: true })).labsHands)}`);
    const settings = await call("GET", `/api/v1/apps/${BROWSER}/settings`);
    check(name, `the Browser's labsHands setting reads ${handsOn}`, settings.labsHands === handsOn, `labsHands=${settings.labsHands}`);
    // Memory off: no extra model calls after the run (they would still be answered, with "OK.").
    await call("PUT", `/api/v1/apps/${AGENT}/settings`, { memory: false }).catch((e) => log(`agent memory setting: ${e.message}`));
    await call("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: MODEL_URL, models: ["mock-agent-1"], default: true });

    // The Browser in a pane, so the agent's tab is on screen.
    log(`open Browser -> ${JSON.stringify(await call("POST", "/api/v1/views/open", { appId: BROWSER }))}`);
    await sleep(4000);
    screenshot(join(OUT, `${name}-1-browser-open.png`));

    // The person in Requests: allow whatever the Agent asks while this runs.
    const approved = [];
    const approver = (async () => {
      while (approving) {
        try {
          for (const r of await call("GET", "/api/v1/requests?status=pending")) {
            if (r.actor?.appId !== AGENT && r.actor?.kind !== "agent") continue;
            await call("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
            approved.push(r.action ?? r.kind ?? r.id);
            log(`allowed ${r.action ?? r.kind} ${JSON.stringify(r.detail?.input ?? {}).slice(0, 120)}`);
          }
        } catch { /* between requests, or closing */ }
        await sleep(150);
      }
    })();

    // The Browser's own token reads its pages (host.webview list, capture).
    const btok = (await call("POST", `/api/v1/apps/${BROWSER}/token`, {})).token;
    const cap = async (op, a) => { const v = await call("POST", `/api/v1/cap/host.webview/${op}`, a, btok); return v?.output ?? v; };
    const pageId = async () => ((await cap("list", {})).webviews ?? []).find((w) => String(w.url ?? "").startsWith(SITE))?.id;
    const shots = {};
    const timeline = [];
    const photograph = async (stage) => {
      const file = screenshot(join(OUT, `${name}-${stage}-screen.png`));
      const shot = { screen: file, page: null, scale: 1, origin: file ? pageOrigin(rgb(file)) : null };
      try {
        const id = await pageId();
        if (!id) throw new Error("no page of the test site in the Browser's webviews");
        const v = await cap("capture", { id, area: "viewport", format: "png" });
        const data = v.data ?? v.png;
        if (!data) throw new Error(`capture returned ${JSON.stringify(v).slice(0, 200)}`);
        shot.page = join(OUT, `${name}-${stage}-page.png`);
        shot.scale = Number(v.scale) || 1;
        writeFileSync(shot.page, Buffer.from(data, "base64"));
      } catch (e) { log(`page capture (${stage}) failed: ${e.message}`); }
      shots[stage] = shot;
      log(`photographed ${stage}: native page ${shot.origin ? `on screen at ${shot.origin.x},${shot.origin.y}` : "NOT on screen"}`);
      return shot;
    };
    /** Wait until the native page shows in the window. On Linux a pop-up over a page (the "agent opened" toast, a menu) swaps the
     *  pages for pictures until it goes; a page whose picture fails is hidden with nothing in its place. */
    const onScreen = async (label, ms = 9000) => {
      const t0 = Date.now();
      for (;;) {
        const f = screenshot(join(OUT, `${name}-waiting.png`));
        const o = f ? pageOrigin(rgb(f)) : null;
        if (o) { timeline.push(`${label}: the page was on screen ${Date.now() - t0} ms after the step ended`); return o; }
        if (Date.now() - t0 > ms) { timeline.push(`${label}: the page was still not on screen ${ms} ms after the step ended`); return null; }
        await sleep(200);
      }
    };
    const xdo = (...a) => { try { execFileSync("xdotool", a.map(String)); return true; } catch (e) { log(`xdotool ${a.join(" ")}: ${e.message}`); return false; } };
    let grab = null;
    hits.length = 0;
    model.stage = async (stage) => {
      // The click's result is back: the step ended. The cursor glides .18 s to its target; the press target comes up 1.5 s
      // after the agent acted; the layer clears 12 s after the agent last pointed. Everything here stays inside that.
      const ended = Date.now();
      await sleep(250);
      await photograph(`${stage}-at-once`);
      const o = await onScreen(stage);
      await sleep(300);
      await photograph(stage);
      if (stage !== "click2" || !o) return;
      await sleep(Math.max(0, ended + 2000 - Date.now()));
      await photograph("click2-later");
      // A real pointer on the cursor's body: with Visible hands on, the press target is there and shows itself on hover.
      const c = center(CHECKOUT);
      const sx = o.x + c.x + 15, sy = o.y + c.y + 20;
      xdo("mousemove", sx, sy);
      await sleep(400);
      await photograph("hover");
      if (handsOn) {
        // Press it: the run pauses (the same path as the control bar's Pause) and the hint shows by the cursor; the page gets no click.
        const before = hits.length;
        xdo("click", 1);
        await sleep(900);
        await photograph("grabbed");
        let tab = null;
        try {
          // The Browser's saved tabs (storage.kv "browser.tabs"): the agent's tab carries control and paused.
          const v = await call("POST", "/api/v1/cap/storage.kv/get", { key: "browser.tabs" }, btok);
          tab = ((v?.output ?? v)?.value?.tabs ?? []).find((t) => String(t.url ?? "").startsWith(SITE)) ?? null;
        } catch (e) { log(`browser tabs: ${e.message}`); }
        grab = { leaked: hits.length - before, tab };
      }
      xdo("mousemove", 5, 895);
    };

    const runStarted = Date.now();
    const ask = call("POST", "/api/v1/actions/invoke", { action: "agent.ask.v1", input: { prompt: `${MARK}: open ${PAGE_URL}, add the item to the cart and check out.` }, waitMs: 240000 })
      .then((r) => ({ r }), (e) => ({ e }));
    const res = await Promise.race([ask, sleep(240000).then(() => ({ e: new Error("agent.ask.v1 did not answer within 240 s") }))]);
    approving = false;
    await approver;
    const output = res.r?.output ?? res.r?.result ?? res.r;
    log(`agent.ask.v1 after ${Math.round((Date.now() - runStarted) / 1000)} s -> ${res.e ? `error ${res.e.message}` : JSON.stringify(output).slice(0, 400)}`);
    for (const t of timeline) log(`timeline ${t}`);
    writeFileSync(join(OUT, `${name}-model.json`), JSON.stringify({ requests: model.requests, notes: model.notes, approved, hits, timeline, grab, ask: res.e ? String(res.e.message) : res.r }, null, 2));
    rmSync(join(OUT, `${name}-waiting.png`), { force: true });
    const notes = model.notes.splice(0);
    const ourSteps = model.requests.filter((r) => r.ours).map((r) => r.plan);
    model.requests.length = 0;

    check(name, "the Agent run finished with the model's final answer", !res.e && output?.status === "done" && String(output?.text ?? "").includes(FINAL), res.e ? res.e.message : `status=${output?.status} text=${String(output?.text ?? "").slice(0, 120)}`);
    const failedCalls = notes.filter((n) => /TOOL CALL FAILED|^Error \(/.test(n.result));
    check(name, "every tool call the agent made succeeded", notes.length >= 4 && failedCalls.length === 0, failedCalls.map((n) => `${n.tool}: ${n.result.slice(0, 200)}`).join(" | ") || `${notes.length} results`);
    check(name, "the model drove navigate, snapshot and two clicks", ourSteps.filter((p) => /click/.test(p)).length === 2 && ourSteps.some((p) => /navigate/.test(p)) && ourSteps.some((p) => /snapshot/.test(p)), ourSteps.join(" | "));
    check(name, "both clicks reached the page (it reported Add to cart, then Checkout, and nothing else)", hits.map((h) => h.b).join(",") === "add,checkout", JSON.stringify(hits));
    log(`clicks were trusted OS input: ${hits.map((h) => `${h.b}=${h.trusted}`).join(", ") || "none"}`);

    // What each picture shows. `screen` pictures are the real window; `page` pictures are the engine's own capture of the page.
    const report = (stage, at, trailBox) => {
      const s = shots[stage];
      if (!s) return null;
      const out = { stage, onScreen: !!s.origin };
      if (s.page) out.page = measure(rgb(s.page), 0, 0, s.scale, at, trailBox);
      if (s.origin) out.screen = measure(rgb(s.screen), s.origin.x, s.origin.y, 1, at, trailBox);
      log(`${stage}: on screen=${out.onScreen} page=${JSON.stringify(out.page ?? null)} screen=${JSON.stringify(out.screen ?? null)}`);
      return out;
    };
    const firstLook = report("click1-at-once", ADD, CHECKOUT);
    if (firstLook && !firstLook.onScreen) log("note: right after the agent's first click the native page was NOT on screen (see the timeline)");
    report("click2-at-once", CHECKOUT, ADD);
    const c1 = report("click1", ADD, CHECKOUT);
    check(name, "after the first click the native page is on screen", !!c1?.onScreen, timeline.join("; "));
    if (c1?.screen) check(name, "after the first click: the cursor is on \"Add to cart\" in the window", c1.screen.cursor >= 15, `cursor px=${c1.screen.cursor}`);
    const c2 = report("click2", CHECKOUT, ADD);
    check(name, "after the second click the native page is on screen", !!c2?.onScreen, timeline.join("; "));
    if (c2?.screen) {
      check(name, "after the second click: the cursor is on Checkout in the window", c2.screen.cursor >= 15, `cursor px=${c2.screen.cursor}`);
      if (handsOn) check(name, "after the second click: a trail mark around \"Add to cart\" (the last target) is in the window", c2.screen.trail >= 20 && c2.screen.blank === 0, `trail px=${c2.screen.trail}, control px=${c2.screen.blank}`);
      else check(name, "after the second click: no trail in the window (Visible hands off)", c2.screen.trail === 0, `trail px=${c2.screen.trail}`);
    }
    if (c2?.page) {
      if (handsOn) check(name, "the engine's capture of the page has the trail mark too", c2.page.trail >= 20 && c2.page.blank === 0, `trail px=${c2.page.trail}`);
      else check(name, "the engine's capture of the page has no trail (Visible hands off)", c2.page.trail === 0, `trail px=${c2.page.trail}`);
    }
    const later = report("click2-later", CHECKOUT, ADD);
    const hover = report("hover", CHECKOUT, ADD);
    if (later?.screen && hover?.screen) {
      const grew = hover.screen.press - later.screen.press;
      if (handsOn) check(name, "a real pointer over the cursor's body lights up its press target", grew >= 15, `press px ${later.screen.press} -> ${hover.screen.press}`);
      else check(name, "with Visible hands off the cursor has no press target to light up", grew < 5, `press px ${later.screen.press} -> ${hover.screen.press}`);
    } else check(name, "pictures for the press target (before and on hover)", false, "missing");
    if (handsOn) {
      const g = report("grabbed", CHECKOUT, ADD);
      check(name, "pressing the cursor shows the hint by it", (g?.screen?.hint ?? 0) >= 150, `hint px=${g?.screen?.hint}`);
      check(name, "pressing the cursor did not click the page under it", grab?.leaked === 0, `extra page clicks=${grab?.leaked}`);
      check(name, "pressing the cursor paused the agent's tab", grab?.tab?.paused === true || grab?.tab?.control === "person", JSON.stringify(grab?.tab ?? null).slice(0, 300));
    }
  } catch (e) {
    check(name, "the pass ran", false, e.message);
  } finally {
    await stop();
  }
}

if (ONLY !== "off") await pass("hands-on", true);
if (ONLY !== "on") await pass("hands-off", false);
modelServer.close(); site.close();
log(`pictures and logs in ${OUT}`);
if (failures.length) { log("failures:"); for (const f of failures) log(`  ${f}`); }
log(`RESULT ${failures.length ? "FAIL" : "OK"}`);
process.exit(failures.length ? 1 : 0);
