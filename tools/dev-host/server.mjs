#!/usr/bin/env node
// Stand-in Mini host for developing and testing apps without the Rust host.
//   node tools/dev-host/server.mjs --app <folder> [--build "npm run watch"] [--port 7411]   one app, loaded again after every build
//   node tools/dev-host/server.mjs [--port 7411] [--packages packages/.local] [--workspace /tmp/mini-ws]
// The page at / shows an app's screen, widgets and launcher commands with switches for the cases a person meets (workbench.mjs).
// Implements the slice of docs/HOST_API.md that apps use: static serving of unpacked .minipkg files with the real CSP,
// app tokens, capability checks against the manifest, storage.kv, host.fs (confined to ${workspace}), host.pty (real
// PTYs through python3), actions/invoke (worker.js executed in Node with a ctx), ui actions via the shell page, events
// WS, and a tiny shell page (/shell) that performs the bridge handshake with an app iframe. NOT the product.
import { isUtf8 } from "node:buffer";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { closeSync, createReadStream, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync, existsSync, realpathSync, renameSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { ALWAYS_ALLOWED, builtManifest, builtRoot, inputProblem, reaches, readScene, stamp, workbenchFiles, workbenchHtml } from "./workbench.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const require = createRequire(join(root, "sdk/js/package.json"));
const { WebSocketServer } = require("ws");
const { unzipSync } = require("fflate");
const MAX_READ = 10 * 1024 * 1024;
const isCredentialPath = (path) => {
  const parts = path.toLowerCase().split(sep);
  const blocked = [".ssh", ".aws", ".azure", ".gnupg", ".kube", ".netrc", ".npmrc", ".pypirc", ".git-credentials"];
  return parts.some((part) => blocked.includes(part)) || parts.some((part, i) => part === ".config" && ["gcloud", "gh", "azure"].includes(parts[i + 1])) || parts.some((part, i) => part === ".docker" && parts[i + 1] === "config.json");
};

export function intentAccepts(def, data = {}) {
  if (def.intent !== "open.file" && def.intent !== "share.file") return true;
  if (!(def.types?.length || def.extensions?.length)) return true;
  const extName = String(data.path ?? data.name ?? "").split(/[\\/]/).pop() ?? "";
  const ext = extName.includes(".") ? extName.slice(extName.lastIndexOf(".") + 1).toLowerCase() : "";
  const inferredMime = ({ pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", md: "text/markdown", txt: "text/plain", json: "application/json" })[ext] ?? "";
  const mime = String(data.mime ?? inferredMime).toLowerCase();
  const mimeOk = (def.types ?? []).some((t) => {
    t = String(t).toLowerCase();
    return t.endsWith("/*") ? mime.startsWith(`${t.slice(0, -1)}`) : t === mime;
  });
  const extOk = (def.extensions ?? []).some((e) => String(e).replace(/^\./, "").toLowerCase() === ext);
  return mimeOk || extOk;
}

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
export async function startDevHost({ folder = arg("app"), noWorkspace = false, port = Number(arg("port", 7411)), packages = folder && !arg("packages") ? undefined : resolve(root, arg("packages", "packages/.local")), workspace = arg("workspace", mkdtempSync(join(tmpdir(), "mini-ws-"))), profile = mkdtempSync(join(tmpdir(), "mini-profile-")) } = {}) {
  mkdirSync(workspace, { recursive: true });
  const shellToken = randomBytes(16).toString("hex");
  const apps = new Map(); // id -> {manifest, dir, token}
  const tokens = new Map(); // token -> appId
  const kv = new Map(); // appId -> Map
  const settings = new Map(); // appId -> what the person saved
  const sockets = new Set();
  const uiWaiters = new Map();
  const ptys = new Map();
  let ptySeq = 0;
  const sidebar = new Map();

  // ---- install every package in packages/ (unzip into the profile, like the real package manager)
  let liveId; // the app that comes from `folder`
  const scenes = new Map(); // appId -> what the person at the page has set: { data, answers, refused }
  const add = (manifest, dir) => {
    const token = "app_" + randomBytes(24).toString("hex");
    apps.set(manifest.id, { manifest, dir, token });
    tokens.set(token, manifest.id);
    kv.set(manifest.id, new Map());
    scenes.set(manifest.id, { data: {}, answers: {}, refused: [] });
  };
  /** Storage as the app's `dev.json` has it now. */
  const resetData = (id) => { if (id === liveId) scenes.get(id).data = readScene(folder).data; kv.set(id, new Map(Object.entries(structuredClone(scenes.get(id).data)))); broadcast({ type: "storage.changed", appId: id, workspace: DEV_WORKSPACE }); };
  for (const f of packages ? readdirSync(packages).filter((f) => f.endsWith(".minipkg")) : []) {
    const files = unzipSync(new Uint8Array(readFileSync(join(packages, f))));
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
    // A manifest may leave these out (an app with no actions, like the Chromium engine and the Island): the real host reads absent as none.
    manifest.actions ??= [];
    manifest.capabilities ??= [];
    const dir = join(profile, "packages", manifest.id, manifest.version);
    for (const [p, data] of Object.entries(files)) { if (p.endsWith("/")) continue; mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), data); }
    add(manifest, dir);
  }

  const err = (res, status, code, message, detail) => json(res, status, { error: { code, message, ...(detail ? { detail } : {}) } });
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", ...cors }); res.end(JSON.stringify(body)); };
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, accept, range, x-mini-as-agent, x-mini-instance, last-event-id", "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS", "access-control-expose-headers": "accept-ranges, content-range, content-length, etag, retry-after" }; // same lists as the real host's CorsLayer (crates/mini-host/src/lib.rs)
  const readBody = (req) => new Promise((ok) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => { const t = Buffer.concat(c).toString(); try { ok(t ? JSON.parse(t) : {}); } catch { ok(null); } }); });
  const broadcast = (e) => { const m = JSON.stringify({ at: Date.now(), ...e }); sockets.forEach((s) => s.readyState === 1 && s.send(m)); };

  const note = (appId, text, tone) => broadcast({ type: "dev.log", appId, text, ...(tone ? { tone } : {}) });

  // ---- capabilities
  class CapError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
  const confine = (app, p, write) => {
    if (noWorkspace) { const e = new CapError(400, "invalid_input", "This workspace has no folder. Set one in Settings › Workspaces."); e.detail = { reason: "no_workspace_folder" }; throw e; }
    p = String(p).replaceAll("${workspace}", workspace);
    const decl = app.manifest.capabilities.find((c) => c.id === "host.fs");
    if (!decl) throw new CapError(403, "capability_not_declared", `${app.manifest.id} did not declare host.fs`);
    const roots = (decl.roots ?? ["${workspace}"]).map((r) => realpathSync(resolve(r.replace("${workspace}", workspace))));
    if (write && decl.mode !== "rw") throw new CapError(403, "forbidden", "host.fs is granted read-only for this app");
    const expanded = String(p).replaceAll("${workspace}", workspace);
    const abs = isAbsolute(expanded) ? resolve(expanded) : resolve(workspace, expanded);
    if (existsSync(abs)) {
      const real = realpathSync(abs);
      if (!roots.some((r) => real === r || real.startsWith(r + sep))) throw new CapError(403, "forbidden", `Path ${abs} is outside the allowed folders`);
      if (isCredentialPath(real)) throw new CapError(403, "forbidden", "credential files cannot be read through host.fs");
      return real;
    }
    let parent = dirname(abs);
    while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
    const realParent = realpathSync(parent);
    const real = resolve(realParent, relative(parent, abs));
    if (!roots.some((r) => real === r || real.startsWith(r + sep))) throw new CapError(403, "forbidden", `Path ${abs} is outside the allowed folders`);
    if (isCredentialPath(real)) throw new CapError(403, "forbidden", "credential files cannot be read through host.fs");
    return real;
  };
  const kindOf = (st) => (st.isDirectory() ? "dir" : st.isFile() ? "file" : st.isSymbolicLink() ? "symlink" : "other");
  const ptyInfo = (s) => ({ id: s.id, pid: s.proc.pid, cwd: s.cwd, shell: s.shell, title: `${s.shell.split("/").pop()} · ${s.cwd.split("/").pop() || "/"}`, cols: s.cols, rows: s.rows, status: s.exit === null ? "running" : "exited", exitCode: s.exit, createdAt: s.createdAt });

  // ---- storage.kv/compareExchangeMany: the refusals of crates/mini-caps/src/kv.rs (`conditional_batch`) and of
  // `Store::kv_compare_exchange_many`, in their order and with their messages. The dev host has one workspace.
  const DEV_WORKSPACE = "local:dev";
  const invalid = (message) => new CapError(400, "invalid_input", message);
  const isMap = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
  const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v));
  const batchKey = (k) => {
    // The real host refuses a lone surrogate while parsing the body; here it is refused as a key of no valid length.
    if (k === "" || !k.isWellFormed() || Buffer.byteLength(k) > 512) throw invalid("`key` must be 1–512 bytes");
    return k;
  };
  const batchValue = (v) => {
    if (jsonBytes(v) > 1024 * 1024) throw invalid("value is larger than 1 MB");
    return v;
  };
  /** `{present:false}` is an absent key and `{present:true,value}` a stored value, which may be null. */
  const batchCheck = (wrapper) => {
    if (!isMap(wrapper)) throw invalid("check must be an object");
    if (typeof wrapper.present !== "boolean" || Object.hasOwn(wrapper, "value") !== wrapper.present) throw invalid("invalid check wrapper");
    if (wrapper.present) batchValue(wrapper.value);
    return wrapper;
  };
  /**
   * All of `entries` and `deleteKeys` are applied to one app's Map `m`, or none of them. It is atomic because it is not
   * async: nothing else runs between the first check and the last write, and every refusal is thrown before any write.
   */
  function kvCompareExchangeMany(m, a) {
    if (a.expectedWorkspace !== undefined && a.expectedWorkspace !== DEV_WORKSPACE) throw invalid("storage.kv workspace changed; retry in the original workspace");
    const { checks, entries = {}, deleteKeys = [] } = a;
    if (!isMap(checks)) throw invalid("`checks` must be an object");
    if (!isMap(entries)) throw invalid("`entries` must be an object");
    if (!Array.isArray(deleteKeys)) throw invalid("`deleteKeys` must be an array");
    if (Object.keys(checks).length + Object.keys(entries).length + deleteKeys.length > 500) throw invalid("a conditional batch may name at most 500 keys");
    if (jsonBytes(a) > 4 * 1024 * 1024) throw invalid("a conditional batch may be at most 4 MiB");
    const expected = Object.entries(checks).map(([key, wrapper]) => [batchKey(key), batchCheck(wrapper)]);
    // Cloned, as a worker calls this in-process with objects it still holds.
    const puts = Object.entries(entries).map(([key, value]) => [batchKey(key), structuredClone(batchValue(value))]);
    const deletes = deleteKeys.map((key) => {
      if (typeof key !== "string") throw invalid("each delete key must be a string");
      return batchKey(key);
    });
    // A key may be checked and written, but written only once.
    const written = new Set();
    for (const key of [...puts.map(([key]) => key), ...deletes]) {
      if (written.has(key)) throw invalid(`key ${JSON.stringify(key)} is written more than once in a conditional batch`);
      written.add(key);
    }
    const holds = ([key, { present, value }]) => m.has(key) === present && (!present || isDeepStrictEqual(m.get(key), value));
    if (!expected.every(holds)) return { swapped: false };
    for (const [key, value] of puts) m.set(key, value);
    for (const key of deletes) m.delete(key);
    return { swapped: true };
  }

  const vault = [
    { id: "v_demo_key", kind: "api_key", name: "Test server key", provider: "localhost", secret: "dev-host-key-000" },
    { id: "v_demo_login", kind: "login", name: "Test server login", site: "localhost", username: "ada", secret: "ada:dev-host-pass" },
  ];
  /** `net.fetch/request` as crates/mini-caps/src/net.rs answers it: listed hosts only, each redirect checked again, 10 MB. */
  async function netFetch(decl, a) {
    if (a.timeoutMs !== undefined && !(Number.isInteger(a.timeoutMs) && a.timeoutMs >= 1000 && a.timeoutMs <= 120_000)) throw new CapError(400, "invalid_input", "`timeoutMs` must be between 1000 and 120000");
    const hosts = decl.hosts ?? [], started = Date.now(), redirects = [];
    let url = String(a.url ?? ""), method = String(a.method ?? "GET").toUpperCase(), body = a.bodyBase64 ? Buffer.from(a.bodyBase64, "base64") : a.body;
    const headers = { ...(a.headers ?? {}) };
    if (a.attach) {
      const item = vault.find((v) => v.id === a.attach.itemId);
      if (!item) throw new CapError(404, "not_found", "That key is not in your Vault any more.");
      const secret = item.kind === "login" && a.attach.as !== "basic" ? item.secret.slice(item.secret.indexOf(":") + 1) : item.secret;
      if (a.attach.as === "bearer") headers.Authorization = `Bearer ${secret}`;
      else if (a.attach.as === "basic") headers.Authorization = `Basic ${Buffer.from(secret).toString("base64")}`;
      else if (a.attach.as === "header") headers[a.attach.name] = secret;
      else { const u = new URL(url); u.searchParams.set(a.attach.name, secret); url = u.href; }
    }
    for (;;) {
      let u;
      try { u = new URL(url); } catch { throw invalid("`url` is not a valid URL"); }
      const host = u.hostname.replace(/^\[|\]$/g, ""), local = /^(localhost|127\.|10\.|192\.168\.|::1$)/.test(host);
      if (!hosts.some((h) => h === host || h === u.host || (!local && (h === "*" || (h.startsWith("*.") && host.endsWith(h.slice(1))))))) throw new CapError(403, "forbidden", `\`${host}\` is not one of the hosts this app may contact`);
      let r;
      try { r = await fetch(u, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : body, redirect: "manual", signal: AbortSignal.timeout(a.timeoutMs ?? 30_000) }); } catch (e) {
        if (e?.name === "TimeoutError") throw new CapError(408, "timeout", `\`${host}\` did not answer within ${Math.round((a.timeoutMs ?? 30_000) / 1000)} seconds`);
        throw new CapError(502, "upstream_error", `could not reach \`${host}\`: ${e?.cause?.code === "ECONNREFUSED" ? "Connection refused" : e?.cause?.code ?? e?.message}`);
      }
      const next = [301, 302, 303, 307, 308].includes(r.status) && a.followRedirects !== false ? r.headers.get("location") : null;
      if (next && redirects.length < 5) {
        redirects.push({ status: r.status, url: new URL(next, u).href });
        if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === "POST")) { method = "GET"; body = undefined; }
        url = new URL(next, u).href;
        continue;
      }
      const bytes = Buffer.from(await r.arrayBuffer());
      if (bytes.length > MAX_READ) throw new CapError(502, "upstream_error", "the response is larger than 10 MB");
      return { status: r.status, url, headers: Object.fromEntries(r.headers), ...(isUtf8(bytes) ? { body: bytes.toString("utf8") } : { bodyBase64: bytes.toString("base64") }), elapsedMs: Date.now() - started, size: bytes.length, redirects };
    }
  }
  /** The keys a storage.kv write changed, for `storage.changed` (the real host sends one for each successful write). */
  const changedKeys = (op, a, r) => (r?.swapped === false ? [] : op === "compareExchangeMany" ? [...Object.keys(a.entries ?? {}), ...(a.deleteKeys ?? [])] : op === "setMany" ? Object.keys(a.entries) : op === "deleteMany" ? a.keys : ["set", "delete", "compareExchange"].includes(op) ? [a.key] : []);

  /** An answer written on the page or in dev.json. `{"$error": {code, message}}` is a refusal. */
  const written = (answer) => {
    if (answer?.$error) throw new CapError(403, String(answer.$error.code ?? "forbidden"), String(answer.$error.message ?? "Refused."));
    return structuredClone(answer);
  };
  const refused = (app, capability) => !ALWAYS_ALLOWED.includes(capability) && scenes.get(app.manifest.id).refused.includes(capability);

  async function cap(app, capability, op, a) {
    let result;
    try { result = await runCap(app, capability, op, a); } catch (e) { note(app.manifest.id, `${capability} ${op}: ${e.message}`, "danger"); throw e; }
    if (capability === "storage.kv") for (const key of changedKeys(op, a, result)) broadcast({ type: "storage.changed", appId: app.manifest.id, workspace: DEV_WORKSPACE, key });
    return result;
  }

  async function runCap(app, capability, op, a) {
    const decl = app.manifest.capabilities.find((c) => c.id === capability);
    if (!decl) throw new CapError(403, "capability_not_declared", `${app.manifest.id} did not declare ${capability}`);
    if (refused(app, capability)) throw new CapError(403, "capability_not_granted", `${app.manifest.name} has not been allowed to use ${capability}.`);
    const { answers } = scenes.get(app.manifest.id);
    if (Object.hasOwn(answers, `${capability}/${op}`)) return written(answers[`${capability}/${op}`]);
    // The guarded ops (crates/mini-caps/src/kv.rs) are the plain ones, refused when the workspace they name is not the open one.
    if (capability === "storage.kv" && op.endsWith("Guarded")) {
      if (a.expectedWorkspace === undefined) throw invalid("storage.kv requires expectedWorkspace");
      if (a.expectedWorkspace !== DEV_WORKSPACE) throw invalid("storage.kv workspace changed; retry in the original workspace");
      op = op.slice(0, -"Guarded".length);
    }
    switch (`${capability}/${op}`) {
      case "storage.kv/get": { const m = kv.get(app.manifest.id); return { value: m.has(a.key) ? m.get(a.key) : null }; }
      case "storage.kv/set": kv.get(app.manifest.id).set(a.key, JSON.parse(JSON.stringify(a.value))); return {};
      case "storage.kv/compareExchange": {
        const { key, expected, replacement } = a;
        for (const [name, wrapper] of [["expected", expected], ["replacement", replacement]]) {
          if (!wrapper || typeof wrapper.present !== "boolean" || Object.hasOwn(wrapper, "value") !== wrapper.present) {
            throw new CapError(400, "invalid_input", `invalid ${name} wrapper`);
          }
          if (wrapper.present && Buffer.byteLength(JSON.stringify(wrapper.value)) > 1024 * 1024) {
            throw new CapError(400, "invalid_input", "value is larger than 1 MB");
          }
        }
        const m = kv.get(app.manifest.id);
        if (m.has(key) !== expected.present || (expected.present && !isDeepStrictEqual(m.get(key), expected.value))) {
          return { swapped: false };
        }
        if (replacement.present) m.set(key, structuredClone(replacement.value));
        else m.delete(key);
        return { swapped: true };
      }
      case "storage.kv/compareExchangeMany": return kvCompareExchangeMany(kv.get(app.manifest.id), a);
      // Every key and value is judged before the first is written, as in kv.rs: all of it or none.
      case "storage.kv/setMany": {
        if (!isMap(a.entries)) throw invalid("`entries` must be an object");
        const puts = Object.entries(a.entries).map(([key, value]) => [batchKey(key), structuredClone(batchValue(value))]);
        if (puts.length > 500) throw invalid("`entries` may contain at most 500 items");
        for (const [key, value] of puts) kv.get(app.manifest.id).set(key, value);
        return { ok: true, count: puts.length };
      }
      case "storage.kv/deleteMany": {
        if (!Array.isArray(a.keys)) throw invalid("`keys` must be an array");
        if (a.keys.length > 500) throw invalid("`keys` may contain at most 500 items");
        if (a.keys.some((k) => typeof k !== "string")) throw invalid("each key must be a string");
        const gone = a.keys.map(batchKey).filter((key) => kv.get(app.manifest.id).delete(key));
        return { ok: true, deleted: gone.length };
      }
      case "storage.kv/delete": kv.get(app.manifest.id).delete(a.key); return {};
      case "storage.kv/list": return { keys: [...kv.get(app.manifest.id).keys()].filter((k) => k.startsWith(a.prefix ?? "")).sort() };
      // The two batched reads, with the limits, messages and key order of crates/mini-caps/src/kv.rs.
      case "storage.kv/getMany": {
        const keys = a.keys;
        if (!Array.isArray(keys)) throw new CapError(400, "invalid_input", "`keys` must be an array");
        if (keys.length > 500) throw new CapError(400, "invalid_input", "`keys` may contain at most 500 items");
        for (const k of keys) {
          // The real host refuses a lone surrogate while parsing the body; here it is refused as not a string.
          if (typeof k !== "string" || !k.isWellFormed()) throw new CapError(400, "invalid_input", "each key must be a string");
          if (k === "" || Buffer.byteLength(k) > 512) throw new CapError(400, "invalid_input", "`key` must be 1–512 bytes");
        }
        const m = kv.get(app.manifest.id);
        // A missing key is left out and a stored null is kept. `fromEntries` so that a key named `__proto__` is an entry.
        return { values: Object.fromEntries(keys.filter((k) => m.has(k)).map((k) => [k, m.get(k)])) };
      }
      case "storage.kv/getPrefix": {
        // Anything but a string is no prefix, and anything but a non-negative integer is no limit: neither is an error.
        const prefix = typeof a.prefix === "string" ? a.prefix : "";
        if (!prefix.isWellFormed()) throw new CapError(400, "invalid_input", "`prefix` must be valid UTF-8 text");
        // What serde_json reads as a u64: `-0` and anything from 2^64 up are floats to it, so they are no limit either.
        const n = a.limit;
        const limit = Number.isInteger(n) && n >= 0 && n < 2 ** 64 && !Object.is(n, -0) ? Math.min(Math.max(n, 1), 2000) : 500;
        const m = kv.get(app.manifest.id);
        // SQLite orders keys by their UTF-8 bytes, which is not how JavaScript orders strings once a key leaves the BMP.
        const keys = [...m.keys()].filter((k) => k.startsWith(prefix)).map((k) => [Buffer.from(k), k]);
        keys.sort((x, y) => Buffer.compare(x[0], y[0]));
        // Values are read only for the rows that are returned.
        return { entries: keys.slice(0, limit).map(([, key]) => ({ key, value: m.get(key) })) };
      }
      case "host.fs/read": {
        const p = confine(app, a.path);
        const st = statSync(p);
        if (!st.isFile()) throw new CapError(400, "invalid_input", "that path is not a file");
        const ranged = a.offset !== undefined || a.length !== undefined;
        const offset = ranged ? Number(a.offset ?? 0) : 0;
        const length = ranged ? Number(a.length ?? MAX_READ) : st.size;
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0 || length > MAX_READ) throw new CapError(400, "invalid_input", "offset and length must be non-negative and length at most 10 MB");
        if (!ranged && st.size > MAX_READ) throw new CapError(400, "invalid_input", "file is larger than 10 MB");
        const n = Math.min(length, Math.max(0, st.size - offset));
        const fd = openSync(p, "r");
        const buf = Buffer.alloc(n);
        let actual;
        try { actual = readSync(fd, buf, 0, n, offset); } finally { closeSync(fd); }
        const bytes = buf.subarray(0, actual);
        if (a.encoding !== "base64" && !isUtf8(bytes)) throw new CapError(400, "invalid_input", 'file is not valid UTF-8 text; read it with encoding "base64"');
        const data = bytes.toString(a.encoding === "base64" ? "base64" : "utf8");
        return ranged ? { size: st.size, offset, length: actual, eof: offset + actual >= st.size, content: data, data, encoding: a.encoding === "base64" ? "base64" : "utf8" } : { content: data };
      }
      // As crates/mini-caps/src/fs.rs: `create` never writes over a file, `append` adds to one, and `rename` replaces a file only with `overwrite`.
      case "host.fs/write": case "host.fs/create": {
        const p = confine(app, a.path, true);
        if (a.createDirs) mkdirSync(dirname(p), { recursive: true });
        if (op === "create" && existsSync(p)) throw new CapError(409, "conflict", "a file with that name already exists");
        writeFileSync(p, a.content, { encoding: a.encoding === "base64" ? "base64" : "utf8", flag: op === "create" ? "wx" : a.append ? "a" : "w" });
        return {};
      }
      case "host.fs/rename": {
        const from = confine(app, a.from ?? a.path, true), to = confine(app, a.to, true);
        if (!existsSync(from)) throw new CapError(404, "not_found", "nothing to rename at that path");
        if (from !== to && existsSync(to) && (!a.overwrite || statSync(from).isDirectory() || statSync(to).isDirectory())) throw new CapError(409, "conflict", "something already exists at the destination (pass overwrite to replace a file)");
        renameSync(from, to);
        return { ok: true };
      }
      case "host.fs/list": { const p = confine(app, a.path); return { entries: readdirSync(p, { withFileTypes: true }).map((d) => { const st = statSync(join(p, d.name)); return { name: d.name, kind: kindOf(st), size: st.size, mtime: Math.round(st.mtimeMs) }; }) }; }
      case "host.fs/stat": {
        const p = confine(app, a.path);
        if (!existsSync(p)) return { exists: false };
        const st = statSync(p);
        return { exists: true, kind: kindOf(st), size: st.size, mtime: Math.round(st.mtimeMs), readonly: !(st.mode & 0o222) };
      }
      case "host.fs/mkdir": mkdirSync(confine(app, a.path, true), { recursive: true }); return {};
      case "host.fs/remove": rmSync(confine(app, a.path, true), { recursive: !!a.recursive, force: false }); return {};
      case "host.pty/spawn": {
        const id = `pty_${++ptySeq}`;
        const cwd = a.cwd && existsSync(a.cwd) ? a.cwd : workspace;
        const shell = a.shell ?? process.env.SHELL ?? "/bin/bash";
        const proc = spawn("python3", [join(here, "pty-helper.py"), String(a.cols ?? 80), String(a.rows ?? 24), cwd, shell, "-i"], { stdio: ["pipe", "pipe", "inherit", "pipe"], env: { ...process.env, ...(a.env ?? {}), PS1: "\\w $ ", TERM: "xterm-256color" } });
        const s = { id, proc, cwd, shell, cols: a.cols ?? 80, rows: a.rows ?? 24, exit: null, scroll: [], scrollBytes: 0, clients: new Set(), createdAt: Date.now() };
        proc.stdout.on("data", (d) => { s.scroll.push(d); s.scrollBytes += d.length; while (s.scrollBytes > 256 * 1024 && s.scroll.length > 1) s.scrollBytes -= s.scroll.shift().length; s.clients.forEach((c) => c.readyState === 1 && c.send(d)); });
        proc.on("exit", (code) => { s.exit = code ?? 0; s.clients.forEach((c) => c.readyState === 1 && c.send(JSON.stringify({ type: "exit", code: s.exit }))); broadcast({ type: "pty.exit", id, code: s.exit }); });
        ptys.set(id, s);
        return ptyInfo(s);
      }
      case "host.pty/list": return { sessions: [...ptys.values()].map(ptyInfo) };
      case "host.pty/write": ptys.get(a.id)?.proc.stdin.write(a.data); return {};
      case "host.pty/resize": { const s = ptys.get(a.id); if (s) { s.cols = a.cols; s.rows = a.rows; s.proc.stdio[3].write(`${a.cols} ${a.rows}\n`); } return {}; }
      case "host.pty/kill": { const s = ptys.get(a.id); if (s) { if (s.exit === null) s.proc.kill("SIGKILL"); ptys.delete(a.id); } return {}; }
      case "notify/toast": case "notify/island": broadcast({ type: op, appId: app.manifest.id, ...a }); return {};
      case "shell.sidebar/set": case "shell.sidebar/upsert": case "shell.sidebar/remove": case "shell.sidebar/list": {
        // The sidebar rows an app publishes (entries keyed by id); the fake shell has no sidebar, so they are only kept.
        const rows = sidebar.get(app.manifest.id) ?? new Map();
        sidebar.set(app.manifest.id, rows);
        if (op === "set") { rows.clear(); for (const e of a.entries ?? []) rows.set(e.id, e); return { count: rows.size }; }
        if (op === "upsert") { for (const e of a.entries ?? []) rows.set(e.id, e.kind ? e : { ...rows.get(e.id), ...e }); for (const id of a.remove ?? []) rows.delete(id); return { count: rows.size, ...(a.remove ? { removed: a.remove.length } : {}) }; }
        if (op === "remove") { let n = 0; for (const id of a.ids ?? []) n += rows.delete(id) ? 1 : 0; return { count: n }; }
        return { entries: [...rows.values()] };
      }
      case "shell.views/open": broadcast({ type: "view.open", appId: app.manifest.id, ...a }); return {};
      case "net.fetch/request": return netFetch(decl, a);
      // A vault with two made-up items, so that a view can be tried against it. A secret is only ever added to a request, here
      // as in the real host; there is no per-use request in the dev host, which has no one to ask.
      case "vault/status": return { locked: false, count: vault.length };
      case "vault/list": return { locked: false, items: vault.filter((v) => (!a.kind || v.kind === a.kind) && (!a.site || v.site === a.site)).map(({ secret: _s, ...meta }) => meta) };
      case "vault/create": {
        const secret = a.kind === "login" ? `${a.username ?? ""}:${a.password}` : a.key;
        const item = { id: `v_${randomBytes(4).toString("hex")}`, kind: a.kind, name: a.name ?? "", ...(a.kind === "login" ? { site: a.site, username: a.username ?? "" } : { provider: a.provider }), secret };
        vault.push(item);
        const { secret: _s, ...meta } = item;
        return meta;
      }
    }
    throw new CapError(404, "not_found", `Unknown capability op ${capability}/${op} (the dev host implements storage.kv, host.fs, host.pty, net.fetch and a made-up vault). Write its answer under Data and access, or in dev.json under "answers" as "${capability}/${op}".`);
  }

  const workerCache = new Map();
  /** One call, with a line in the page's log. */
  async function invoke(actor, body, needs) {
    const at = Date.now();
    const [status, out] = await runAction(actor, body, needs);
    const appId = actor.appId ?? [...apps.values()].find((a) => a.manifest.actions.some((x) => x.id === body.action))?.manifest.id;
    if (appId) note(appId, `${body.action} ${status === 200 ? `answered in ${Date.now() - at} ms` : `failed: ${out.error.message}`}`, status === 200 ? undefined : "danger");
    return [status, out];
  }
  /** Another app's action, as the real host judges it: `actions.invoke` declared, allowed, and reaching this action. */
  function reachProblem(app, action, readsOnly) {
    const decl = app.manifest.capabilities.find((c) => c.id === "actions.invoke");
    if (!decl) return ["capability_not_declared", `${app.manifest.name} did not declare actions.invoke in its manifest.`];
    if (refused(app, "actions.invoke")) return ["capability_not_granted", `${app.manifest.name} has not been allowed to use actions.invoke.`];
    if (!reaches(decl, action, readsOnly)) return ["forbidden", `${app.manifest.name} may only use some actions of other apps, and ${action} is not one of them.`];
    return null;
  }
  /** A widget's run may use only the capabilities in its `needs`, when it lists them (widgetrt.rs `SurfaceEnv`). */
  const within = (needs, capability) => {
    if (needs && !needs.includes(capability)) throw new CapError(403, "forbidden", `This widget did not ask for ${capability}. A widget can use only the capabilities in its "needs", fewer than its app has.`);
  };
  async function runAction(actor, body, needs) {
    const [appId, def] = [...apps.entries()].map(([id, a]) => [id, a.manifest.actions.find((x) => x.id === body.action)]).find(([, d]) => d) ?? [];
    const caller = actor.appId && actor.appId !== appId ? apps.get(actor.appId) : undefined;
    const answers = caller && scenes.get(actor.appId).answers;
    const made = answers && Object.hasOwn(answers, body.action);
    if (caller && (def || made)) {
      const no = reachProblem(caller, body.action, def ? def.sideEffect === "none" : true);
      if (no) return [403, { error: { code: no[0], message: no[1] } }];
    }
    const wrong = def && inputProblem(def, body.input, !!actor.appId);
    if (wrong) return [400, { error: { code: "invalid_input", message: wrong } }];
    if (made) {
      try { return [200, { status: "ok", output: written(answers[body.action]), invocation: `inv_${randomBytes(6).toString("hex")}` }]; } catch (e) { return [e.status, { error: { code: e.code, message: e.message } }]; }
    }
    if (!def && caller) return [404, { error: { code: "not_found", message: `No installed app provides ${body.action} here. Write its answer under Data and access, or in dev.json under "answers".` } }];
    if (!def) return [404, { error: { code: "not_found", message: `No action ${body.action}` } }];
    const app = apps.get(appId);
    const invocation = "inv_" + randomBytes(6).toString("hex");
    try {
      if (def.handler === "ui") {
        const out = await new Promise((ok, no) => {
          const t = setTimeout(() => { uiWaiters.delete(invocation); no(new CapError(504, "timeout", `No open view of ${appId} answered ${body.action}. Open the app in the shell page first.`)); }, 8000);
          uiWaiters.set(invocation, { ok: (v) => { clearTimeout(t); ok(v); }, no });
          broadcast({ type: "__command", appId, name: body.action, args: body.input ?? {}, invocation });
        });
        return [200, { status: "ok", output: out, invocation }];
      }
      const file = join(app.dir, "worker.js");
      let mod = workerCache.get(file);
      if (!mod) { mod = await import(`${pathToFileURL(file).href}?v=${statSync(file).mtimeMs}`); workerCache.set(file, mod); }
      const ctx = { actor, context: { workspace: "local:dev" }, task: body.task, settings: { ...Object.fromEntries((app.manifest.settings ?? []).map((d) => [d.key, d.default])), ...settings.get(appId) }, cap: async (c, o, a) => { within(needs, c); return cap(app, c, o, a ?? {}); }, invoke: async (action, input) => {
        within(needs, "actions.invoke");
        const [status, out] = await invoke({ kind: "app", appId }, { action, input });
        if (status === 200) return out.output;
        throw Object.assign(new Error(out.error.message), { code: out.error.code });
      }, widgets: { update: async () => { broadcast({ type: "dev.widgets", appId }); return { accepted: true }; } }, log: (...a) => { console.log(`[${appId}]`, ...a); note(appId, a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); } };
      return [200, { status: "ok", output: await mod.default[body.action](body.input ?? {}, ctx), invocation }];
    } catch (e) {
      const c = e instanceof CapError ? e : typeof e?.code === "string" ? new CapError(e.code === "forbidden" ? 403 : 409, e.code, e.message) : new CapError(500, "worker_error", e?.message ?? String(e));
      return [c.status, { error: { code: c.code, message: c.message } }];
    }
  }

  /** What a widget shows now, from its `source` or its own action, as crates/mini-host/src/widgetrt.rs `fetch` reads it. */
  async function readWidget(app, w) {
    const src = w.source ?? {};
    if (src.kv !== undefined) {
      const m = kv.get(app.manifest.id);
      if (!m.has(src.kv)) throw new CapError(404, "not_found", "Nothing has been stored for this widget yet.");
      return m.get(src.kv);
    }
    if (src.url !== undefined) {
      const r = await cap(app, "net.fetch", "request", { url: src.url, method: "GET", headers: { accept: "application/json" } });
      if (r.status !== undefined && !(r.status >= 200 && r.status < 300)) throw new CapError(502, "upstream_error", `${src.url} answered ${r.status}`);
      try { return JSON.parse(r.body); } catch { throw new CapError(502, "upstream_error", "The address did not answer with widget data (JSON)."); }
    }
    const id = src.action ?? w.action, own = app.manifest.actions.find((a) => a.id === id);
    if (!src.app) {
      if (!own) throw new CapError(404, "not_found", `${id} is not an action of ${app.manifest.name}`);
      if (own.sideEffect !== "none") throw invalid(`${id} is not a read-only action, so it cannot feed a widget`);
    }
    const [status, out] = await invoke({ kind: "app", appId: app.manifest.id }, { action: id, input: src.input ?? {} }, src.app ? undefined : w.needs);
    if (status !== 200) throw new CapError(status, out.error.code, out.error.message);
    return out.output;
  }

  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".wasm": "application/wasm", ".map": "application/json" };

  /** What `/shared/v1/kit.css` is made of. The same four files, in the same order, as `ui/kit/src/index.ts` imports. */
  const KIT_BASE_CSS = ["tokens.css", "tactile.css", "keyboard.css", "flow.css", "linux.css"];
  /** The kit's own font URLs, pointed at the shared font route (the same rewrite the SDK's build does). */
  const KIT_FONT_URL_RE = /(?:\.\/)?fonts\/(GoogleSans(?:Code)?-Variable-Latin\.woff2)/g;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    try {
      if (p === "/favicon.ico") { res.writeHead(204, cors); return res.end(); }
      if (p === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(workbenchHtml()); }
      if (p === "/workbench/page.js" || p === "/workbench/page.css") {
        res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8", "cache-control": "no-cache" });
        return res.end((await workbenchFiles())[p.slice(11)]);
      }
      if (p === "/shell") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(readFileSync(join(here, "shell.html"))); }
      let m;
      if ((m = p.match(/^\/shared\/v1\/fonts\/(GoogleSans(?:Code)?-Variable-Latin\.woff2)$/))) {
        const fontFile = join(root, "ui/kit/src/fonts", m[1]);
        if (!existsSync(fontFile)) { res.writeHead(404, cors); return res.end("not found"); }
        res.writeHead(200, { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable", ...cors });
        return res.end(readFileSync(fontFile));
      }
      // The kit's base stylesheets as one file, in the order `@mini/kit` imports them. An app built with the SDK leaves them
      // out of its own CSS and links this instead (`sharedKitCss` in sdk/js/src/vite.ts). Read on every request: the dev
      // host serves the kit as it stands in the working tree.
      if (p === "/shared/v1/kit.css") {
        const files = KIT_BASE_CSS.map((name) => join(root, "ui/kit/src", name));
        if (!files.every((f) => existsSync(f))) { res.writeHead(404, cors); return res.end("not found"); }
        const css = files.map((f) => readFileSync(f, "utf8")).join("\n").replace(KIT_FONT_URL_RE, "/shared/v1/fonts/$1");
        res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache", ...cors });
        return res.end(css);
      }
      // What shows a document in a made app, from the shell's last build.
      if (p === "/shared/v1/documents.js") {
        const file = join(root, "ui/shell/dist/shared/documents.js");
        if (!existsSync(file)) { res.writeHead(404, cors); return res.end("not found"); }
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", ...cors });
        return res.end(readFileSync(file));
      }
      if ((m = p.match(/^\/apps\/([^/]+)\/([^/]+)\/(.+)$/))) {
        const app = apps.get(m[1]);
        const file = app && resolve(app.dir, decodeURIComponent(m[3]));
        if (!app || app.manifest.version !== m[2] || !file.startsWith(app.dir + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, cors); return res.end("not found"); }
        const ext = file.slice(file.lastIndexOf("."));
        const hosts = (app.manifest.capabilities.find((c) => c.id === "net.fetch")?.hosts ?? []).filter((h) => !h.includes("::")).map((h) => `https://${h}`).join(" ");
        const pnum = server.address().port;
        res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream", "content-security-policy": `default-src 'self' 'unsafe-inline' data: blob: http://127.0.0.1:${pnum}/apps/ http://127.0.0.1:${pnum}/shared/v1/ http://localhost:${pnum}/apps/ http://localhost:${pnum}/shared/v1/; font-src 'self' data: blob: http://127.0.0.1:${pnum}/shared/v1/fonts/ http://localhost:${pnum}/shared/v1/fonts/; connect-src http://127.0.0.1:${pnum} ws://127.0.0.1:${pnum} ${hosts}`, ...cors });
        return res.end(readFileSync(file));
      }
      if (p === "/api/v1/dev/shell-token") return json(res, 200, { token: shellToken });
      if (p === "/api/v1/status") return json(res, 200, { version: "dev", role: "dev-host", profile, uptimeMs: 0, portals: [] });
      const auth = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      const isShell = auth === shellToken;
      const appId = tokens.get(auth);
      if (!isShell && !appId) return err(res, 401, "unauthenticated", "Missing or unknown token");
      const widget = p.match(/^\/api\/v1\/dev\/apps\/([^/]+)\/widgets\/([^/]+)$/);
      if (widget && req.method === "GET") {
        if (!isShell) return err(res, 403, "forbidden", "only the dev host's page can read this");
        const app = apps.get(widget[1]), w = app?.manifest.widgets?.find((x) => x.id === decodeURIComponent(widget[2]));
        if (!w) return err(res, 404, "not_found", "no such widget");
        try {
          const data = await readWidget(app, w), size = Buffer.byteLength(JSON.stringify(data) ?? "");
          if (size > 50 * 1024) throw invalid(`The widget sent ${Math.ceil(size / 1024)} KB; the most a widget may send is 50 KB.`);
          return json(res, 200, { data });
        } catch (e) { return err(res, e.status ?? 500, e.code ?? "internal", e.message); }
      }
      const switches = p.match(/^\/api\/v1\/dev\/apps\/([^/]+)(\/reset)?$/);
      if (switches) {
        // The page's own switches. An app's token never reaches them.
        if (!isShell) return err(res, 403, "forbidden", "only the dev host's page can change this");
        const [, id, reset] = switches, scene = scenes.get(id);
        if (!scene) return err(res, 404, "not_found", "no such app");
        if (reset && req.method === "POST") resetData(id);
        else if (req.method === "PUT") {
          const b = await readBody(req);
          if (!isMap(b)) return err(res, 400, "invalid_input", "body is not JSON");
          if (Array.isArray(b.refused)) scene.refused = b.refused.filter((c) => typeof c === "string");
          if (isMap(b.answers)) scene.answers = b.answers;
          if (isMap(b.kv)) { kv.set(id, new Map(Object.entries(b.kv))); broadcast({ type: "storage.changed", appId: id, workspace: DEV_WORKSPACE }); }
        }
        return json(res, 200, { refused: scene.refused, answers: scene.answers, kv: Object.fromEntries([...kv.get(id)].sort(([a], [b]) => (a < b ? -1 : 1))), always: ALWAYS_ALLOWED, live: id === liveId });
      }
      if (p === "/api/v1/intents" && req.method === "GET") {
        const intent = url.searchParams.get("intent");
        const fileData = { path: url.searchParams.get("path") ?? undefined, name: url.searchParams.get("name") ?? undefined, mime: url.searchParams.get("mime") ?? undefined };
        const hasFileData = ["open.file", "share.file"].includes(intent) && !!(fileData.path || fileData.name || fileData.mime);
        const handlers = [...apps.values()].flatMap((a) => (a.manifest.intents ?? []).filter((d) => (!intent || d.intent === intent) && (!hasFileData || intentAccepts(d, fileData))).map((d) => ({ id: `${a.manifest.id}/${d.action ?? `view:${d.view}`}`, intent: d.intent, appId: a.manifest.id, appName: a.manifest.name, title: d.title, kind: d.action ? "action" : "view", ...(d.action ? { action: d.action } : {}), ...(d.view ? { view: d.view } : {}), ...(d.types?.length ? { types: d.types } : {}), ...(d.extensions?.length ? { extensions: d.extensions } : {}) })));
        return json(res, 200, { handlers });
      }
      if (p === "/api/v1/fs/blob" && (req.method === "GET" || req.method === "HEAD")) {
        const app = appId ? apps.get(appId) : null;
        const raw = url.searchParams.get("path");
        if (!raw) return err(res, 400, "invalid_input", "path is required");
        try {
          let file;
          if (app) file = confine(app, raw);
          else {
            if (noWorkspace) return err(res, 400, "invalid_input", "This workspace has no folder.");
            const expanded = raw.replaceAll("${workspace}", workspace);
            file = isAbsolute(expanded) ? resolve(expanded) : resolve(workspace, expanded);
            const real = realpathSync(file), rootPath = realpathSync(workspace);
            if (!real.startsWith(rootPath + sep) && real !== rootPath) return err(res, 403, "forbidden", "path is outside the workspace");
            file = real;
            if (isCredentialPath(file)) return err(res, 403, "forbidden", "credential files cannot be read through host.fs");
          }
          const st = statSync(file);
          if (!st.isFile()) return err(res, 400, "invalid_input", "that path is not a file");
          const total = st.size;
          const etag = `"${total.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
          const range = req.headers.range;
          let start = 0, end = Math.min(total - 1, MAX_READ - 1), status = total > MAX_READ ? 206 : 200;
          if (range !== undefined) {
            const match = /^bytes=(\d+)-(\d+)$/.exec(range);
            if (!match || total === 0) { res.writeHead(416, { ...cors, "content-range": `bytes */${total}`, "accept-ranges": "bytes", etag }); return res.end(); }
            start = Number(match[1]); const requestedEnd = Number(match[2]);
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || requestedEnd < start || start >= total) { res.writeHead(416, { ...cors, "content-range": `bytes */${total}`, "accept-ranges": "bytes", etag }); return res.end(); }
            end = Math.min(requestedEnd, total - 1, start + MAX_READ - 1); status = 206;
          }
          const ext = file.slice(file.lastIndexOf(".")).toLowerCase();
          const headers = { ...cors, "accept-ranges": "bytes", "content-type": MIME[ext] ?? "application/octet-stream", "content-length": String(Math.max(0, end - start + 1)), etag, ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${total}` } : {}) };
          res.writeHead(status, headers);
          if (req.method === "HEAD" || total === 0) return res.end();
          createReadStream(file, { start, end }).pipe(res);
          return;
        } catch (e) {
          if (e instanceof CapError) return err(res, e.status, e.code, e.message, e.detail);
          if (e?.code === "ENOENT") return err(res, 404, "not_found", "file not found");
          return err(res, 500, "internal", e?.message ?? String(e));
        }
      }
      if (p === "/api/v1/apps" && req.method === "GET") return json(res, 200, [...apps.values()].map((a) => ({ id: a.manifest.id, version: a.manifest.version, name: a.manifest.name, manifest: a.manifest, enabled: true })));
      if ((m = p.match(/^\/api\/v1\/apps\/([^/]+)\/token$/)) && req.method === "POST") { const a = apps.get(m[1]); return a ? json(res, 200, { token: a.token, expiresAt: Date.now() + 86400000 }) : err(res, 404, "not_found", "no such app"); }
      if (p === "/api/v1/contexts") return json(res, 200, { local: [{ id: "local:dev", name: "Dev", folder: workspace }], accounts: [], active: { workspace: "local:dev" } });
      if ((m = p.match(/^\/api\/v1\/cap\/([^/]+)\/([^/]+)$/)) && req.method === "POST") {
        const app = appId ? apps.get(appId) : null;
        if (!app) return err(res, 403, "forbidden", "capabilities need an app token");
        const body = await readBody(req);
        if (body === null) return err(res, 400, "invalid_input", "body is not JSON");
        try { return json(res, 200, await cap(app, m[1], m[2], body)); } catch (e) {
          if (e instanceof CapError) return err(res, e.status, e.code, e.message, e.detail);
          if (e?.code === "ENOENT") return err(res, 404, "not_found", `No such file or folder: ${e.path}`);
          if (e?.code === "EEXIST" || e?.code === "ENOTEMPTY") return err(res, 409, "conflict", e.message);
          return err(res, 500, "internal", e?.message ?? String(e));
        }
      }
      if (p === "/api/v1/actions/invoke" && req.method === "POST") { const body = await readBody(req); const [s, out] = await invoke(appId ? { kind: "app", appId } : { kind: "user" }, body ?? {}); return json(res, s, s === 200 ? out : out); }
      if (p === "/api/v1/actions/ui-result" && req.method === "POST") { const b = await readBody(req); const w = uiWaiters.get(b.invocation); if (w) { uiWaiters.delete(b.invocation); b.error ? w.no(new CapError(500, b.error.code ?? "worker_error", b.error.message)) : w.ok(b.output); } return json(res, 200, {}); }
      if (p === "/api/v1/actions") return json(res, 200, [...apps.values()].flatMap((a) => a.manifest.actions.map((x) => ({ ...x, appId: a.manifest.id, appName: a.manifest.name }))));
      if (p === "/api/v1/views/open" && req.method === "POST") { broadcast({ type: "view.open", ...(await readBody(req)) }); return json(res, 200, {}); }
      if ((m = p.match(/^\/api\/v1\/apps\/([^/]+)\/settings$/))) { if (req.method === "PUT") settings.set(m[1], { ...settings.get(m[1]), ...(await readBody(req)) }); return json(res, 200, settings.get(m[1]) ?? {}); }
      err(res, 404, "not_found", `${req.method} ${p} is not implemented by the dev host`);
    } catch (e) { err(res, 500, "internal", e?.message ?? String(e)); }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://x");
    const t = url.searchParams.get("token") ?? "";
    if (t !== shellToken && !tokens.has(t)) { socket.destroy(); return; }
    let m;
    if (url.pathname === "/api/v1/events") wss.handleUpgrade(req, socket, head, (ws) => { sockets.add(ws); ws.on("close", () => sockets.delete(ws)); });
    else if ((m = url.pathname.match(/^\/api\/v1\/ws\/pty\/([^/]+)$/))) {
      const s = ptys.get(m[1]);
      if (!s) { socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => {
        for (const chunk of s.scroll) ws.send(chunk); // scrollback replay
        if (s.exit !== null) ws.send(JSON.stringify({ type: "exit", code: s.exit }));
        s.clients.add(ws);
        ws.on("message", (data, isBinary) => {
          if (!isBinary) { try { const j = JSON.parse(data.toString()); if (j.type === "resize") { s.cols = j.cols; s.rows = j.rows; s.proc.stdio[3].write(`${j.cols} ${j.rows}\n`); } } catch { /* ignore */ } return; }
          if (s.exit === null) s.proc.stdin.write(data);
        });
        ws.on("close", () => s.clients.delete(ws));
      });
    } else socket.destroy();
  });

  // ---- one app from its folder, loaded again after every build
  let watching;
  if (folder) {
    folder = resolve(folder);
    const load = () => {
      const manifest = builtManifest(folder);
      if (!manifest) return false;
      if (liveId && liveId !== manifest.id) { tokens.delete(apps.get(liveId).token); for (const m of [apps, kv, scenes]) m.delete(liveId); liveId = undefined; }
      if (liveId) { const app = apps.get(liveId); app.manifest = manifest; workerCache.clear(); broadcast({ type: "dev.reloaded", appId: liveId }); return true; }
      add(manifest, builtRoot(folder));
      liveId = manifest.id;
      Object.assign(scenes.get(liveId), readScene(folder));
      resetData(liveId);
      broadcast({ type: "dev.reloaded", appId: liveId });
      return true;
    };
    load();
    let seen = stamp(folder), before = seen;
    watching = setInterval(() => {
      const now = stamp(folder);
      if (now && now !== seen && now === before) { seen = now; load(); }
      before = now;
    }, 200);
  }

  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  const actual = server.address().port;
  return {
    port: actual, url: `http://127.0.0.1:${actual}`, workspace, profile, apps, shellToken,
    close: async () => { clearInterval(watching); for (const s of ptys.values()) if (s.exit === null) s.proc.kill("SIGKILL"); wss.close(); sockets.forEach((s) => s.terminate()); server.closeAllConnections?.(); await new Promise((ok) => server.close(ok)); rmSync(profile, { recursive: true, force: true }); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const h = await startDevHost();
    const folder = arg("app"), build = arg("build");
    console.log(`Open ${h.url} to see ${folder ? "your app" : "the apps"}, with their widgets and launcher commands. Files go to ${h.workspace}.`);
    if (folder && build) spawn(build, { cwd: resolve(folder), shell: true, stdio: "inherit" }).on("exit", (code) => console.log(`"${build}" ended${code ? ` with status ${code}` : ""}. The dev host still shows the last build.`));
    else if (folder && !h.apps.size) console.log(`${resolve(folder)} is not built yet. Run its build ("npm run watch" builds after every save); the page shows it as soon as it is there.`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
