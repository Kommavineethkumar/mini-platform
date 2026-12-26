// A person in a real organisation, for the end-to-end scripts that open one app in a page of its own (checkin, canvas-plan-time).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join as pathJoin } from "node:path";

const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
/** A real `mini portal` on loopback (the binary the host is), with Alice, her organisation, a workspace and a project, and the
 *  host's account connected to it. Returns the context and rooms' scope to open an app with (lib.mjs `open`), an ask of the Portal as Alice (`A`), a `stop`,
 *  and `join(host, name)`: a teammate at a computer of their own (another host), who answers with their context and scope (and their account
 *  as their own computer knows it, for `connect(host, person)`: signing in again there). `halt()` and `resume()` stop the Portal and start it
 *  again on the same data and address, as when nobody can reach it for a while. */
export async function startOrg(host) {
  const dir = mkdtempSync(pathJoin(tmpdir(), "mini-e2e-org-"));
  mkdirSync(pathJoin(dir, "home"), { recursive: true });
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  let log = "", p;
  const launch = async () => {
    const from = log.length;
    p = spawn(host.binary, ["portal", "--data", pathJoin(dir, "data"), "--listen", `127.0.0.1:${port}`], { env: { ...process.env, HOME: pathJoin(dir, "home"), MINI_PORTAL_RATE_LIMIT: "off" }, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout.on("data", (d) => { log += d; }); p.stderr.on("data", (d) => { log += d; });
    for (const deadline = Date.now() + 20000; !/Mini portal running at/.test(log.slice(from)); await new Promise((r) => setTimeout(r, 100))) if (p.exitCode !== null || Date.now() > deadline) throw new Error(`mini portal did not start:\n${log.slice(-1500)}`);
  };
  const halt = async () => { if (p?.exitCode === null) { p.kill("SIGTERM"); await new Promise((r) => { p.once("exit", r); setTimeout(r, 5000); }); } };
  const stop = async () => { await halt(); rmSync(dir, { recursive: true, force: true }); };
  try {
    await launch();
    const pcall = async (method, path, token, body) => {
      const r = await fetch(`${url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text(); if (!r.ok) throw new Error(`portal ${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
      return JSON.parse(text);
    };
    const run = Date.now().toString(36);
    const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
    if (code) await pcall("POST", "/auth/register", null, { email: `op-${run}@org-e2e.test`, name: "Operator", password: randomBytes(12).toString("base64url"), setupCode: code });
    const alice = { email: `alice-${run}@org-e2e.test`, name: "Alice", password: randomBytes(12).toString("base64url") };
    const reg = await pcall("POST", "/auth/register", null, alice);
    const A = (method, path, body) => pcall(method, path, reg.token, body);
    const org = (await A("POST", "/orgs", { name: `acme-${run}`, slug: `acme-${run}` })).org.id;
    const workspace = (await A("POST", `/orgs/${org}/workspaces`, { name: "Research" })).workspace.id;
    const project = (await A("POST", `/workspaces/${workspace}/projects`, { name: `Atlas ${run}` })).project.id;
    const connect = async (at, person) => {
      const hcall = async (method, path, body) => {
        const r = await fetch(at.url + path, { method, headers: { Authorization: `Bearer ${at.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await r.text(); if (!r.ok) throw new Error(`host ${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
        return JSON.parse(text);
      };
      const acct = await hcall("POST", "/api/v1/accounts", { portalUrl: url, email: person.email, password: person.password, name: person.name, ...(person.invite ? { inviteToken: person.invite } : {}) });
      const wsId = `${acct.id}/${workspace}`;
      for (const deadline = Date.now() + 30000; ; await new Promise((r) => setTimeout(r, 300))) {
        const ctx = await hcall("GET", "/api/v1/contexts");
        const a = ctx.accounts.find((x) => x.id === acct.id);
        if (a?.status === "online" && a.orgs.some((o) => o.id === org && o.workspaces.some((w) => w.id === wsId))) break;
        if (Date.now() > deadline) throw new Error(`${person.name}'s account did not come online with the workspace`);
      }
      await hcall("PUT", "/api/v1/contexts/active", { account: acct.id, org, workspace: wsId, project });
      // The scope Mini's shell sends an app that is open in this project (ui/shell/src/state/collabScope.ts), for the shared checklist.
      const me = (await pcall("GET", "/me", person.token ?? (await pcall("POST", "/auth/login", null, { email: person.email, password: person.password })).token)).user;
      const collab = {
        kind: "project", key: `j:${acct.id}/${org}/${wsId}/${project}`, account: acct.id, orgId: org, workspaceId: wsId, projectId: project,
        label: { workspace: "Research", org: `acme-${run}`, project: `Atlas ${run}` }, role: person.role,
        capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false }, self: { id: me.id, name: person.name },
      };
      return { context: { account: acct.id, org, workspace: wsId, project }, collab, person: { ...person, id: me.id, invite: undefined } };
    };
    const join = async (at, name) => {
      const email = `${name.toLowerCase()}-${run}@org-e2e.test`;
      const invite = (await A("POST", `/orgs/${org}/invites`, { email, role: "member", workspaceIds: [workspace] })).token;
      return connect(at, { email, name, password: randomBytes(12).toString("base64url"), invite, role: "member" });
    };
    return { A, ...(await connect(host, { ...alice, token: reg.token, role: "owner" })), workspace, project, url, join, connect, halt, resume: launch, stop };
  } catch (e) { await stop(); throw e; }
}
