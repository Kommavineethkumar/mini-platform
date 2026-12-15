// Opt-in: exact isolated standalone Portal DOM renderer and disposable bearer-authenticated Portal. No Host, installs or production.
// env -i PATH=/usr/bin:/bin TMPDIR=/tmp <node> tools/e2e/template-removal-preview.dom.e2e.mjs --fixture-only INPUT_JSON INPUT_SHA256
// Input: sourceCommit; portal { path, sha256 }; assets { "/": { path, sha256 }, "/assets/...": { path, sha256 } }.
// Build standalone UI in isolated storage from the exact Portal, SDK and Kit sources (no installed package): use
// Vite with its Preact preset, app root apps/portal, configFile:false, base:"/", publicDir:false,
// build:{outDir:<private output>, modulePreload:false, cssCodeSplit:false}. Pin index.html as "/" and every emitted
// assets file under its served path. The DOM renderer imports the actual built entry; it is not a browser-layout test.
// The input identifies the reviewed source; the caller must verify build-closure provenance independently.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

async function fixture() {
  if (process.platform === "darwin") delete process.env.__CF_USER_TEXT_ENCODING;
  const [mode, inputPath, inputSha] = process.argv.slice(2);
  const sha = raw => createHash("sha256").update(raw).digest("hex");
  const isSha = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  assert(process.execArgv.length === 0 && process.argv.length === 5 && mode === "--fixture-only" &&
    Object.keys(process.env).every(k => k === "PATH" || k === "TMPDIR") && process.env.PATH === "/usr/bin:/bin" &&
    isAbsolute(process.env.TMPDIR ?? "") && isSha(inputSha), "Use the sterile launcher and pinned inputs.");
  const raw = await readFile(inputPath);
  assert(raw.length <= 64 * 1024 && sha(raw) === inputSha, "Fixture inputs changed.");
  const input = JSON.parse(raw);
  assert.match(input.sourceCommit, /^[a-f0-9]{40}$/);
  async function pinned(entry, limit, execute = false) {
    assert(isSha(entry?.sha256) && typeof entry.path === "string");
    const filename = await realpath(resolve(dirname(resolve(inputPath)), entry.path));
    const file = await stat(filename);
    assert(file.isFile() && file.size <= limit && (!execute || (file.mode & 0o111)));
    const bytes = await readFile(filename);
    assert.equal(sha(bytes), entry.sha256, "A fixture asset changed.");
    return { filename, bytes };
  }
  const { filename: portalPath } = await pinned(input.portal, 256 * 1024 * 1024, true);
  assert.equal(basename(portalPath), "review_fixture");
  const mime = { js: "text/javascript", css: "text/css", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png" };
  const assets = new Map();
  assert(Object.keys(input.assets).length > 2 && Object.keys(input.assets).length < 150);
  for (const [url, entry] of Object.entries(input.assets)) {
    const ext = /^\/assets\/[A-Za-z0-9_.-]+\.([A-Za-z0-9]+)$/.exec(url)?.[1];
    assert(url === "/" || Object.hasOwn(mime, ext), "Only exact standalone UI assets can be served.");
    const file = await pinned(entry, 4 * 1024 * 1024);
    assets.set(url, { ...file, mime: url === "/" ? "text/html" : mime[ext] });
  }
  assert(assets.has("/"));
  const assetRoot = dirname(assets.get("/").filename);
  for (const [url, file] of assets) {
    assert.equal(file.filename, join(assetRoot, url === "/" ? "index.html" : url.slice(1)), "Fixture UI assets must be colocated.");
  }

  const owned = await mkdtemp(join(await realpath(process.env.TMPDIR), "mini-template-removal-"));
  const isolatedEnv = { PATH: "/usr/bin:/bin", HOME: owned, TMPDIR: owned, MINI_PORTAL_FEDERATION: "0" };
  const id = v => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
  const hexId = () => randomUUID().replaceAll("-", "");
  const routes = [];
  let denied = 0;
  const actors = [];
  let portal, bridge, base, stage = "start disposable numeric-loopback Portal";
  let outcome;
  const start = async () => {
    portal = spawn(portalPath, [], { cwd: owned, env: isolatedEnv, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", failed = false;
    portal.on("error", () => { failed = true; });
    for (const stream of [portal.stdout, portal.stderr]) stream.on("data", data => { out = (out + data).slice(-32768); });
    for (let until = Date.now() + 9000; !failed && portal.exitCode === null && portal.signalCode === null && Date.now() < until;) {
      const addr = /Mini portal running at (http:\/\/127\.0\.0\.1:\d+)(?:\s|$)/.exec(out)?.[1];
      const code = /Setup code:\s*([\w-]+)/.exec(out)?.[1];
      if (addr && id(code)) { base = addr; return code; }
      await pause(35);
    }
    throw new Error("Disposable Portal did not start.");
  };
  async function forward(path, method, token, body) {
    assert(path.startsWith("/") && !path.startsWith("//") && !path.includes("\\"));
    const url = new URL("/portal/v1" + path, base);
    assert(url.origin === base && url.pathname.startsWith("/portal/v1/"));
    const form = body instanceof FormData;
    return fetch(url, { method, redirect: "error", signal: AbortSignal.timeout(6000),
      headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(body !== undefined && !form ? { "Content-Type": "application/json" } : {}) },
      body: form ? body : JSON.stringify(body) });
  }
  async function api(path, method, token, body, expected = 200) {
    const reply = await forward(path, method, token, body);
    if (reply.status !== expected) throw Object.assign(new Error("Unexpected fixture HTTP status."), { fixtureStatus: reply.status });
    return reply.json();
  }

  try {
    const setupCode = await start();
    stage = "register one fixture owner and two separate normal org admins";
    const reg = (name, email, extra) => api("/auth/register", "POST", undefined, { name, email, password: randomUUID(), ...extra });
    const owner = await reg("Fixture owner", "owner@template-preview.test", { setupCode });
    const org = (await api("/orgs", "POST", owner.token, { name: "Preview fixture", slug: "preview-fixture" })).org.id;
    const workspace = async (slug) => (await api("/orgs/" + org + "/workspaces", "POST", owner.token, { name: "Design", slug })).workspace.id;
    const left = await workspace("design-left"), right = await workspace("design-right");
    assert([org, left, right].every(id) && left !== right);
    const orgPath = "/orgs/" + org;
    const accounts = new Map();
    for (const name of ["admin-a", "admin-b"]) {
      const email = name + "@template-preview.test";
      const invite = await api(orgPath + "/invites", "POST", owner.token, { email, role: "admin", workspaceIds: [left, right] });
      assert(id(invite.token));
      const account = await reg(name, email, { inviteToken: invite.token });
      const me = await api("/me", "GET", account.token);
      assert(id(account.token) && id(me.user.id) && me.user.id !== owner.user.id && !me.user.isOperator);
      assert.deepEqual(me.orgs.map(o => [o.id, o.role]), [[org, "admin"]]);
      accounts.set(name, { token: account.token, person: me.user.id, devToken: hexId() });
    }
    const a = accounts.get("admin-a"), b = accounts.get("admin-b");
    assert.notEqual(a.person, b.person);
    stage = "create known synthetic apps and reviewed template settings through ordinary Portal authorization";
    const { zipSync } = createRequire(resolve(import.meta.dirname, "../../sdk/js/package.json"))("fflate");
    const notes = "dev.fixture.preview.notes", solo = "dev.fixture.preview.solo", neighbor = "dev.fixture.preview.neighbor";
    for (const [packageId, version, availability] of [[notes, "1.0.0", "available"], [notes, "2.0.0", "available"],
      [solo, "1.0.0", "required"], [neighbor, "1.0.0", "available"]]) {
      const form = new FormData();
      const manifest = { schema: "mini.app/v1", id: packageId, name: packageId, version, description: "Synthetic Portal test only.", publisher: { id: "fixture", name: "Fixture publisher" },
        entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Fixture", slots: ["pane"], default: "pane" }], capabilities: [] };
      const archive = zipSync({ "manifest.json": Buffer.from(JSON.stringify(manifest)), "ui/index.html": Buffer.from("<!doctype html><title>Fixture only</title>") });
      form.set("file", new Blob([archive]), "fixture.minipkg"); form.set("scopeKind", "org");
      form.set("scopeId", org); form.set("availability", availability);
      const result = await api("/packages", "POST", owner.token, form);
      if (result.listing?.status !== "approved") {
        assert(id(result.listing?.id));
        const decision = await api("/listings/" + result.listing.id + "/decide", "POST", owner.token, { decision: "approve" });
        assert.equal(decision.listing?.status, "approved");
      }
    }
    const listTemplates = () => api(orgPath + "/templates", "GET", owner.token).then(response => response.templates);
    const audit = () => api(orgPath + "/audit?limit=500", "GET", owner.token);
    const item = (packageId, version, required) => ({ packageId, ...(version ? { version } : {}), required });
    const create = async (scopeKind, scopeId, items) => (await api(orgPath + "/templates", "POST", owner.token,
      { scopeKind, scopeId, name: "Shared defaults", items })).template;
    await create("org", org, [item(notes, "1.0.0", false)]);
    const primary = await create("workspace", left, [item(notes, "2.0.0", true), item(solo, undefined, true)]);
    const sibling = await create("workspace", right, [item(neighbor, "1.0.0", false)]);
    assert(id(primary.id) && id(sibling.id) && Number.isSafeInteger(primary.updatedAt) && Number.isSafeInteger(sibling.updatedAt));
    const snapshot = async () => ({ templates: (await listTemplates()).sort((l, r) => l.id.localeCompare(r.id)), audit: await audit() });
    const previewPath = (workspaceId, templateId) => orgPath + "/workspaces/" + workspaceId + "/templates/" + templateId + "/removal-preview";
    const previewUrl = (workspaceId, template, revision = template.updatedAt) => previewPath(workspaceId, template.id) + "?expectedUpdatedAt=" + revision;
    const primaryPath = previewPath(left, primary.id), siblingPath = previewPath(right, sibling.id);
    await api(previewUrl(left, primary), "GET", undefined, undefined, 401);
    await api(previewUrl(right, primary), "GET", a.token, undefined, 404);
    const before = await snapshot();

    stage = "serve pinned real standalone UI and a read-only exact-account API bridge";
    const samePaths = new Set(["/me", "/catalog/bundle", orgPath, orgPath + "/overview", orgPath + "/templates",
      orgPath + "/workspaces", orgPath + "/listings", orgPath + "/agent-requests", orgPath + "/activity",
      orgPath + "/dashboard", orgPath + "/projects", orgPath + "/notifications", orgPath + "/audit", orgPath + "/policy",
      orgPath + "/skills", orgPath + "/tasks", orgPath + "/snapshots", orgPath + "/people", orgPath + "/templates/effective",
      orgPath + "/blocked-decisions", "/me/inbox", "/me/access-notices", "/me/federation", "/health", "/catalog", "/listings/pending"]);
    const uiRequests = new Set();
    let uiOrigin;
    let writeAttempts = 0, nonPortalWrites = 0;
    bridge = createServer(async (req, res) => {
      const end = (status, text = "") => { res.writeHead(status, { "Cache-Control": "no-store" }); res.end(text); };
      try {
        if (!req.url?.startsWith("/") || req.url.startsWith("//") || req.url.includes("\\") ||
            req.headers.host !== new URL(uiOrigin).host) return end(400);
        const url = new URL(req.url, uiOrigin);
        if (url.origin !== uiOrigin || (req.headers.origin && req.headers.origin !== uiOrigin)) return end(400);
        if (req.method !== "GET") { if (url.pathname.startsWith("/api/v1/portal/")) writeAttempts++; else nonPortalWrites++; return end(405); }
        const file = assets.get(url.pathname);
        if (file && (url.pathname === "/" || !url.search)) {
          uiRequests.add(url.pathname);
          res.writeHead(200, { "Content-Type": file.mime, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
          return res.end(file.bytes);
        }
        const routed = /^\/api\/v1\/portal\/(admin-[ab])(\/.*)$/.exec(url.pathname);
        const account = accounts.get(routed?.[1]);
        if (!account || req.headers.authorization !== "Bearer " + account.devToken) return end(404);
        const pathname = routed[2], preview = pathname === primaryPath || pathname === siblingPath;
        if (preview) {
          if (!/^\?expectedUpdatedAt=[1-9]\d{0,15}$/.test(url.search)) return end(400);
        } else if (!samePaths.has(pathname)) {
          denied++;
          return end(404);
        }
        if ((url.searchParams.has("org") && url.searchParams.get("org") !== org) ||
            (url.searchParams.has("workspace") && ![left, right].includes(url.searchParams.get("workspace")))) return end(404);
        const reply = await forward(pathname + url.search, "GET", account.token);
        const cache = reply.headers.get("cache-control");
        if (preview) routes.push({ actor: routed[1], exact: pathname === primaryPath ? "primary" : "sibling",
          revision: Number(url.searchParams.get("expectedUpdatedAt")), status: reply.status, cache });
        res.writeHead(reply.status, { "Content-Type": reply.headers.get("content-type") ?? "application/json",
          ...(cache ? { "Cache-Control": cache } : {}) });
        res.end(Buffer.from(await reply.arrayBuffer()));
      } catch {
        end(502);
      }
    });
    bridge.listen(0, "127.0.0.1");
    await once(bridge, "listening");
    uiOrigin = "http://127.0.0.1:" + bridge.address().port;
    async function adminPage(label) {
      const proc = spawn(process.execPath, [process.argv[1], "--owned-dom-actor"], {
        cwd: owned, env: isolatedEnv, stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      actors.push(proc);
      const call = async (action, payload) => {
        assert(proc.exitCode === null && proc.signalCode === null);
        const response = once(proc, "message").then(([message]) => message);
        proc.send({ action, payload });
        const result = await Promise.race([response, pause(9000, null, { ref: false })]);
        if (!result?.ok) throw Object.assign(new Error("Isolated renderer could not perform the expected action."), { fixtureAction: action });
        return result.value;
      };
      await call("open", { uiOrigin, account: label, token: accounts.get(label).devToken, org, workspace: left,
        scripts: Object.fromEntries([...assets].filter(([key]) => key.endsWith(".js")).map(([key, asset]) => [key, asset.filename])) });
      return call;
    }
    const select = (page, workspace) => page("select", { workspace });
    const check = page => page("check");
    function verifyRows(text, words) {
      for (const [packageId, value] of words) {
        assert(text.includes(packageId));
        assert.match(text, value);
      }
    }
    const read = (actor, exact, revision, status) => ({ actor, exact, revision, status, cache: "no-store" });
    stage = "admin A clicks exact original preview and sees configured inheritance only";
    let pageA = await adminPage("admin-a");
    await select(pageA, left);
    assert.equal(routes.length, 0, "Opening the template is not a preview read.");
    const first = await check(pageA);
    verifyRows(first, [[notes, /This template · Required · Pinned to 2\.0\.0[\s\S]*Organisation template · Suggested · Pinned to 1\.0\.0/],
      [solo, /No remaining template setting/]]);
    assert(!first.includes(neighbor));
    assert.match(first, /Separate catalog listing requirements are not checked/);
    assert.deepEqual(routes, [read("admin-a", "primary", primary.updatedAt, 200)]);
    assert.deepEqual(await snapshot(), before);
    const effective = await api(orgPath + "/templates/effective?workspace=" + left, "GET", owner.token);
    assert(effective.items.some(row => row.packageId === solo && row.required));

    stage = "admin B uses its independent session on the same-label sibling then deliberately edits the reviewed original";
    const pageB = await adminPage("admin-b");
    await select(pageB, right);
    assert.equal(routes.length, 1);
    const other = await check(pageB);
    verifyRows(other, [[neighbor, /No remaining template setting/]]);
    assert(!other.includes(notes));
    assert.deepEqual(routes.slice(1), [read("admin-b", "sibling", sibling.updatedAt, 200)]);
    assert.deepEqual(await snapshot(), before);
    const revised = (await api("/templates/" + primary.id + "/reviewed", "PUT", b.token,
      { expectedUpdatedAt: primary.updatedAt, items: [item(notes, "2.0.0", false), item(solo, undefined, true)] })).template;
    assert(revised.id === primary.id && revised.updatedAt > primary.updatedAt && revised.updatedBy === b.person);
    const afterEdit = await snapshot();
    assert.deepEqual(afterEdit.templates, before.templates.map(row => row.id === revised.id ? revised : row));
    const prevAudit = Array.isArray(before.audit) ? before.audit : before.audit.rows ?? before.audit.audit;
    const editAudit = Array.isArray(afterEdit.audit) ? afterEdit.audit : afterEdit.audit.rows ?? afterEdit.audit.audit;
    assert(Array.isArray(prevAudit) && Array.isArray(editAudit) && editAudit.length === prevAudit.length + 1);
    const priorAuditIds = new Set(prevAudit.map(row => row.id));
    const [added] = editAudit.filter(row => !priorAuditIds.has(row.id));
    assert.deepEqual(editAudit.filter(row => priorAuditIds.has(row.id)), prevAudit);
    assert.deepEqual([added.action, added.targetId, added.actorUserId], ["template.update", primary.id, b.person]);

    stage = "A deliberately rechecks its stale saved revision; actual 409 removes old comparison";
    const stale = await check(pageA);
    assert.match(stale, /Portal could not confirm what would change/);
    assert(!stale.includes(notes));
    assert.deepEqual(routes.slice(2), [read("admin-a", "primary", primary.updatedAt, 409)]);

    stage = "fresh A reads exact advanced revision through the rendered UI";
    pageA = await adminPage("admin-a");
    await select(pageA, left);
    assert.equal(routes.length, 3);
    verifyRows(await check(pageA), [[notes, /This template · Suggested · Pinned to 2\.0\.0[\s\S]*Organisation template · Suggested · Pinned to 1\.0\.0/]]);
    assert.deepEqual(routes.slice(3), [read("admin-a", "primary", revised.updatedAt, 200)]);
    stage = "ensure all exact reads produced no extra template or audit mutation";
    assert(uiRequests.has("/"));
    assert.equal(writeAttempts, 0);
    assert.deepEqual(await snapshot(), afterEdit);
    outcome = { sourceCommit: input.sourceCommit, portalSha256: input.portal.sha256, inputSha256: inputSha,
      outcome: "passed", renderedPortal: "exact standalone Vite assets in isolated happy-dom processes", browserNative: false, authenticatedActors: 2, role: "org admin",
      preview: routes.map(({ actor, exact, status, cache }) => ({ actor, exact, status, cache })),
      unauthorizedStatus: 401, wrongWorkspaceStatus: 404, portalWriteAttempts: writeAttempts, offlineHostWritesRefused: nonPortalWrites, deliberateReviewedUpdates: 1,
      templateAndAuditStableAcrossPreview: true, nativeHostOrDeployment: false };
  } catch (error) {
    // Do not print browser URLs, headers, setup codes, passwords, fixture tokens, or response bodies.
    console.error(JSON.stringify({ outcome: "failed", stage, errorType: error?.name,
      status: error?.fixtureStatus, action: error?.fixtureAction, previewStatuses: routes.map(r => r.status), deniedRouteCount: denied }));
    process.exitCode = 1;
  } finally {
    for (const proc of actors) {
      if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) continue;
      const done = once(proc, "exit").then(() => true);
      proc.kill("SIGTERM");
      if (!await Promise.race([done, pause(2500, false, { ref: false })])) {
        proc.kill("SIGKILL");
        assert(await Promise.race([done, pause(2500, false, { ref: false })]), "Owned DOM process did not stop.");
      }
    }
    if (bridge?.listening) {
      bridge.closeAllConnections();
      await new Promise(resolveClose => bridge.close(resolveClose));
    }
    if (portal?.pid && portal.exitCode === null && portal.signalCode === null) {
      const exited = once(portal, "exit").then(() => true);
      portal.kill("SIGTERM");
      if (!await Promise.race([exited, pause(4500, false, { ref: false })])) {
        portal.kill("SIGKILL");
        assert(await Promise.race([exited, pause(3000, false, { ref: false })]), "Owned Portal did not stop.");
      }
    }
    await rm(owned, { recursive: true, force: true });
  }
  if (outcome) console.log(JSON.stringify(outcome));


}
async function serveDomActor() {
  assert(process.connected && typeof process.send === "function", "This is a private test child, not a standalone entry.");
  const { Window } = createRequire(new URL("../../ui/kit/package.json", import.meta.url))("happy-dom");
  const realFetch = globalThis.fetch;
  let document, window, Section;
  const actions = {
    async open({ uiOrigin, account, token, org, workspace, scripts }) {
      assert(/^http:\/\/127\.0\.0\.1:[1-9]\d{1,5}$/.test(uiOrigin) && /^admin-[ab]$/.test(account) && /^[a-f0-9]{32}$/.test(token));
      const url = uiOrigin + "/?" + new URLSearchParams({ host: uiOrigin, token, account, org, workspace: account + "/" + workspace });
      globalThis.fetch = (input, options) => {
        const matched = new URL(typeof input === "string" || input instanceof URL ? input : input.url, uiOrigin);
        assert.equal(matched.origin, uiOrigin, "Fixture app tried a non-fixture origin.");
        return realFetch(matched, { ...options, redirect: "error", signal: options?.signal ?? AbortSignal.timeout(6000) });
      };
      window = new Window({ url, settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true } });
      document = window.document;
      for (const name of ["window", "document", "navigator", "location", "HTMLElement", "HTMLInputElement", "HTMLSelectElement", "Element", "Node", "Event", "KeyboardEvent", "CustomEvent", "MutationObserver", "ResizeObserver", "DOMParser"]) {
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: name === "window" ? window : window[name] });
      }
      for (const name of ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia", "addEventListener", "removeEventListener"]) {
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: window[name].bind(window) });
      }
      const response = await globalThis.fetch(uiOrigin + "/");
      assert(response.ok);
      const html = await response.text();
      document.write(html);
      const entry = /<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
      assert(scripts[entry], "Standalone HTML has no verified entry module.");
      // Import the separately hashed Vite output, not the live checkout or an installed app.
      await import(pathToFileURL(scripts[entry]).href);
      Section = () => document.querySelector('section[aria-label="Workspace template removal preview"]');
    },
    async select({ workspace }) {
      const text = element => element?.textContent?.trim() ?? "";
      const button = (under, label) => [...(under?.querySelectorAll("button") ?? [])].find(node => label.test(text(node)));
      const apps = await waitFor(() => button(document, /^Apps/));
      apps.click();
      await waitFor(() => [...document.querySelectorAll("h1,h2,h3")].some(node => text(node) === "Catalog"));
      (await waitFor(() => button(document, /^Templates$/))).click();
      const field = await waitFor(() => [...document.querySelectorAll("select")].find(node => [...node.options].some(o => o.value === workspace)));
      field.value = workspace;
      field.dispatchEvent(new window.Event("change", { bubbles: true }));
      await waitFor(() => button(Section(), /^Check what would change$/));
    },
    async check() {
      const click = await waitFor(() => [...Section().querySelectorAll("button")].find(b => !b.disabled && b.textContent?.trim() === "Check what would change"));
      const previous = Section().textContent;
      click.click();
      return (await waitFor(() => !click.disabled && Section().textContent !== previous &&
        (Section().querySelector('[role="status"]') || Section().querySelector('[role="alert"]')) &&
        Section().textContent)).replace(/\s+/g, " ").trim();
    },
  };
  process.on("message", async request => {
    try {
      assert(Object.hasOwn(actions, request.action));
      const value = await actions[request.action](request.payload);
      process.send({ ok: true, value });
    } catch (error) {
      process.send({ ok: false, errorType: error?.name ?? "Error" });
    }
  });
}
async function waitFor(what) {
  for (let end = Date.now() + 6500; Date.now() < end;) {
    const value = what();
    if (value) return value;
    await pause(15);
  }
  throw new Error("Expected renderer state was not reached.");
}
if (process.argv[2] === "--owned-dom-actor") {
  await serveDomActor();
} else {
  await fixture();
}
