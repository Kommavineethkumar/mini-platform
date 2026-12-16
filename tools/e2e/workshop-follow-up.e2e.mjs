// Synthetic positive acceptance: source-rendered Canvas publishes, then source-rendered Team Board picks up one task.
// node tools/e2e/workshop-follow-up.e2e.mjs /absolute/path/to/mini SHA256
// No build, installed apps, model providers, or deployed systems. Children inherit no account or environment secrets.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const [binary, digest] = process.argv.slice(2);
assert(process.argv.length === 4 && isAbsolute(binary) && /^[a-f0-9]{64}$/.test(digest), "Supply an absolute Portal binary and its SHA-256.");
assert.equal(createHash("sha256").update(await readFile(binary)).digest("hex"), digest, "Portal binary checksum changed.");
const profile = await mkdtemp(join(tmpdir(), "mini-workshop-pickup-"));
const childEnv = { HOME: profile, TMPDIR: profile, PATH: "/usr/bin:/bin" };
const root = fileURLToPath(new URL("../..", import.meta.url));
const secrets = [];
const secret = value => { assert(typeof value === "string" && value); secrets.push(value); return value; };
const redact = text => secrets.reduce((result, value) => result.replaceAll(value, "[redacted]"), text);
let portal;
let stage = "start disposable Portal";
try {
  const reservation = createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve, reject) => reservation.close(err => err ? reject(err) : resolve()));
  const base = `http://127.0.0.1:${port}`;
  portal = spawn(binary, ["portal", "--data", join(profile, "db"), "--listen", `127.0.0.1:${port}`], {
    env: { ...childEnv, MINI_HOME: profile, MINI_LOG_DIR: join(profile, "logs"), MINI_KEYSTORE: "keyfile" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let startup = "";
  for (const stream of [portal.stdout, portal.stderr]) stream.on("data", bytes => { startup = (startup + bytes).slice(-8000); });
  let setup;
  for (let i = 0; i < 100 && !setup && portal.exitCode === null; i++) {
    if (startup.includes("Mini portal running at")) setup = /Setup code:\s*([A-Z0-9-]{20,})/.exec(startup)?.[1];
    if (!setup) await pause(50);
  }
  assert(setup, "Disposable Portal did not start.");
  secret(setup);

  const call = async (method, path, token, body) => {
    const response = await fetch(`${base}/portal/v1${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    assert(response.ok, `Fixture ${method} ${path}: ${response.status}`);
    return response.json();
  };
  const register = async (name, inviteToken) => {
    const created = await call("POST", "/auth/register", undefined, {
      name, email: `${name.toLowerCase()}@workshop-fixture.test`, password: secret(randomUUID()),
      ...(inviteToken ? { inviteToken } : { setupCode: setup }),
    });
    return { id: created.user.id, token: secret(created.token) };
  };
  const runFixture = async (app, file, test, env) => {
    const child = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", "run", file, "--maxWorkers=1", "-t", test], {
      cwd: join(root, "apps", app), env: { ...childEnv, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: 22000,
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { output = (output + bytes).slice(-6000); });
    const [code] = await once(child, "close");
    assert(code === 0 && /Tests\s+1 passed\b/.test(output), redact(output));
  };

  stage = "enroll the two synthetic users and seed a same-title assignment";
  const facilitator = await register("Facilitator");
  const { org } = await call("POST", "/orgs", facilitator.token, { name: "Workshop fixture", slug: "workshop-fixture" });
  const makeWorkspace = async name => (await call("POST", `/orgs/${org.id}/workspaces`, facilitator.token, { name })).workspace;
  const workspace = await makeWorkspace("Workshop delivery"), start = await makeWorkspace("Current planning");
  const invite = await call("POST", `/orgs/${org.id}/invites`, facilitator.token, {
    email: "assignee@workshop-fixture.test", role: "member", workspaceIds: [workspace.id, start.id],
  });
  const assignee = await register("Assignee", secret(invite.token));
  const me = await call("GET", "/me", facilitator.token);
  assert(me.workshopPublication === 1 && me.workshopPublicationReceipt === 1,
    "This pinned Portal does not implement the ordinary Workshop publication and exact receipt contract.");
  const title = "Write the checklist";
  const { task: decoy } = await call("POST", `/workspaces/${start.id}/tasks`, facilitator.token, {
    title, assignee: { kind: "user", id: assignee.id },
  });
  const unchanged = task => call("GET", `/tasks/${task}`, facilitator.token);
  const decoyBefore = await unchanged(decoy.id);

  stage = "publish one Canvas Workshop decision and follow-up from the rendered facilitator view";
  await runFixture("canvas", "test/workshop.ui.test.tsx", "recovers one committed Canvas workshop through two sessions on a real Portal", {
    MINI_P44_PORTAL: `${base}/portal/v1`, MINI_P44_FACILITATOR: facilitator.token, MINI_P44_REVIEWER: assignee.token,
    MINI_P44_WORKSPACE: workspace.id, MINI_WORKSHOP_BOARD_PICKUP: "1",
  });
  const board = () => call("GET", `/workspaces/${workspace.id}/board`, facilitator.token);
  const { tasks } = await board();
  assert.equal(tasks.length, 2);
  const follow = tasks.find(row => row.title === title);
  const decision = tasks.find(row => row.id !== follow?.id);
  assert(follow?.id && decision?.id && decision.notes.includes(`(task ${follow.id})`));
  assert.deepEqual([follow.assignee, follow.column], [`user:${assignee.id}`, "todo"]);
  // Leaving a column can renumber its remaining cards. Treat position as layout, not a decision edit.
  const decisionContent = ({ task: { order, ...task }, comments }) => ({ task, comments });
  const decisionBefore = decisionContent(await unchanged(decision.id));

  stage = "pick up the exact Workshop assignment from ordinary My Tasks and save one status change";
  await runFixture("teamboard", "test/workshop-follow-up.ui.test.tsx", "finds the published Workshop follow-up", {
    MINI_WORKSHOP_FOLLOWUP_FIXTURE: JSON.stringify({ base, org: org.id, workspace: workspace.id, workspaceName: workspace.name,
      start: start.id, startName: start.name, title, task: follow.id, decoy: decoy.id, facilitator, assignee }),
  });
  const after = await board();
  assert.deepEqual(after.tasks.map(t => t.id).sort(), [decision.id, follow.id].sort());
  const moved = after.tasks.find(t => t.id === follow.id);
  assert.deepEqual(moved, { ...follow, column: "doing", order: moved.order, updatedAt: moved.updatedAt });
  assert.deepEqual(await unchanged(decoy.id), decoyBefore);
  assert.deepEqual(decisionContent(await unchanged(decision.id)), decisionBefore);
  console.log(JSON.stringify({ outcome: "passed", portalSha256: digest, surfaces: "Canvas and Team Board source rendered in happy-dom",
    publication: 1, statusChanges: 1, task: follow.id, decision: decision.id, unchangedDecoy: decoy.id, assignee: assignee.id }));
} catch (error) {
  console.error(redact(`Workshop handoff failed at ${stage}: ${error.message}`));
  process.exitCode = 1;
} finally {
  if (portal && portal.exitCode === null && portal.signalCode === null) {
    const exited = once(portal, "exit");
    portal.kill("SIGTERM");
    if (!await Promise.race([exited.then(() => true), pause(1500, false, { ref: false })])) {
      portal.kill("SIGKILL");
      await exited;
    }
  }
  await rm(profile, { recursive: true, force: true });
}
