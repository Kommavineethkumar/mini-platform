// Test-only: two or more people in one team workspace, with nothing pretended between them. One `mini portal`, one headless
// Mini host for each person, and for each person the real SDK, joined to their host the way the shell joins an app's frame.
// An app's own page can run on it (happy-dom), so a test can press a button as Asha and read what Ben's page then says.
//
//   const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: ["dev.mini.checkin"], project: "Launch" });
//   const asha = await t.of("Asha").mini("dev.mini.checkin");     // a `Mini`, ready, in the team's project
//   const room = await asha.collab.room("replies");
//   await t.end();
//
// Needs `pnpm build` (the packages in packages/.local), then a binary built with them in MINI_E2E_BINARY:
//   cargo build -p mini --no-default-features && MINI_E2E_BINARY=$PWD/target/debug/mini pnpm --filter @mini-app/checkin test
// People update one by one, so a person, and the Portal, can also run an older Mini: `{ name: "Ben", mini: "older" }` and
// `portal: "older"`. The older one is a checkout with its own packages and binary, in MINI_E2E_OLDER (docs/dev/TESTING.md,
// "Old and new Minis together"; `node tools/e2e/older-mini.mjs` makes one).
// A test that uses this skips itself when that variable is missing. Profiles, ports and passwords are new for each run; nothing
// secret is printed.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { capabilitiesFor, collabScopeKey, effectiveRole, type CollabScope, type ContextsTree } from "../../sdk/types";
import { createMini, type Mini } from "../../sdk/js/src/mini";

const ROOT = resolve(import.meta.dirname, "../..");
/** Which Mini somebody has: the one of this checkout, or the one in MINI_E2E_OLDER. */
export type Version = "newer" | "older";
/** Both are here, so a test may use `"older"`. */
export const hasOlder = !!process.env.MINI_E2E_BINARY && !!process.env.MINI_E2E_OLDER;
/** Where the checkout of that version is. */
export const rootOf = (version: Version) => (version === "older" ? resolve(ROOT, process.env.MINI_E2E_OLDER ?? "") : ROOT);
const binaryOf = (version: Version) => {
  const { MINI_E2E_BINARY: now, MINI_E2E_OLDER: older, MINI_E2E_OLDER_BINARY: olderBinary } = process.env;
  if (version === "newer" && now) return resolve(ROOT, now);
  if (version === "older" && older) return resolve(ROOT, olderBinary ?? join(older, "target/debug/mini"));
  throw new Error(version === "newer" ? "Set MINI_E2E_BINARY to a mini binary." : "Set MINI_E2E_OLDER to a checkout of an older Mini, with its packages and its binary built.");
};
/** A module as that version has it, by its path in the checkout. */
export const moduleOf = async <T>(version: Version, path: string): Promise<T> => (await import(/* @vite-ignore */ pathToFileURL(join(rootOf(version), path)).href)) as T;
/** Who has which version where a test does not say, one after the other: `MINI_E2E_MIX="newer,older"` (mixed-teams.mjs). */
const MIX = (process.env.MINI_E2E_MIX ?? "newer").split(",") as Version[];
const versions = new WeakMap<object, Version>();
/** The version of whoever has this `mini`. */
export const versionOf = (mini: object): Version | undefined => versions.get(mini);
type Person = string | {
  name: string;
  /** Their role in the workspace and the project; "member" when left out. A workspace admin manages the project. An "org-admin" runs
   *  the whole organisation: only they may invite somebody. */
  role?: "viewer" | "guest" | "member" | "admin" | "org-admin";
  /** In another workspace of the same organisation, and not in the team's. */
  elsewhere?: true;
  /** Their Mini is the real window, not a headless host (`tools/team-window.ts`). Linux, on the display of DISPLAY. */
  window?: boolean;
  /** The Mini they have, with the apps and the SDK that came with it. "newer" when left out. */
  mini?: Version;
  /** The time zone of their computer, like "Asia/Kolkata". This one's when left out. */
  zone?: string;
  /** Not somebody new but another computer of theirs, by the name they have here: their account, a Mini and a profile of its own.
   *  For `join`, once they are here. `name` is what the test calls it. */
  sameAs?: string;
};
// biome-ignore lint/suspicious/noExplicitAny: answers of the host and the Portal, read field by field
type Json = any;

const freePort = () => new Promise<number>((ok, no) => {
  const s = createServer();
  s.once("error", no);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});
/** Waits until `read` answers something true. An error while waiting goes into the message. */
export async function until<T>(what: string, read: () => T | Promise<T>, ms = 15000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    let value: T | undefined, problem = "";
    try { value = await read(); } catch (e) { problem = `: ${(e as Error).message}`; }
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}${problem}`);
    await new Promise(r => setTimeout(r, 40));
  }
}
/** One person's way to the Portal, which can be cut and mended: `cut` is what a lost network looks like from their computer. */
async function wayTo(portal: string) {
  const target = Number(new URL(portal).port), open = new Set<Socket>();
  const keep = (s: Socket) => { open.add(s); s.on("error", () => s.destroy()); s.once("close", () => open.delete(s)); };
  const server = createServer(near => {
    const far = connect(target, "127.0.0.1");
    keep(near); keep(far);
    near.pipe(far); far.pipe(near);
    near.once("close", () => far.destroy()); far.once("close", () => near.destroy());
  });
  let port = 0;
  const mend = () => new Promise<void>((ok, no) => { if (server.listening) return ok(); server.once("error", no); server.listen(port, "127.0.0.1", () => { server.off("error", no); ({ port } = server.address() as { port: number }); ok(); }); });
  const cut = () => new Promise<void>(ok => { if (!server.listening) return ok(); server.close(() => ok()); for (const s of open) s.destroy(); });
  await mend();
  return { url: `http://127.0.0.1:${port}`, cut, mend };
}
/**
 * `fetch` over plain HTTP. In happy-dom the global one is a browser's: it sends the test page's origin, which a host refuses,
 * as it should. An app in Mini is served by its own host, so here the calls carry no origin instead.
 */
const plainFetch = (url: string, init: RequestInit = {}) => new Promise<Response>((ok, no) => {
  const req = request(url, { method: init.method ?? "GET", headers: init.headers as Record<string, string> }, res => {
    const parts: Buffer[] = [];
    res.on("data", (d: Buffer) => parts.push(d));
    res.on("error", no);
    res.on("end", () => {
      const status = res.statusCode ?? 500, empty = status === 204 || status === 304;
      ok(new Response(empty ? null : new Uint8Array(Buffer.concat(parts)), { status, headers: { "content-type": String(res.headers["content-type"] ?? "application/json") } }));
    });
  });
  req.on("error", no);
  init.signal?.addEventListener("abort", () => req.destroy(new DOMException("Aborted", "AbortError")), { once: true });
  if (init.body) req.write(init.body as string | Uint8Array);
  req.end();
});
const json = async (method: string, url: string, token: string | null, body?: unknown, headers: Record<string, string> = {}): Promise<Json> => {
  const r = await plainFetch(url, { method, headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${new URL(url).pathname}: ${r.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};

export async function team({ people, apps, project, portal: portalVersion = "newer" }: { people: Person[]; apps: string[]; project?: string; portal?: Version }) {
  const tmp = mkdtempSync(join(tmpdir(), "mini-two-people-"));
  const procs: ChildProcess[] = [], ways: { cut: () => Promise<void> }[] = [];
  const mini = (args: string[], home: string, env: Record<string, string> = {}, version: Version = "newer") => {
    mkdirSync(home, { recursive: true });
    const p = spawn(binaryOf(version), args, { env: { ...process.env, ...env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
    const said = { text: "", p };
    for (const s of [p.stdout, p.stderr]) s.on("data", d => { said.text += d; });
    procs.push(p);
    return said;
  };
  const stop = (p: ChildProcess) => new Promise<void>(done => {
    if (p.exitCode !== null || p.signalCode) return done();
    p.once("exit", () => done());
    p.kill("SIGTERM");
    setTimeout(() => p.kill("SIGKILL"), 4000).unref();
  });
  const end = async () => {
    await Promise.all([...procs.map(stop), ...ways.map(w => w.cut())]);
    rmSync(tmp, { recursive: true, force: true });
  };

  try {
    const portal = `http://127.0.0.1:${await freePort()}`;
    let portalIs = portalVersion;
    const startPortal = async () => {
      const it = mini(["portal", "--data", join(tmp, "portal"), "--listen", new URL(portal).host], join(tmp, "portal-home"), {}, portalIs);
      await until("the Portal", () => it.p.exitCode !== null || /Mini portal running at/.test(it.text));
      if (it.p.exitCode !== null) throw new Error(`The Portal did not start: ${it.text.trim().split("\n").at(-1)}`);
      return it;
    };
    let ran = await startPortal();
    const setupCode = /Setup code:\s*([A-Z0-9-]{20,})/.exec(ran.text)?.[1];
    const password = () => randomBytes(12).toString("base64url");
    const operator: string = (await json("POST", `${portal}/portal/v1/auth/register`, null, { email: "op@e2e.test", name: "Operator", password: password(), setupCode })).token;
    /** A Portal call as the person who set it up. */
    const admin = (method: string, path: string, body?: unknown) => json(method, `${portal}/portal/v1${path}`, operator, body);
    const org: string = (await admin("POST", "/orgs", { name: "Acme", slug: "acme" })).org.id;
    const team1: string = (await admin("POST", `/orgs/${org}/workspaces`, { name: "Studio" })).workspace.id;
    const teamProject: string | undefined = project ? (await admin("POST", `/workspaces/${team1}/projects`, { name: project })).project.id : undefined;

    let other: Promise<string> | undefined;
    const elsewhereId = () => (other ??= admin("POST", `/orgs/${org}/workspaces`, { name: "Elsewhere" }).then((r: Json) => r.workspace.id as string));
    const secrets = new Map<string, string>();
    const join1 = async (who: Person, place = 0) => {
      const { name, sameAs, role, elsewhere, window, zone, mini: has = MIX[place % MIX.length] ?? "newer" }: Exclude<Person, string> = typeof who === "string" ? { name: who } : who;
      // A guest or an "org-admin" is one in the whole organisation; the other roles are the workspace's own.
      const guest = role === "guest", orgRole = guest ? "guest" : role === "org-admin" ? "admin" : "member";
      const workspaceRole = guest ? undefined : role === "org-admin" ? "admin" : role;
      const workspace = elsewhere ? await elsewhereId() : team1, projectId = elsewhere ? undefined : teamProject;
      const email = `${(sameAs ?? name).toLowerCase()}@e2e.test`, secret = (sameAs && secrets.get(sameAs)) || password();
      secrets.set(name, secret);
      const inviteToken: string | undefined = sameAs ? undefined : (await admin("POST", `/orgs/${org}/invites`, { email, role: orgRole, workspaceIds: [workspace] })).token;
      const home = join(tmp, name), profile = join(home, "profile");
      let url: string, shell: string, version = has, ran: { p: ChildProcess } | undefined;
      const serve = async () => {
        const host = mini(["serve", "--dev", "--port", String(await freePort()), "--profile", profile], home, zone ? { TZ: zone } : {}, version);
        ran = host;
        // Taken in the meantime by somebody else's Mini, it picks the next free one: the one it says is the person's own.
        const at = await until(`${name}'s Mini`, () => /Mini host running at (http:\/\/[\d.]+:\d+)/.exec(host.text)?.[1], 30000);
        return { url: at, shell: (await json("GET", `${at}/api/v1/dev/shell-token`, null)).token as string };
      };
      if (window) {
        // The window picks its own port and says it, with the shell's token, in the profile's runtime.json.
        const opened = mini(["--profile", profile], home, { GDK_BACKEND: "x11", MINI_WEBVIEW_CONSOLE: "1", ...(zone ? { TZ: zone } : {}) }, version);
        ran = opened;
        const run = await until(`${name}'s window`, async () => {
          if (opened.p.exitCode !== null) throw new Error(opened.text.slice(-800));
          const r = JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8")) as { port: number; shellToken: string };
          await json("GET", `http://127.0.0.1:${r.port}/api/v1/contexts`, r.shellToken);
          return r;
        }, 30000);
        url = `http://127.0.0.1:${run.port}`; shell = run.shellToken;
      } else {
        ({ url, shell } = await serve());
      }
      const call = (method: string, path: string, body?: unknown) => json(method, `${url}/api/v1${path}`, shell, body);
      const way = await wayTo(portal);
      ways.push(way);
      const account: string = (await call("POST", "/accounts", sameAs ? { portalUrl: way.url, email, password: secret } : { portalUrl: way.url, email, name, password: secret, inviteToken })).id;
      const member = (await admin("GET", `/orgs/${org}/members`)).members.find((m: Json) => (m.email ?? m.user?.email) === email);
      const id: string = member.userId ?? member.user?.id ?? member.id;
      if (workspaceRole && !sameAs) await admin("POST", `/workspaces/${workspace}/members`, { userId: id, role: workspaceRole });
      if (projectId && !sameAs) await admin("POST", `/projects/${projectId}/members`, { userId: id, role: workspaceRole === "admin" ? "manager" : guest ? "viewer" : workspaceRole ?? "member" });
      const context = { account, org, workspace: `${account}/${workspace}`, ...(projectId ? { project: projectId } : {}) };
      /** The tree the shell reads, with the role just given in it. */
      const tree = async (): Promise<ContextsTree> => { await call("POST", `/accounts/${account}/refresh`, {}).catch(() => {}); return call("GET", "/contexts"); };
      await until(`${name}'s workspace`, async () => {
        const o = (await tree()).accounts.find(a => a.id === account)?.orgs.find(x => x.id === org), ws = o?.workspaces.find(w => w.id === context.workspace);
        return ws && (orgRole === "member" || o?.role === orgRole) && (!workspaceRole || ws.role === workspaceRole) && (!projectId || ws.projects.some(p => p.id === projectId));
      }, 30000);
      await call("PUT", "/contexts/active", context);
      // From this binary's own catalogue, as people have them: the host trusts what Mini's own apps say about who writes, and a
      // package from a file is any app. A package built after the binary is installed from its file, or an old one would be tested.
      const add = async (source: Json) => {
        const r = await call("POST", "/apps/install", { source });
        if (r.status === "review") await call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c: Json) => !c.autoGranted).map((c: Json) => c.id) });
      };
      const install = async () => {
        const inside: Json[] = apps.length ? await call("GET", "/catalog?local=1") : [];
        for (const app of apps) {
          const path = join(rootOf(version), "packages/.local", `${app}.minipkg`), now = createHash("sha256").update(readFileSync(path)).digest("hex");
          const own = inside.some(x => x.packageId === app && x.sha256 === now);
          if (!own) console.warn(`${app} is newer than the binary: it runs as an app of somebody else's. Build the binary after pnpm build.`);
          await add(own ? { kind: "catalog", packageId: app } : { kind: "file", path });
        }
      };
      await install();
      /** The scope the shell would send an app opened in this context (ui/shell/src/state/collabScope.ts `scopeFor`). */
      const scope = async (): Promise<CollabScope> => {
        const o = (await tree()).accounts.find(a => a.id === account)?.orgs.find(x => x.id === org);
        const ws = o?.workspaces.find(w => w.id === context.workspace);
        if (!o || !ws) throw new Error(`${name} is no longer in this workspace.`);
        const prj = ws.projects.find(p => p.id === projectId);
        const kind = projectId ? "project" : "workspace", mine = effectiveRole({ org: o.role, workspace: ws.role, project: prj?.role }, kind);
        return {
          kind, key: collabScopeKey(kind, { account, orgId: org, workspaceId: context.workspace, projectId }), account, orgId: org, workspaceId: context.workspace,
          ...(projectId ? { projectId } : {}), label: { workspace: ws.name, org: o.name, ...(prj ? { project: prj.name } : {}) },
          role: mine, ...(o.role === "guest" ? { guest: true } : {}), capabilities: capabilitiesFor(mine, kind), self: { id, name: sameAs ?? name },
        };
      };
      let views = 0;
      const tell = new WeakMap<Mini, (m: Record<string, unknown>) => void>();
      return {
        name, id, account, context, call, home, scope,
        get url() { return url; },
        /** The Mini they have now. */
        get version() { return version; },
        /** A module as their Mini has it: `await p.module<typeof import("…/teamRecords")>("sdk/js/src/teamRecords.ts")`. */
        module: <T>(path: string) => moduleOf<T>(version, path),
        /** Adds a package from a file, the way the shell's own install window does. */
        install: (path: string) => add({ kind: "file", path }),
        /** Adds an app from where the host says it is, for example the team's catalogue: `{ kind: "catalog", from: account, packageId, version }`. */
        add,
        /** They close Mini and open another version on the same profile, with what waited in it. Views opened before are over. */
        update: async (to: Version = "newer"): Promise<void> => {
          if (window) throw new Error("Only a headless Mini can be updated here.");
          if (ran) await stop(ran.p);
          version = to;
          ({ url, shell } = await serve());
          await install();
        },
        /** Their network goes away, and comes back. Their own Mini runs on. */
        offline: way.cut, online: way.mend,
        /** Runs an action of an installed app as this person, the way another app or the Agent would. */
        action: async (action: string, input: unknown = {}): Promise<Json> => { const r = await call("POST", "/actions/invoke", { action, input }); return r.output ?? r.result ?? r; },
        /**
         * The same, asked for by an agent working for this person, as `mini call --as-agent` does it: the whole answer, so
         * `{ status: "pending", request }` when the person has to decide first (`call("POST", `/requests/${id}/decide`, …)`).
         */
        asAgent: async (agent: string, action: string, input: unknown = {}): Promise<Json> => {
          const { cliToken } = JSON.parse(readFileSync(join(home, "profile/runtime.json"), "utf8"));
          return json("POST", `${url}/api/v1/actions/invoke`, cliToken, { action, input, context }, { "x-mini-as-agent": agent });
        },
        /** `mini` for a new view of `app`, connected to this person's host. `settings`: what the app's settings say. */
        mini: async (app: string, settings: Record<string, unknown> = {}): Promise<Mini> => {
          const instance = `view-${++views}`;
          const [{ token }, collab, installed] = await Promise.all([call("POST", `/apps/${app}/token`, { instance, context }), scope(), call("GET", "/apps")]);
          const appVersion = ((installed.apps ?? installed) as Json[]).find(a => a.id === app)?.version ?? "0.0.0";
          let hear: ((data: unknown, fromParent: boolean) => void) | undefined;
          const say = (m: Record<string, unknown>) => queueMicrotask(() => hear?.({ mini: 1, ...m }, true));
          const make = version === "newer" ? createMini : (await moduleOf<{ createMini: typeof createMini }>(version, "sdk/js/src/mini.ts")).createMini;
          const m = make({
            fetch: plainFetch, WebSocket: globalThis.WebSocket as never, root: null as never,
            bridge: {
              isTop: false, listen: (cb: (data: unknown, fromParent: boolean) => void) => { hear = cb; return () => { hear = undefined; }; },
              parent: { postMessage: (raw: unknown) => {
                const msg = raw as { type?: string; id?: string };
                if (msg.type === "hello") say({ type: "init", hostUrl: url, token, app: { id: app, version: appVersion }, view: { id: "main", instance, slot: "pane", params: {} }, context, theme: "light", settings, collab, ...(msg.id ? { re: msg.id } : {}) });
              } },
            },
          } as never);
          await m.ready();
          tell.set(m, say);
          versions.set(m, version);
          return m;
        },
        /** Tells an open view its scope as it is now, as the shell does when a role or a name in it changed. */
        rescope: async (m: Mini) => { tell.get(m)?.({ type: "collab.scope", scope: await scope() }); },
      };
    };
    const all = await Promise.all(people.map((who, i) => join1(who, i)));
    /** Somebody who joins once the others are at it. */
    const joinLate = async (who: Person) => { const p = await join1(who); all.push(p); return p; };
    return { people: all, join: joinLate, of: (name: string) => { const p = all.find(x => x.name === name); if (!p) throw new Error(`No ${name} here.`); return p; }, org, workspace: team1, project: teamProject, admin, end,
      /** The Portal goes away for everyone, as when the network does, and comes back with all it had, as another version when one is named. */
      portal: { stop: () => stop(ran.p), start: async (version?: Version) => { portalIs = version ?? portalIs; ran = await startPortal(); } } };
  } catch (e) { await end(); throw e; }
}
