// What the two scripts about "Boards as notes, tables and files" share (canvas-copies.api.e2e.mjs, canvas-table.api.e2e.mjs): the real host,
// with Canvas installed and its app token, and Canvas's own modules bundled so that `mini` in them speaks to that host as Canvas.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startRealHost } from "./lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../.."), CANVAS = "dev.mini.canvas";

/** Canvas's modules in one bundle; `mini` in them is `globalThis.__mini`. */
async function load(dir, entry) {
  const esbuild = createRequire(createRequire(join(root, "package.json")).resolve("vite"))("esbuild");
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: join(root, "apps/canvas"), loader: "ts" }, bundle: true, format: "esm", platform: "node", write: false, jsx: "automatic", jsxImportSource: "preact", loader: { ".css": "empty" }, logLevel: "error",
    plugins: [{ name: "host", setup(b) {
      b.onResolve({ filter: /^@mini\/sdk$/ }, (a) => (a.pluginData === "real" ? undefined : { path: "sdk", namespace: "host" }));
      b.onLoad({ filter: /.*/, namespace: "host" }, () => ({ contents: `export * from ${JSON.stringify(join(root, "sdk/js/src/source.ts"))}; export { boardThing } from ${JSON.stringify(join(root, "sdk/js/src/boardHandoff.ts"))}; export const readWorkScreen = () => null, WORK_SCREEN_KINDS = []; export const mini = new Proxy({}, { get: (_, k) => globalThis.__mini[k] });`, resolveDir: root, loader: "ts" }));
    } }],
  });
  const file = join(dir, "canvas.mjs");
  writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

/** The host with Canvas in it. `http` is a request with any token, `token` Canvas's own. `call` runs an action as Canvas, or with `host.shellToken` as the person; `pending` is every action a person was asked about. */
export async function canvasOnHost(script, entry) {
  const at = process.argv.indexOf("--binary"), binary = at > 0 ? process.argv[at + 1] : process.env.MINI_E2E_BINARY;
  if (!binary) throw new Error(`${script} needs the real host: pass --binary <path> or MINI_E2E_BINARY`);
  const dir = mkdtempSync(join(tmpdir(), "mini-copies-")), host = await startRealHost(binary);
  const close = async () => { await host.close(); rmSync(dir, { recursive: true, force: true }); };
  try {
    const http = async (method, path, body, token = host.shellToken) => {
      const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      return { status: r.status, data: text ? JSON.parse(text) : null };
    };
    await host.install(CANVAS);
    const minted = await http("POST", `/api/v1/apps/${CANVAS}/token`, {}), token = minted.data.token, pending = [];
    assert.ok(token, JSON.stringify(minted));
    /** As the SDK's `mini.call`: an answer, or an error with the host's sentence and its code. */
    const call = async (action, input, as) => {
      const { data } = await http("POST", "/api/v1/actions/invoke", { action, input }, as ?? token);
      if (data?.status === "ok") return data.output;
      if (data?.status === "pending") pending.push(action);
      throw Object.assign(new Error(data?.error?.message ?? `${action}: ${JSON.stringify(data)}`), { code: data?.error?.code });
    };
    globalThis.__mini = { context: { workspace: host.workspaceId }, call: (action, input) => call(action, input), request: async (m, p, b) => (await http(m, p, b, token)).data };
    return { host, ws: host.workspaceId, call, pending, close, http, token, c: await load(dir, entry) };
  } catch (e) { await close(); throw e; }
}

export const box = (kind, x, y, text, parent = "root", n = 0) => ({ kind, parent: { id: parent, pos: `V${n}V` }, x, y, w: kind === "frame" ? 500 : 200, h: kind === "frame" ? 420 : 120, rot: 0, fill: "accent", stroke: "accent", text });
