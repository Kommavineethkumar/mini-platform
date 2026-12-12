// P22/P59: disposable Portal and provider-disabled recipient host.
// Build Portal's app package and use the same test-only binary setup as onboarding-workspace.e2e.mjs.
// Usage: node tools/e2e/mentions-live.e2e.mjs MINI PORTAL_MINIPKG --provider-discovery-disabled [--blocked-jobs]
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const arg = process.argv[2];
if (!arg || !process.argv[3] || process.argv[4] !== "--provider-discovery-disabled") {
  throw new Error("Provide a test-only Mini binary with automatic provider detection disabled (see usage).");
}
const blockedJobs = process.argv[5] === "--blocked-jobs";
const binary = resolve(arg);
const pack = resolve(process.argv[3]);
const workspace = fileURLToPath(new URL("../..", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "mini-live-mention-"));
const children = new Set();
const secrets = [];
const remember = (v) => { if (typeof v === "string" && v.length >= 8) secrets.push(v); return v; };
const password = () => remember(randomBytes(24).toString("base64url"));
const pause = (ms) => new Promise((done) => { const t = setTimeout(done, ms); t.unref(); });
const freePort = async () => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((done) => listener.close(done));
  return port;
};
const until = async (label, test) => {
  const end = Date.now() + 15000;
  do { const value = await test(); if (value) return value; await pause(50); } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
};
function child(name, args) {
  const home = join(root, name);
  mkdirSync(home, { recursive: true });
  const env = { PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"),
    MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" };
  const proc = spawn(binary, args, { env, cwd: home, stdio: ["ignore", "pipe", "pipe"] });
  children.add(proc);
  let output = "";
  proc.on("error", () => { output += "\nProcess could not start"; });
  proc.stdout.on("data", (chunk) => { output += chunk; });
  proc.stderr.on("data", (chunk) => { output += chunk; });
  return () => output;
}
async function json(base, method, path, body, token) {
  const res = await fetch(base + path, { method, redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: body == null ? undefined : JSON.stringify(body) });
  assert(res.ok, `${method} ${path} returned ${res.status}`);
  return res.json();
}
async function portal(label) {
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  const output = child(label, ["portal", "--data", join(root, `${label}-data`), "--listen", `127.0.0.1:${port}`, "--closed"]);
  const code = remember(await until("setup code", () => /Setup code:\s*([\w-]+)/.exec(output())?.[1]));
  return { url, code, call: (method, path, body, token) => json(url, method, `/portal/v1${path}`, body, token) };
}
async function host() {
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  const output = child("host", ["serve", "--dev", "--port", String(port), "--profile", join(root, "profile")]);
  await until("Mini host", () => output().includes("Mini host running"));
  const token = remember((await json(url, "GET", "/api/v1/dev/shell-token")).token);
  assert(token, "No fixture shell token");
  return { url, token, call: (method, path, body) => json(url, method, `/api/v1${path}`, body, token) };
}
let socket, bridge;
try {
  const server = await portal("portal"), recipient = await host();
  const senderToken = remember((await server.call("POST", "/auth/register", {
    email: "sender@fixture.test", password: password(), name: "Sender", setupCode: server.code,
  })).token);
  const org = (await server.call("POST", "/orgs", { name: "Fixture team", slug: "live-mentions" }, senderToken)).org.id;
  const ws = (await server.call("POST", `/orgs/${org}/workspaces`, { name: "Review" }, senderToken)).workspace.id;
  const email = "recipient@fixture.test", pass = password();
  const invite = remember((await server.call("POST", `/orgs/${org}/invites`, { email, role: "member", workspaceIds: [ws] }, senderToken)).token);
  const member = await server.call("POST", "/auth/register", { email, password: pass, name: "Recipient", inviteToken: invite });
  remember(member.token);
  const account = (await recipient.call("POST", "/accounts", { email, password: pass, portalUrl: server.url })).id;
  await recipient.call("PUT", "/contexts/active", { account, org, workspace: `${account}/${ws}` });
  const installed = await recipient.call("POST", "/apps/install", { source: { kind: "file", path: pack } });
  if (installed.status === "review") await recipient.call("POST", "/apps/install/confirm", {
    reviewId: installed.review.id,
    grants: installed.review.capabilities.filter((cap) => !cap.autoGranted && cap.id === "portal.api").map((cap) => cap.id),
  });
  const appToken = remember((await recipient.call("POST", "/apps/dev.mini.portal/token", {})).token);
  const orgPath = `/orgs/${org}`;
  const frames = [];
  socket = new WebSocket(`${recipient.url.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(appToken)}`);
  socket.addEventListener("message", (e) => { frames.push(JSON.parse(String(e.data))); });
  await until("recipient Portal app socket", () => frames.some((e) => e.type === "hello"));
  let exercise;
  if (blockedJobs) {
    const requestWs = (await server.call("POST", `${orgPath}/workspaces`, { name: "Requesting team" }, senderToken)).workspace.id;
    const observerEmail = "observer@fixture.test";
    const inviteObserver = remember((await server.call("POST", `${orgPath}/invites`, { email: observerEmail, role: "member", workspaceIds: [requestWs] }, senderToken)).token);
    const observerToken = remember((await server.call("POST", "/auth/register", { email: observerEmail, password: password(), name: "Observer", inviteToken: inviteObserver })).token);
    await server.call("POST", `/workspaces/${ws}/members`, { userId: member.user.id, role: "admin" }, senderToken);
    const order = "fixture-live-order", ref = "Fixture-live-decision";
    await server.call("PUT", `${orgPath}/work-orders/${order}/escalation-owners`, {
      requesterWorkspaceId: requestWs, deciderWorkspaceId: ws, primaryUserId: member.user.id,
    }, senderToken);
    let id, cursor = 0;
    exercise = async (path) => {
      if (path === "/send" && cursor === 0) {
        cursor = frames.length;
        id = (await server.call("POST", `${orgPath}/work-orders/${order}/decisions`, {
          decisionRef: ref, kind: "approval", deadlineAt: 1,
        }, senderToken)).decision.id;
        for (let i = 0; i < 2; i++) await server.call("POST", `${orgPath}/escalations/wake`, {}, senderToken);
        const seen = await until("real escalation event and tasks invalidation", () => {
          const newer = frames.slice(cursor);
          const at = newer.findIndex((e) => e.type === "portal.event" && e.action === "escalation.created" && e.account === account && e.orgId === org);
          if (at < 0) return null;
          const invalidation = newer.slice(at + 1).find((e) => e.type === "portal.invalidate" && e.account === account && e.orgId === org && e.scopes?.includes("tasks"));
          if (!invalidation) return null;
          assert(!JSON.stringify(newer[at]).includes(ref), "Live events must not contain the decision reference");
          return invalidation;
        });
        return { event: seen, ref };
      }
      if (path === "/observe" && id) {
        const { decisions } = await server.call("GET", `${orgPath}/blocked-decisions?workOrderId=${order}`, undefined, observerToken);
        assert.equal(decisions.length, 1);
        const [decision] = decisions;
        assert.equal(decision.id, id);
        assert.equal(decision.escalation.routeCount, 1);
        assert.equal(decision.escalation.acknowledgedBy.id, member.user.id);
        assert.equal(decision.status, "pending");
        return { acknowledged: true, status: decision.status };
      }
      return undefined;
    };
  } else {
    const convs = `${orgPath}/conversations`;
    const conv = (await server.call("POST", convs, { kind: "channel", title: "Launch review",
      scope: { kind: "workspace", id: ws }, members: [`user:${member.user.id}`] }, senderToken)).conversation.id;
    const body = `@{user:${member.user.id}} please check the live fixture`;
    let sent = false;
    exercise = async (path) => {
      if (path !== "/send" || sent) return undefined;
      sent = true;
      const message = (await server.call("POST", `${convs}/${conv}/messages`, { body }, senderToken)).message;
      const event = await until("redacted message event for recipient app", () => frames.find((e) =>
        e.type === "portal.event" && e.action === "message.created" && e.account === account
        && e.orgId === org && e.detail?.conversation === conv && e.detail?.seq === message.seq));
      assert(!JSON.stringify(event).includes(body), "The event must not carry the message body");
      return { event, body, messageId: message.id, conversationId: conv };
    };
  }
  bridge = createHttpServer(async (req, res) => {
    if (req.method !== "POST") { res.writeHead(404).end(); return; }
    try {
      const result = await exercise(req.url);
      if (!result) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch (e) {
      let message = String(e);
      for (const secret of secrets) message = message.split(secret).join("[redacted]");
      console.error(message);
      res.writeHead(500).end();
    }
  });
  bridge.listen(0, "127.0.0.1");
  await once(bridge, "listening");
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, COREPACK_HOME: process.env.COREPACK_HOME, COREPACK_ENABLE_NETWORK: "0",
    MINI_P22_HOST: recipient.url, MINI_P22_APP_TOKEN: appToken, MINI_P22_ACCOUNT: account, MINI_P22_ORG: org,
    MINI_P22_BRIDGE: `http://127.0.0.1:${bridge.address().port}` };
  if (blockedJobs) env.MINI_P59_LIVE = "1";
  const test = blockedJobs ? ["src/escalation.test.ts", "-t", "real host escalation"]
    : ["src/collaboration-inbox-scope.test.ts", "-t", "real host message event"];
  const run = spawn("corepack", ["pnpm", "--filter", "@mini-app/portal", "test", ...test],
    { cwd: workspace, env, stdio: ["ignore", "pipe", "pipe"] });
  children.add(run);
  let log = "";
  run.stdout.on("data", (c) => { log += c; });
  run.stderr.on("data", (c) => { log += c; });
  const [code] = await once(run, "exit");
  for (const secret of secrets) log = log.split(secret).join("[redacted]");
  process.stdout.write(log);
  assert.equal(code, 0, blockedJobs ? "Live Blocked jobs check failed" : "Live Mentions check failed");
} catch (error) {
  let safe = String(error);
  for (const secret of secrets) safe = safe.split(secret).join("[redacted]");
  console.error(safe);
  process.exitCode = 1;
} finally {
  socket?.close();
  bridge?.close();
  bridge?.closeAllConnections();
  await Promise.all([...children].map(async (p) => {
    if (p.exitCode !== null || p.signalCode) return;
    const exited = once(p, "exit");
    p.kill("SIGTERM");
    await Promise.race([exited, pause(3000)]);
    if (p.exitCode === null && !p.signalCode) { p.kill("SIGKILL"); await exited; }
  }));
  rmSync(root, { recursive: true, force: true });
}
