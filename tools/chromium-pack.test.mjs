import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { age, checkPack, compareVersions, PACK, REFUSE_AFTER_DAYS, update, zipNames } from "./chromium-pack.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { zipSync, strToU8 } = createRequire(join(REPO, "sdk/js/package.json"))("fflate");
const FILES = ["apps/browser-chromium/manifest.json", "packages/catalog.json", "tools/app-permissions.lock.json"];
const DAY = 86_400_000, daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const NEXT = "999.0.1.2";
const committed = JSON.parse(readFileSync(join(REPO, FILES[0]), "utf8"));

// A stand-in for Google: the lists, and small zips with the programs in the places the pack names.
let server, sources, root, zips, stable, broken;
before(async () => {
  server = createServer((q, r) => {
    const url = new URL(q.url, "http://x");
    if (url.pathname === "/versions") return r.end(JSON.stringify({ channels: { Stable: { version: stable } } }));
    if (url.pathname === "/dates") return r.end(JSON.stringify([{ version: "998.0.0.1", time: Date.now() - 30 * DAY }, ...(url.searchParams.get("platform") === "Linux" ? [] : [{ version: NEXT, time: Date.now() - (url.searchParams.get("platform") === "Mac" ? 3 : 2) * DAY }])]));
    const platform = url.pathname.split("/")[3], body = zips[platform];
    if (!body || url.pathname.split("/")[2] !== NEXT) { r.statusCode = 404; return r.end(); }
    const md5 = createHash("md5").update(body).digest("base64");
    r.setHeader("x-goog-hash", "crc32c=AAAAAA==");
    if (broken !== "no hash") r.setHeader("x-goog-hash", `crc32c=AAAAAA==,md5=${broken === "hash" && platform === "win64" ? "AAAAAAAAAAAAAAAAAAAAAA==" : md5}`);
    r.end(body);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const at = `http://127.0.0.1:${server.address().port}`;
  sources = { versions: `${at}/versions`, dates: `${at}/dates?platform=`, files: `${at}/files` };
});
after(() => server.close());
beforeEach((t) => {
  root = mkdtempSync(join(tmpdir(), "chromium-pack-test-"));
  t.after?.(() => rmSync(root, { recursive: true, force: true }));
  for (const f of FILES) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), readFileSync(join(REPO, f))); }
  stable = NEXT; broken = undefined;
  zips = Object.fromEntries(Object.entries(committed.engine.artifacts).map(([p, a]) => [p, Buffer.from(zipSync({ [a.entry]: strToU8(`program for ${p}`), "about.txt": strToU8("x") }))]));
});
const text = (f) => readFileSync(join(root, f), "utf8"), manifest = () => JSON.parse(text(FILES[0]));
/** Stands in for the commands: `pnpm build` packs the manifest as it is now, the lock tool writes its version. */
const ran = [];
const run = (cmd, args) => {
  ran.push([cmd === "pnpm" ? "pnpm" : "node", ...args].join(" "));
  if (args[0] === "build") { mkdirSync(join(root, "packages/.local"), { recursive: true }); writeFileSync(join(root, "packages/.local/catalog.json"), JSON.stringify([{ packageId: PACK, version: manifest().version, sha256: "new", manifest: manifest() }])); }
  if (args[0] === "tools/app-permissions.mjs") { const lock = JSON.parse(text(FILES[2])); lock[PACK].version = manifest().version; writeFileSync(join(root, FILES[2]), `${JSON.stringify(lock, null, 2)}\n`); }
  return true;
};
const go = (more = {}) => { ran.length = 0; return update({ root, sources, run, log: () => {}, ...more }); };
const untouched = () => { for (const f of FILES) assert.equal(text(f), readFileSync(join(REPO, f), "utf8"), `${f} is as it was`); };

test("the checks speak up from day 15 and fail from day 22, while the host still starts the version", () => {
  const on = (n) => age("2026-12-17", new Date(Date.parse("2026-12-17") + n * DAY).toISOString().slice(0, 10));
  assert.deepEqual([on(0), on(14), on(15), on(21), on(22), on(42)].map((a) => a.level), ["ok", "ok", "say", "say", "fail", "fail"]);
  assert.equal(on(22).until, "2027-01-28");
  const e = committed.engine.minUpstream, late = new Date(Date.parse(e) + 22 * DAY).toISOString().slice(0, 10);
  assert.deepEqual(checkPack(root, e).problems, [], "the committed pack is written the same everywhere");
  assert.match(checkPack(root, late).problems.join(), /22 days old.*\n\n {4}pnpm chromium:update\n\n/s, "the one command stands on a line of its own");
  assert.throws(() => age("2026-02-31"), /not a date/);
});

test("the limit is the host's own", () => {
  const er1 = readFileSync(join(REPO, "crates/mini-host/src/engines/er1.rs"), "utf8");
  assert.equal(Number(/REFUSE_AFTER_DAYS: i64 = (\d+)/.exec(er1)[1]), REFUSE_AFTER_DAYS);
});

test("a version that was moved in one place only is found", () => {
  const m = manifest(); m.version = "9.9.9"; writeFileSync(join(root, FILES[0]), JSON.stringify(m, null, 2));
  const { problems } = checkPack(root, committed.engine.minUpstream);
  assert.equal(problems.length, 2); assert.match(problems.join(), /catalog\.json.*app-permissions\.lock\.json/s);
});

test("versions compare by number", () => {
  assert.ok(compareVersions("160.0.0.1", "99.0.0.9") > 0 && compareVersions("159.0.8154.58", "159.0.8154.112") < 0 && compareVersions(NEXT, NEXT) === 0);
});

test("an update moves every place at once, and only what changed", async () => {
  const old = text(FILES[0]), r = await go({ binary: "/mini" });
  assert.deepEqual([r.version, r.changed, r.tried], [NEXT, true, true]);
  const m = manifest(), e = m.engine;
  assert.equal(e.version, NEXT);
  assert.equal(e.minUpstream, daysAgo(3), "the first day any desktop got it");
  assert.match(e.minUpstreamSource, /999\.0\.1\.2.*chromiumdash/);
  for (const [p, a] of Object.entries(e.artifacts)) {
    assert.deepEqual([a.size, a.sha256], [zips[p].length, createHash("sha256").update(zips[p]).digest("hex")]);
    assert.equal(a.url, `https://storage.googleapis.com/chrome-for-testing-public/${NEXT}/${p}/chrome-${p}.zip`, "the pack names Google's own address");
    assert.equal(a.entry, committed.engine.artifacts[p].entry);
  }
  const was = old.split("\n"), now = text(FILES[0]).split("\n");
  assert.equal(now.length, was.length);
  assert.equal(now.filter((l, i) => l !== was[i]).length, 1 + 1 + 4 * 3 + 2, "pack, engine, address, hash and size of four, the date and its source");
  assert.ok(!text(FILES[0]).includes(committed.engine.version));
  const all = (s) => JSON.parse(s).map((x) => (x.packageId === PACK ? null : x));
  assert.deepEqual(all(text(FILES[1])), all(readFileSync(join(REPO, FILES[1]), "utf8")), "no other package's entry is touched");
  assert.deepEqual(checkPack(root).problems, []);
  assert.deepEqual(ran.slice(0, 2), ["pnpm build", "node tools/app-permissions.mjs --update"]);
  assert.match(ran[2], /^node tools\/e2e\/chromium-pack\.e2e\.mjs --binary \/mini --zip .+\.zip$/);
});

test("a version looked up by hand does without the lists, and says who tells of it", async () => {
  const wanted = { version: NEXT, released: daysAgo(1), source: "the announcement" };
  const r = await go({ wanted, sources: { ...sources, versions: "http://127.0.0.1:1/", dates: "http://127.0.0.1:1/" } });
  assert.deepEqual([r.changed, r.tried], [true, false]);
  assert.match(manifest().engine.minUpstreamSource, /from the announcement\./);
  await assert.rejects(update({ root: REPO, wanted: { ...wanted, source: " " }, sources, run, log() {} }), /--source/);
});

test("nothing is written when a file is not what it should be", async () => {
  broken = "hash"; await assert.rejects(go(), /win64.*does not match/); untouched();
  broken = "no hash"; await assert.rejects(go(), /without the hash/); untouched();
  broken = undefined;
  const good = zips.linux64;
  zips.linux64 = Buffer.from(zipSync({ "chrome-linux64/other": strToU8("x") })); await assert.rejects(go(), /has no chrome-linux64\/chrome/); untouched();
  zips.linux64 = Buffer.from("<html>not a zip"); await assert.rejects(go(), /not a whole zip/); untouched();
  zips.linux64 = good; delete zips["mac-x64"]; await assert.rejects(go(), /mac-x64.*404/); untouched();
  assert.deepEqual(ran, []);
});

test("an older, a too old and a not yet released version are refused, and the same one changes nothing", async () => {
  await assert.rejects(go({ wanted: { version: "1.0.0.0", released: daysAgo(1), source: "x" } }), /older than/);
  await assert.rejects(go({ wanted: { version: NEXT, released: daysAgo(30), source: "x" } }), /too old already/);
  await assert.rejects(go({ wanted: { version: NEXT, released: daysAgo(-3), source: "x" } }), /has not come yet/);
  stable = "997.0.0.0"; await assert.rejects(go(), /does not have 997.*--version, --released and --source/s);
  await assert.rejects(go({ sources: { ...sources, versions: "http://127.0.0.1:1/" } }), /could not reach.*--version/s);
  assert.equal((await go({ wanted: { version: committed.engine.version, released: daysAgo(1), source: "x" } })).changed, false);
  untouched();
});

test("a new version that Mini cannot use ends in an error", async () => {
  await assert.rejects(go({ binary: "/mini", run: (c, a) => run(c, a) && !String(a[0]).includes("e2e") }), /Do not merge it/);
});

test("the names in a zip are read from its directory", () => {
  const file = join(root, "a.zip"); writeFileSync(file, zips.win64);
  assert.deepEqual(zipNames(file), [committed.engine.artifacts.win64.entry, "about.txt"]);
});
