#!/usr/bin/env node
// Operator-observed system webviews only. See docs/NATIVE_INTERACTIONS.md.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const engines = { linux: "WebKitGTK", darwin: "WKWebView", win32: "WebView2" };
const bounds = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n > 0);
const digest = async path => createHash("sha256").update(await readFile(path)).digest("hex");
const sha = /^[a-f0-9]{40}$/;

export function remaining(visit) {
  const result = ["focus", "composition", "overlay", "audio"].filter(key => visit[key] !== true);
  if (!bounds(visit.initial) || !bounds(visit.resize) || visit.initial[0] === visit.resize[0]) result.push("resize");
  return result;
}

export async function fixture() {
  const [page, script] = await Promise.all(["native-address-focus.html", "native-interactions.js"]
    .map(file => readFile(new URL("./e2e/fixtures/" + file, import.meta.url), "utf8")));
  const base = "/" + randomUUID();
  const visits = [];
  const server = createServer(async (req, res) => {
    const reject = () => { res.writeHead(400).end(); };
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET" && req.url === base) {
      const id = visits.length;
      const source = id > 0 && !remaining(visits[id - 1]).length ? id - 1 : -1;
      visits.push({ id, source });
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(page + `<script data-report="${base}/${id}">${script}</script>`);
      return;
    }
    if (req.method !== "POST" || !req.url.startsWith(base + "/")) return reject();
    const visit = visits[Number(req.url.slice(base.length + 1))];
    if (!visit) return reject();
    try {
      let raw = "";
      for await (const part of req) { raw += part; if (raw.length > 256) return reject(); }
      const { kind, value } = JSON.parse(raw);
      if (kind === "popout") {
        if (value !== true || visit.source < 0 || remaining(visits[visit.source]).length) return reject();
      } else if (kind === "initial" || kind === "resize") {
        if (!bounds(value) || (kind === "initial" && visit.initial)) return reject();
      } else if (!["focus", "composition", "overlay", "audio"].includes(kind) || typeof value !== "boolean") return reject();
      visit[kind] = value;
      res.end(JSON.stringify({ remaining: remaining(visit) }));
    } catch { reject(); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { url: `http://127.0.0.1:${server.address().port}${base}`, visits, close: () => server.close() };
}

export function verify(report, revision) {
  assert(sha.test(revision) && report.revision === revision, "Report does not identify the requested revision");
  assert(Object.hasOwn(engines, report.os) && report.engine === engines[report.os], "Expected the platform system webview");
  assert(report.schema === "mini.native-interactions/1" && report.mode === "operator-observed", "Wrong evidence type");
  assert(["topbar", "pane"].includes(report.address) && [report.osVersion, report.engineVersion, report.ime].every(x => typeof x === "string" && x.trim()), "Missing test environment");
  assert(/^[a-f0-9]{64}$/.test(report.binarySHA256) && Number.isFinite(Date.parse(report.recorded)), "Missing binary or time");
  assert(report.confirmed === true && report.exitCode === 0, "No operator confirmation or unclean Mini shutdown");
  const moved = report.visits.some((v, i, visits) => v.popout === true && Number.isInteger(v.source) &&
    i === visits.length - 1 && i > 0 && v.source === i - 1 && !remaining(visits[v.source]).length);
  assert(moved, "Missing a complete source visit followed by a separate pop-out");
}

export function matrix(reports, revision) {
  const platforms = new Set();
  for (const report of reports) {
    verify(report, revision);
    assert.equal(report.address, reports[0].address, "Use one address field across the matrix");
    platforms.add(report.os);
  }
  for (const platform of Object.keys(engines)) assert(platforms.has(platform), `No observed ${platform} run`);
}

async function run(args) {
  const binary = resolve(args.binary);
  assert(process.stdin.isTTY && engines[process.platform], "An operator at a native desktop is required");
  assert(sha.test(args.revision) && args.out && args.ime && args["webview-version"] && ["pane", "topbar"].includes(args.address),
    "Supply --revision, --out, --ime, --webview-version and --address topbar|pane");
  const binarySHA256 = await digest(binary);
  const home = await mkdtemp(join(tmpdir(), "mini-native-"));
  const session = await fixture();
  try {
    const child = spawn(binary, ["--profile", join(home, "profile")], {
      cwd: home, stdio: "ignore", env: { ...process.env, MINI_HOME: home, MINI_SHELL_ENV: "0", MINI_KEYSTORE: "keyfile" },
    });
    const exit = once(child, "exit");
    console.log(`In the NEW Mini window, open this local page using the system Browser\n${session.url}`);
    console.log("Follow docs/NATIVE_INTERACTIONS.md. After checking the pop-out, quit only the test instance.");
    const [exitCode] = await exit;
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    let confirmed = false;
    try {
      confirmed = (await terminal.question("Type observed only for a visible native run with correct focus, composed text, alignment, overlay, audible tone and pop-out closure. Otherwise press Enter. ")) === "observed";
    } finally { terminal.close(); }
    const report = {
      schema: "mini.native-interactions/1", mode: "operator-observed", recorded: new Date().toISOString(),
      revision: args.revision, os: process.platform, osVersion: release(), engine: engines[process.platform],
      engineVersion: args["webview-version"], ime: args.ime, address: args.address,
      binarySHA256, exitCode, confirmed, visits: session.visits,
    };
    assert.equal(await digest(binary), binarySHA256, "The executable changed during the run");
    await writeFile(args.out, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
    verify(report, args.revision);
    console.log(`Recorded one operator-observed ${report.engine} run.`);
  } finally {
    session.close();
    await rm(home, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = Object.fromEntries(["revision", "binary", "webview-version", "ime", "address", "out"].map(k => [k, { type: "string" }]));
  const { values, positionals: [command, ...inputs] } = parseArgs({ options, allowPositionals: true });
  if (command === "verify") {
    matrix(await Promise.all(inputs.map(async path => JSON.parse(await readFile(path, "utf8")))), values.revision);
    console.log("Operator reports present for WebKitGTK, WKWebView and WebView2.");
  } else if (command === "run" && !inputs.length) await run(values);
  else throw Error("Use run or verify with the options in docs/NATIVE_INTERACTIONS.md");
}
