// @vitest-environment happy-dom
// Prompt 26 against a real disposable Portal: an admin publishes a workspace kit, two teammates preview and apply it to new
// workspaces, the admin publishes v2, and an existing workspace shows a diff and stays put until it is accepted.
//
// Opt in with the binary to run (the Portal is a disposable `mini portal` on a random port, in a temp dir, nothing shared):
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/kitPortal.e2e.test.ts
// Without it the suite is skipped, so a plain `vitest run` never starts a server.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";

const BINARY = process.env.MINI_E2E_BINARY ?? "";
const run = !!BINARY && existsSync(BINARY);

const host = vi.hoisted(() => ({
  created: [] as { id: string; name: string }[],
  layouts: new Map<string, unknown>(),
  url: "",
  tokens: {} as Record<string, string>,
}));
vi.mock("./store", async (importOriginal) => {
  const real = await importOriginal<typeof import("./store")>();
  return {
    ...real,
    refreshContexts: vi.fn(async () => {}),
    switchContext: vi.fn(async () => {}),
    writeWorkspaceLayout: vi.fn(async (ws: string, l: unknown) => { host.layouts.set(ws, structuredClone(l)); }),
  };
});
vi.mock("../api/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/client")>();
  // The shell's portal proxy, straight to the disposable Portal with the caller's own token.
  const portal = async (account: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${host.url}/portal/v1/${path}`, {
      method, headers: { Authorization: `Bearer ${host.tokens[account]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    const json = text ? JSON.parse(text) : null;
    if (!r.ok) throw Object.assign(new Error(json?.error?.message ?? json?.message ?? `portal ${r.status}`), { status: r.status });
    return json;
  };
  return {
    ...real,
    api: new Proxy(real.api, {
      get: (t, k) => k === "createLocalWorkspace" ? async (name: string) => { const w = { id: `local:ws_${host.created.length + 1}`, name }; host.created.push(w); return w; }
        : k === "portal" ? portal : Reflect.get(t, k),
    }),
  };
});

import { adoptKitUpdate, adoptionOf, applyKit, checkKitUpdate, fetchKit, listKits, publishKit, skipKitUpdate } from "./kitActions";
import { BROWSER_APP, captureLayout, type SavedLayout } from "./savedLayouts";
import { apps, contexts, layout, status, winW } from "./store";

const EDITOR = "dev.mini.editor";
const TERM = "dev.mini.terminal";
const AGENT = "dev.mini.agent";
const NOTES = "dev.mini.notes";
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const PRIVATE = ["/Users/me/src/app/main.rs", "cargo test --all", "ghp_abcdef0123456789", "sess_99", "conv_7f3e", "https://github.com/acme/app/pull/41"];
const mine = (): ShellLayout => ({
  mode: 2, dockSpan: "all",
  items: [
    v("b", BROWSER_APP, "pane", { size: 2, params: { url: PRIVATE[5] } }),
    v("e", EDITOR, "pane", { size: 1, params: { path: PRIVATE[0] } }),
    v("t", TERM, "dock", { size: 240, params: { sessionId: PRIVATE[3], command: PRIVATE[1] } }),
    v("a", AGENT, "sidebar-panel", { params: { conversationId: PRIVATE[4], token: PRIVATE[2] } }),
  ],
});
const recipe = (): SavedLayout => captureLayout(mine(), 3, { id: "R1", name: "PR review", kind: "recipe", pinned: false, now: 1 });
const leaks = (x: unknown) => { const s = typeof x === "string" ? x : JSON.stringify(x); return PRIVATE.filter((k) => s.includes(k)); };

let proc: ChildProcess | null = null;
let log = "";
let tmp = "";
const ORG = "kitco";
const admin = { account: "admin", org: ORG };
const carol = { account: "carol", org: ORG };
const dana = { account: "dana", org: ORG };
const yes = async () => true;

const freePort = () => new Promise<number>((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
async function rest(method: string, path: string, token: string | null, body?: unknown) {
  const r = await fetch(`${host.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
}
const ok = async (...a: Parameters<typeof rest>) => { const r = await rest(...a); if (r.status >= 300) throw new Error(`${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`); return r.json; };

describe.skipIf(!run)("workspace kits against a disposable Portal", () => {
  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), "mini-kit-e2e-"));
    const home = join(tmp, "home"); mkdirSync(home, { recursive: true });
    const port = await freePort();
    host.url = `http://127.0.0.1:${port}`;
    proc = spawn(BINARY, ["portal", "--data", join(tmp, "data"), "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
    proc.stdout!.on("data", (d) => { log += d; });
    proc.stderr!.on("data", (d) => { log += d; });
    for (let i = 0; i < 300 && !/Mini portal running at/.test(log); i++) {
      if (proc.exitCode !== null) throw new Error(`mini portal exited early: ${log.slice(-800)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
    if (!code) throw new Error("no setup code");
    const pw = () => `pw-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    const op = await ok("POST", "/auth/register", null, { email: "operator@kit-e2e.test", name: "Operator", password: pw(), setupCode: code });
    host.tokens.admin = op.token;
    const org = (await ok("POST", "/orgs", op.token, { name: "Kit Co", slug: ORG })).org.id as string;
    const ws = (await ok("POST", `/orgs/${org}/workspaces`, op.token, { name: "Team" })).workspace.id as string;
    for (const who of ["carol", "dana"]) {
      const inv = await ok("POST", `/orgs/${org}/invites`, op.token, { email: `${who}@kit-e2e.test`, role: "member", workspaceIds: [ws] });
      const reg = await ok("POST", "/auth/register", null, { email: `${who}@kit-e2e.test`, name: who, password: pw(), inviteToken: inv.token });
      host.tokens[who] = reg.token;
    }
    apps.value = [BROWSER_APP, EDITOR, TERM, AGENT, NOTES].map((id) => app(id, id));
    winW.value = 1400;
    status.value = { version: "1.4.0" } as never;
    contexts.value = { active: { workspace: "local:main" } } as never;
    layout.value = { mode: 1, items: [v("home", EDITOR)] };
  }, 60_000);

  afterAll(() => {
    proc?.kill("SIGTERM");
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  const v1 = () => publishKit(admin, "review", "How we review", {
    layout: recipe(), optionalApps: [AGENT], minVersion: "1.2.0",
    links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }, { title: "Board", url: "https://board.acme.test/q3", optional: true }],
    instructions: "Review small PRs first.",
  });

  it("only an admin can publish; a member's publish is refused by the Portal", async () => {
    const refused = await publishKit(carol, "review", "x", { layout: recipe() });
    expect(refused.ok).toBe(false);
    expect(refused.problems.join(" ")).toMatch(/permission|forbidden|allowed|403|edit/i);
    expect(await listKits(carol)).toEqual([]);
  });

  it("the admin publishes v1; the Portal holds a payload with nothing of the publisher's sessions, paths or secrets", async () => {
    expect(await v1()).toMatchObject({ ok: true, version: 1 });
    const raw = await rest("GET", `/orgs/${ORG}/kits/review`, host.tokens.carol);
    expect(raw.status).toBe(200);
    expect(leaks(raw.json)).toEqual([]);
    expect(JSON.stringify(raw.json)).not.toMatch(/params|sessionId|conversationId|command|\/Users\/|ghp_|github\.com/);
    expect((await listKits(carol)).map((k) => k.name)).toEqual(["review"]);
  });

  it("the Portal refuses a hand-made kit that carries a path, a secret, a session or a command", async () => {
    const good = (await fetchKit(carol, "review")).body;
    const bad = [
      { ...good, instructions: "open /Users/me/src" },
      { ...good, sessions: [{ id: "s1" }] },
      { ...good, links: [{ title: "x", url: "https://a.test/?token=abc" }] },
      { ...good, layout: { ...good.layout, panes: [{ col: 0, appId: "dev.mini.browser", viewId: "main", params: { url: "https://x.test" } }] } },
      { ...good, command: "rm -rf /" },
    ];
    for (const b of bad) expect((await rest("POST", `/orgs/${ORG}/kits`, host.tokens.admin, { name: "evil", description: "", body: b })).status).toBe(400);
    expect((await rest("GET", `/orgs/${ORG}/kits/evil`, host.tokens.admin)).status).toBe(404);
  });

  it("a teammate previews, confirms and creates a new workspace; a second teammate recreates the same starting workspace", async () => {
    const k = await fetchKit(carol, "review");
    const before = JSON.stringify(layout.value);
    const seen: string[][] = [];
    const a = await applyKit(carol, k, { workspace: "Review (Carol)" }, async (p) => { seen.push(p.apps); return true; });
    expect(a).toMatchObject({ ok: true, workspace: "local:ws_1" });
    const b = await applyKit(dana, await fetchKit(dana, "review"), { workspace: "Review (Dana)" }, yes);
    expect(b).toMatchObject({ ok: true, workspace: "local:ws_2" });
    const strip = (l: unknown) => (l as ShellLayout).items.map((i) => `${i.slot}:${i.appId}:${i.viewId}`).sort();
    expect(strip(host.layouts.get("local:ws_2"))).toEqual(strip(host.layouts.get("local:ws_1")));
    expect(strip(host.layouts.get("local:ws_1"))).toHaveLength(4);
    expect(seen[0]).toEqual([BROWSER_APP, EDITOR, TERM, AGENT]);
    expect(leaks(host.layouts.get("local:ws_1"))).toEqual([]);
    expect(JSON.stringify(layout.value)).toBe(before);
    expect(adoptionOf("local:ws_1")).toMatchObject({ kit: "review", version: 1 });
  });

  it("the admin publishes v2: an existing workspace shows a diff and is unchanged until the person accepts", async () => {
    const v2 = await publishKit(admin, "review", "How we review", {
      layout: captureLayout({ mode: 3, items: [v("b", BROWSER_APP), v("e", EDITOR), v("n", NOTES)] }, 3, { id: "R2", name: "PR review", kind: "recipe", pinned: false, now: 2 }),
      optionalApps: [NOTES], minVersion: "1.3.0", links: [{ title: "Handbook", url: "https://handbook.acme.test/review" }], instructions: "Review small PRs first. Page on-call for sev1.",
    });
    expect(v2).toMatchObject({ ok: true, version: 2 });
    expect((await rest("GET", `/orgs/${ORG}/kits/review?version=1`, host.tokens.carol)).json.kit.body.apps).toHaveLength(4); // v1 stays readable
    const stored = JSON.stringify(host.layouts.get("local:ws_1"));
    const pointer = JSON.stringify(adoptionOf("local:ws_1"));
    const u = (await checkKitUpdate("local:ws_1"))!;
    expect(u).toMatchObject({ available: true, latest: { version: 2 } });
    expect(u.diff!.summary.join("\n")).toMatch(/Adds dev\.mini\.notes[\s\S]*Layout changes[\s\S]*instructions changed/);
    expect(JSON.stringify(host.layouts.get("local:ws_1"))).toBe(stored);
    expect(JSON.stringify(adoptionOf("local:ws_1"))).toBe(pointer);
    expect(layout.value.items.map((i) => i.id)).toEqual(["home"]);
  });

  it("one teammate adopts v2, the other keeps v1 and is not asked again for it", async () => {
    expect(await adoptKitUpdate("local:ws_1", (await checkKitUpdate("local:ws_1"))!)).toBe(true);
    expect((host.layouts.get("local:ws_1") as ShellLayout).items.map((i) => i.appId).sort()).toEqual([BROWSER_APP, EDITOR, NOTES].sort());
    expect(adoptionOf("local:ws_1")?.version).toBe(2);
    const before = JSON.stringify(host.layouts.get("local:ws_2"));
    skipKitUpdate("local:ws_2", 2);
    expect((await checkKitUpdate("local:ws_2"))!.available).toBe(false);
    expect(JSON.stringify(host.layouts.get("local:ws_2"))).toBe(before);
  });

  it("an incompatible host and a missing required app block v2/v1 for a recipient on this Portal's real payload", async () => {
    const old = await fetchKit(dana, "review", 1);
    status.value = { version: "1.1.0" } as never;
    expect((await applyKit(dana, old, { workspace: "Old host" }, yes)).plan.incompatibleHost).toBe(true);
    status.value = { version: "1.4.0" } as never;
    apps.value = [BROWSER_APP, TERM, AGENT].map((id) => app(id, id));
    const missing = await applyKit(dana, old, { workspace: "No editor" }, yes);
    expect(missing).toMatchObject({ ok: false, plan: { missingRequired: [EDITOR] } });
    expect(host.created).toHaveLength(2);
  });

  it("a retracted kit is gone for recipients", async () => {
    expect((await rest("DELETE", `/orgs/${ORG}/kits/review`, host.tokens.admin)).status).toBeLessThan(300);
    expect((await rest("GET", `/orgs/${ORG}/kits/review`, host.tokens.carol)).status).toBe(404);
    expect(await listKits(dana)).toEqual([]);
  });
});
