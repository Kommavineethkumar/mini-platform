// Disposable third-party pilot release. This does not exercise the first-party Browser trust path.
// bun tools/e2e/portal-pilot-package.e2e.ts PORTAL_CLI PROVIDER_DISABLED_REHEARSAL_HOST
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { guardedHostFixture } from "./guarded-host-fixture";

const [portalArg, hostArg] = process.argv.slice(2);
assert(portalArg && hostArg, "Pass the pinned CLI and provider-disabled fixture Host.");
const [cli, hostBinary] = [resolve(portalArg), resolve(hostArg)];
const digest = (contents: Uint8Array) => createHash("sha256").update(contents).digest("hex");
assert.equal(digest(await readFile(cli)), "1011be63f6f5fbe2a0b604ce05b14a6b41749751f9ae9c16d614525a6dad3272");
assert.equal(digest(await readFile(hostBinary)), "25d28da2b0d91f6cd6d8ddd2a5e9ac18587fdf3c068202be04a7e4888f8566c5");

const port = createServer().listen(0, "127.0.0.1");
await once(port, "listening");
const address = port.address();
assert(address && typeof address === "object");
const listen = `127.0.0.1:${address.port}`, origin = `http://${listen}`;
await new Promise<void>((ok, no) => port.close(error => error ? no(error) : ok()));
const dir = await mkdtemp(join(tmpdir(), "mini-exact-pilot-release-"));
const env = { PATH: "/usr/bin:/bin", HOME: dir, MINI_HOME: dir, MINI_SHELL_ENV: "0", MINI_KEYSTORE: "keyfile" };
const app = "com.fixture.release-proof";
const appHost = () => guardedHostFixture(hostBinary, app, (code, _message, status) => new Error(`Fixture Host: ${code} (${status})`));
const pilot = await appHost(), control = await appHost();
const portal = spawn(cli, ["portal", "--closed", "--listen", listen, "--public-url", origin, "--data", join(dir, "portal")],
  { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
const ended = new Promise<void>(ok => portal.once("close", () => ok()));
let output = "", failed = false, stage = "starting the disposable Portal";
portal.on("error", () => { failed = true; });
for (const stream of [portal.stdout, portal.stderr]) stream.on("data", value => { output = (output + value).slice(-65536); });

async function call(method: string, path: string, token?: string, body?: unknown) {
  const form = body instanceof FormData;
  const res = await fetch(origin + "/portal/v1" + path, { method, redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(form ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  });
  assert(res.ok, `Portal fixture did not acknowledge ${method} ${path.split("?")[0]} (${res.status}).`);
  return res.json();
}
const post = (path: string, body: unknown, token?: string) => call("POST", path, token, body);

async function pack(version: string) {
  const source = join(dir, version), file = join(dir, `${version}.minipkg`);
  await mkdir(join(source, "ui"), { recursive: true });
  await writeFile(join(source, "ui/index.html"), `<!doctype html><title>Fixture ${version}</title><p>Nothing leaves this fixture.</p>`);
  await writeFile(join(source, "manifest.json"), JSON.stringify({ schema: "mini.app/v1", id: app, name: "Release proof", version,
    publisher: { id: "release-fixture", name: "Release fixture" }, entry: { ui: "ui/index.html" }, settings: [{ key: "marker", type: "string", title: "Marker" }], views: [{ id: "main", title: "Proof", slots: ["pane"] }] }));
  assert.equal(spawnSync(cli, ["app", "pack", source, "--out", file], { cwd: dir, env, stdio: "ignore", timeout: 12000 }).status, 0, "Pack tiny offline fixture");
  const raw = await readFile(file);
  return { version, sha256: digest(raw), bytes: new Blob([Uint8Array.from(raw)]) };
}

try {
  let setup = "";
  for (let i = 0; !setup && !failed && portal.exitCode === null && i < 120; i++) {
    if (output.includes("Mini portal running at " + origin)) setup = /Setup code:\s*([\w-]+)/.exec(output)?.[1] ?? "";
    if (!setup) await delay(40);
  }
  assert(setup);
  stage = "creating test workspaces and package releases";
  const owner = await post("/auth/register", { setupCode: setup, name: "Fixture owner", email: "owner@fixture.test", password: randomUUID() });
  const { org } = await post("/orgs", { name: "Release fixture", slug: "release-fixture" }, owner.token);
  const workspace = async (name: string) => (await post(`/orgs/${org.id}/workspaces`, { name }, owner.token)).workspace.id as string;
  const pilotId = await workspace("Pilot"), controlId = await workspace("Control");
  const v1 = await pack("1.0.0"), v2 = await pack("1.1.0");
  const publish = async (pkg: typeof v1, kind: string, id: string) => {
    const form = new FormData();
    form.set("file", pkg.bytes, "fixture.minipkg");
    form.set("scopeKind", kind);
    form.set("scopeId", id);
    return post("/packages", form, owner.token);
  };
  const first = await publish(v1, "org", org.id);
  assert.equal(first.listing.status, "approved");
  stage = "connecting two isolated Hosts";
  async function connect(fixture: Awaited<ReturnType<typeof appHost>>, name: string, workspaceId: string) {
    const email = `${name.toLowerCase().replaceAll(" ", "-")}@fixture.test`, password = randomUUID();
    const invite = await post(`/orgs/${org.id}/invites`, { email, role: "member", workspaceIds: [workspaceId] }, owner.token);
    await post("/auth/register", { inviteToken: invite.token, name, email, password });
    const host = await fixture.open();
    const { id: account } = await host.shell("POST", "/accounts", { portalUrl: origin, email, password });
    await host.shell("PUT", "/contexts/active", { account, org: org.id, workspace: `${account}/${workspaceId}` });
    return { ...host, account };
  }
  const p = await connect(pilot, "Pilot member", pilotId), c = await connect(control, "Control member", controlId);
  const install = async (host: typeof p) => {
    const result = await host.shell("POST", "/apps/install", { source: { kind: "catalog", packageId: app,
      from: host.account, version: v1.version, sha256: v1.sha256 } });
    if (result.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: result.review.id, grants: [] });
    const installed = await host.shell("GET", `/apps/${app}`);
    assert.deepEqual([installed.id, installed.version, installed.sha256], [app, v1.version, v1.sha256]);
  };
  stage = "installing the common baseline and saving the pilot's settings";
  await Promise.all([install(p), install(c)]);
  await p.shell("PUT", `/apps/${app}/settings`, { marker: "Kept by the pilot" });
  stage = "confirming one approved listing after hiding the response from the caller";
  await publish(v2, "workspace", pilotId);
  // Simulate a reply hidden from the caller by never using it to choose or install the version.
  const versions = await call("GET", `/packages/${app}/versions`, owner.token);
  const version = versions.versions.find((row: { version: string }) => row.version === v2.version);
  assert.equal(version?.sha256, v2.sha256);
  const matching = version.listings.filter((row: { scopeId: string; status: string; sha256: string; requestedBy: { id: string } }) =>
    row.scopeId === pilotId && row.status === "approved" && row.sha256 === v2.sha256 && row.requestedBy.id === owner.user.id);
  assert.equal(matching.length, 1, "Read exactly one approved listing without resubmitting");
  stage = "matching each Host offer and the pilot’s exact installed package";
  const offer = async (host: typeof p) => (await host.shell("GET", "/catalog?context=current"))
    .find((row: { packageId: string; source: string }) => row.packageId === app && row.source === `portal:${host.account}`);
  const [eligible, other] = await Promise.all([offer(p), offer(c)]);
  assert.deepEqual([eligible.packageId, eligible.version, eligible.sha256], [app, v2.version, v2.sha256]);
  assert.deepEqual([other.packageId, other.version, other.sha256], [app, v1.version, v1.sha256]);
  const versionOffer = async (host: typeof p) => (await host.shell("GET", "/updates?context=current")).updates
    .find((row: { appId: string }) => row.appId === app);
  const update = await versionOffer(p);
  assert.equal(update?.version, v2.version);
  assert.equal(await versionOffer(c), undefined, "The control Host must not get an update.");
  stage = "installing only the exact pilot update";
  const updated = await p.shell("POST", `/apps/${app}/update`, {
    version: eligible.version, expectedSha256: eligible.sha256, expectedSource: eligible.source,
  });
  assert.equal(updated.status, "updated");
  const installed = await p.shell("GET", `/apps/${app}`);
  assert.deepEqual([installed.id, installed.version, installed.sha256, installed.source], [app, v2.version, v2.sha256, `portal:${p.account}`]);
  assert.equal((await c.shell("GET", `/apps/${app}`)).sha256, v1.sha256);
  assert.equal((await p.shell("GET", `/apps/${app}/settings`)).marker, "Kept by the pilot");
  stage = "simulating a startup failure and checking rollback";
  const rollback = await p.shell("POST", `/apps/${app}/started`, {
    ok: false, error: "Synthetic failed start", scope: installed.scope, sha256: installed.sha256, installedAt: installed.installedAt,
  });
  assert.equal(rollback.rolledBack, true);
  assert.equal((await p.shell("GET", `/apps/${app}`)).sha256, v1.sha256);
  assert.equal((await p.shell("GET", `/apps/${app}/settings`)).marker, "Kept by the pilot");
  console.log("PASS: Portal listing, pilot offer and installed update matched. Control stayed on the previous version; rollback restored it on the pilot without losing its settings.");
} catch {
  throw new Error(`Disposable package rehearsal failed while ${stage}.`);
} finally {
  await Promise.allSettled([pilot.close(), control.close()]);
  if (portal.exitCode === null && portal.signalCode === null) portal.kill("SIGTERM");
  const timeout = setTimeout(() => { if (portal.exitCode === null && portal.signalCode === null) portal.kill("SIGKILL"); }, 3000);
  try { await ended; } finally { clearTimeout(timeout); }
  await rm(dir, { recursive: true, force: true });
}
