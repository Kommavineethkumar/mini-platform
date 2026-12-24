#!/usr/bin/env node
// The Chromium pack's pinned Chrome for Testing version (apps/browser-chromium/manifest.json): how old it is, and moving it to the
// current one. The host refuses to start a pack 43 days after its Chrome came out (CONTRACT § 3.6, ER1), so a version left alone
// takes the engine away from everyone who chose it. How to use it: docs/dev/chromium-update.md.
//
//   node tools/chromium-pack.mjs check                  fails from day 22, says so from day 15 (tools/gate.sh and CI run it)
//   pnpm chromium:update                                the current stable version: found, downloaded, checked, written, built, tried
//   pnpm chromium:update --version 159.0.8154.112 --released 2026-12-17 --source <address of the announcement>
//                                                       the same with a version you looked up, where Google's lists cannot be reached
//   --binary <mini>                                     the Mini that tries it (default: target/release/mini, else target/debug/mini)
//
// Nothing is written until all four downloads are complete and match the hash Google's store states for them.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, createWriteStream, existsSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PACK = "dev.mini.engine.chromium";
const MANIFEST = "apps/browser-chromium/manifest.json", CATALOG = "packages/catalog.json", LOCK = "tools/app-permissions.lock.json";
const PLATFORMS = ["mac-arm64", "mac-x64", "linux64", "win64"];

/** The host's rule (crates/mini-host/src/engines/er1.rs REFUSE_AFTER_DAYS): started up to this many days after the release. */
export const REFUSE_AFTER_DAYS = 42;
/** The checks say so after this many days, and fail after this many: half the time is left then, enough to update and to ship it. */
export const SAY_AFTER_DAYS = 14, FAIL_AFTER_DAYS = 21;

/** Google's own lists: the version Chrome for Testing calls stable, the day it came out, and where the files are. */
export const SOURCES = {
  versions: "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json",
  dates: "https://chromiumdash.appspot.com/fetch_releases?channel=Stable&num=100&platform=",
  files: "https://storage.googleapis.com/chrome-for-testing-public",
};

const DAY = 86_400_000;
const dayOf = (iso) => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso ?? "") ? Date.parse(`${iso}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso) throw new Error(`"${iso}" is not a date like 2026-12-17.`);
  return t / DAY;
};
const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const read = (root, file) => readFileSync(join(root, file), "utf8");

/** How the pinned version stands on `on`: `fail`, `say` or `ok`, with the last day Mini starts it. */
export function age(minUpstream, on = today()) {
  const days = Math.max(0, dayOf(on) - dayOf(minUpstream));
  return { days, until: isoOf(dayOf(minUpstream) + REFUSE_AFTER_DAYS), level: days > FAIL_AFTER_DAYS ? "fail" : days > SAY_AFTER_DAYS ? "say" : "ok" };
}

/** What is wrong with the pack as committed: its age, and a version that was moved in one place only. */
export function checkPack(root = ROOT, on = today()) {
  const m = JSON.parse(read(root, MANIFEST)), e = m.engine, problems = [];
  const a = age(e.minUpstream, on);
  const line = `Chromium pack ${m.version}: Chrome ${e.version} is ${a.days} days old. Mini starts it until ${a.until}.`;
  if (a.level === "fail") problems.push(`${line}\nIt is not something you broke: the version is due for an update. This one command does it, on any computer with the project set up:\n\n    pnpm chromium:update\n\nThen commit what it changed. More in docs/dev/chromium-update.md.`);
  for (const p of PLATFORMS) if (!e.artifacts[p]?.url.includes(`/${e.version}/`)) problems.push(`${MANIFEST}: the ${p} download is not version ${e.version}.`);
  if (!e.minUpstreamSource?.includes(e.version)) problems.push(`${MANIFEST}: minUpstreamSource does not say where the date of ${e.version} comes from.`);
  const listed = JSON.parse(read(root, CATALOG)).find((x) => x.packageId === PACK);
  if (listed?.version !== m.version || JSON.stringify(listed.manifest?.engine) !== JSON.stringify(e)) problems.push(`${CATALOG}: the entry of ${PACK} is not ${m.version} as in ${MANIFEST}.`);
  if (JSON.parse(read(root, LOCK))[PACK]?.version !== m.version) problems.push(`${LOCK}: ${PACK} is not ${m.version}.`);
  return { line, level: a.level, problems };
}

// ---------------------------------------------------------------- finding the version

const numbers = (v) => v.split(".").map(Number);
/** Below, equal to or above zero as `a` is an older, the same or a newer version than `b`. */
export function compareVersions(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

async function json(url) {
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(30_000) }); } catch (e) { throw new Error(`could not reach ${new URL(url).host} (${e.cause?.code ?? e.message})`); }
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.json();
}

/** The stable version of Chrome for Testing and the day it came out, from Google's lists. */
export async function currentStable(sources = SOURCES) {
  const list = await json(sources.versions), version = list?.channels?.Stable?.version;
  if (!/^\d+(\.\d+){3}$/.test(version ?? "")) throw new Error("the list of Chrome for Testing versions names no stable version");
  // The first day any desktop got it. A version can miss on one of them.
  const days = [];
  for (const platform of ["Linux", "Mac", "Windows"]) for (const r of await json(sources.dates + platform)) if (r?.version === version && Number.isFinite(r.time)) days.push(r.time);
  if (!days.length) throw new Error(`the list of releases does not have ${version} yet`);
  return { version, released: new Date(Math.min(...days)).toISOString().slice(0, 10), source: "googlechromelabs.github.io/chrome-for-testing (the version) and chromiumdash.appspot.com/fetch_releases (the date)" };
}

// ---------------------------------------------------------------- the files

/** The names in a zip, read from its directory at the end; the file is never unpacked here. */
export function zipNames(file) {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size, tail = Buffer.alloc(Math.min(size, 65_557));
    readSync(fd, tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0) throw new Error("is not a whole zip file");
    const count = tail.readUInt16LE(end + 10), dir = Buffer.alloc(tail.readUInt32LE(end + 12));
    readSync(fd, dir, 0, dir.length, tail.readUInt32LE(end + 16));
    const names = [];
    for (let at = 0, i = 0; i < count; i++) {
      if (dir.readUInt32LE(at) !== 0x02014b50) throw new Error("has a damaged directory");
      const [name, extra, comment] = [dir.readUInt16LE(at + 28), dir.readUInt16LE(at + 30), dir.readUInt16LE(at + 32)];
      names.push(dir.toString("utf8", at + 46, at + 46 + name));
      at += 46 + name + extra + comment;
    }
    return names;
  } finally { closeSync(fd); }
}

/** Download one platform's zip and check it three ways: its length and MD5 as Google's store states them, and the program inside. */
export async function fetchArtifact(url, entry, file) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  const stated = { size: Number(r.headers.get("content-length")), md5: /md5=([A-Za-z0-9+/=]+)/.exec(r.headers.get("x-goog-hash") ?? "")?.[1] };
  const sha = createHash("sha256"), md5 = createHash("md5"), out = createWriteStream(file);
  let size = 0;
  for await (const part of r.body) { size += part.length; sha.update(part); md5.update(part); if (!out.write(part)) await once(out, "drain"); }
  out.end(); await once(out, "finish");
  if (stated.size && size !== stated.size) throw new Error(`${url} ended after ${size} of ${stated.size} bytes`);
  if (!stated.md5) throw new Error(`${url} came without the hash Google's store states for it`);
  if (md5.digest("base64") !== stated.md5) throw new Error(`${url} does not match the hash Google's store states for it`);
  let names;
  try { names = zipNames(file); } catch (e) { throw new Error(`${url} ${e.message}`); }
  if (!names.includes(entry)) throw new Error(`${url} has no ${entry}: Chrome for Testing changed its layout, so the pack needs more than a new version`);
  return { sha256: sha.digest("hex"), size };
}

// ---------------------------------------------------------------- writing it down

/** The manifest's text with the new version in it. Only the values that change are touched, so the diff is what changed. */
export function movedManifest(text, { version, released, source, artifacts, checked = today() }) {
  const m = JSON.parse(text), e = m.engine;
  const swap = (from, to) => { const at = text.indexOf(from); if (at < 0 || text.indexOf(from, at + 1) >= 0) throw new Error(`${MANIFEST}: expected ${from} once`); text = text.replace(from, () => to); };
  const [major, minor, patch] = m.version.split(".").map(Number), packVersion = `${major}.${minor}.${patch + 1}`;
  text = text.replace(`"version": "${m.version}"`, `"version": "${packVersion}"`);
  for (const p of PLATFORMS) { swap(e.artifacts[p].sha256, artifacts[p].sha256); swap(`"size": ${e.artifacts[p].size}`, `"size": ${artifacts[p].size}`); }
  swap(`"minUpstream": "${e.minUpstream}"`, `"minUpstream": "${released}"`);
  swap(JSON.stringify(e.minUpstreamSource), JSON.stringify(`Release date of Chrome ${version}, the stable version, from ${source}. Checked ${checked}. "pnpm chromium:update" writes this.`));
  text = text.replaceAll(e.version, version);
  JSON.parse(text);
  return { text, packVersion };
}

/** The committed catalog with this pack's freshly built entry. */
export function movedCatalog(text, built) {
  const list = JSON.parse(text), fresh = JSON.parse(built).find((x) => x.packageId === PACK);
  if (!fresh) throw new Error(`packages/.local/catalog.json has no ${PACK}`);
  const next = `${JSON.stringify(list.map((x) => (x.packageId === PACK ? fresh : x)), null, 2)}\n`;
  if (`${JSON.stringify(list, null, 2)}\n` !== text) throw new Error(`${CATALOG} is not written the way tools/pack-apps.mjs writes it`);
  return next;
}

const here = { darwin: `mac-${process.arch === "arm64" ? "arm64" : "x64"}`, linux: "linux64", win32: "win64" }[process.platform];

/** Everything `pnpm chromium:update` does. `run` starts a command in the repository and says whether it went well. */
export async function update({ root = ROOT, wanted, sources = SOURCES, binary, run, log = console.log }) {
  const before = JSON.parse(read(root, MANIFEST)).engine;
  const to = wanted ?? await currentStable(sources).catch((e) => { throw new Error(`${e.message}. Look the version up yourself and pass --version, --released and --source (docs/dev/chromium-update.md).`); });
  if (!/^\d+(\.\d+){3}$/.test(to.version ?? "")) throw new Error("--version is a version like 159.0.8154.112.");
  if (dayOf(to.released) > dayOf(today())) throw new Error(`${to.released} has not come yet.`);
  if (!to.source?.trim()) throw new Error("--source says where the version and the date come from.");
  const order = compareVersions(to.version, before.version);
  if (order < 0) throw new Error(`Chrome ${to.version} is older than the ${before.version} the pack has.`);
  if (order === 0) { log(`The pack already has Chrome ${to.version}, the current stable version.`); return { version: to.version, changed: false }; }
  if (age(to.released).level === "fail") throw new Error(`Chrome ${to.version} came out on ${to.released}, so it is too old already.`);

  const dir = mkdtempSync(join(tmpdir(), "mini-chromium-"));
  try {
    log(`Chrome ${before.version} → ${to.version} (${to.released})`);
    const artifacts = {};
    for (const p of PLATFORMS) {
      artifacts[p] = await fetchArtifact(`${sources.files}/${to.version}/${p}/chrome-${p}.zip`, before.artifacts[p].entry, join(dir, `${p}.zip`));
      log(`  ${p}: ${(artifacts[p].size / 1e6).toFixed(0)} MB, matches`);
      if (p !== here) rmSync(join(dir, `${p}.zip`));
    }
    const { text, packVersion } = movedManifest(read(root, MANIFEST), { ...to, artifacts });
    writeFileSync(join(root, MANIFEST), text);
    if (!run("pnpm", ["build"])) throw new Error('"pnpm build" failed; the new version is in the manifest.');
    writeFileSync(join(root, CATALOG), movedCatalog(read(root, CATALOG), read(root, "packages/.local/catalog.json")));
    if (!run(process.execPath, ["tools/app-permissions.mjs", "--update"])) throw new Error("tools/app-permissions.mjs --update failed.");
    const { problems } = checkPack(root);
    if (problems.length) throw new Error(problems.join("\n"));
    log(`Written: pack ${packVersion}, in ${MANIFEST}, ${CATALOG} and ${LOCK}.`);
    if (!binary) { log('Not tried: there is no built Mini here. Build one and run "node tools/e2e/chromium-pack.e2e.mjs --binary <mini>" before you merge.'); return { version: to.version, packVersion, changed: true, tried: false }; }
    if (!run(process.execPath, ["tools/e2e/chromium-pack.e2e.mjs", "--binary", binary, "--zip", join(dir, `${here}.zip`)])) throw new Error("Mini could not use the new version (above). Do not merge it.");
    log("Tried in Mini on this computer. Try it on the other systems before a release.");
    return { version: to.version, packVersion, changed: true, tried: true };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function main([command, ...rest]) {
  const opt = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!["--version", "--released", "--source", "--binary", "--on"].includes(rest[i]) || rest[i + 1] === undefined) throw new Error(`unknown or unfinished option: ${rest[i]}`);
    opt[rest[i].slice(2)] = rest[i + 1];
  }
  if (command === "check") {
    const { line, level, problems } = checkPack(ROOT, opt.on);
    if (problems.length) throw new Error(problems.join("\n"));
    console.log(level === "say" ? `${line} The checks fail after day ${FAIL_AFTER_DAYS}: run "pnpm chromium:update" soon.` : line);
    return;
  }
  if (command !== "update") throw new Error("usage: node tools/chromium-pack.mjs check | update (docs/dev/chromium-update.md)");
  const given = ["version", "released", "source"].filter((k) => opt[k]);
  if (given.length && given.length < 3) throw new Error("--version, --released and --source go together.");
  const binary = opt.binary ? resolve(opt.binary) : ["target/release/mini", "target/debug/mini"].map((p) => join(ROOT, process.platform === "win32" ? `${p}.exe` : p)).find(existsSync);
  if (opt.binary && !existsSync(binary)) throw new Error(`${binary} is not there.`);
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" && cmd === "pnpm" }).status === 0;
  await update({ wanted: given.length ? { version: opt.version, released: opt.released, source: opt.source } : undefined, binary, run });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch((e) => { console.error(`chromium-pack: ${e.message}`); process.exit(1); });
