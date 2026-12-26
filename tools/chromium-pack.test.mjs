import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { appVersion } from "./app-version.mjs";
import { age, checkPack, compareVersions, REFUSE_AFTER_DAYS, update, zipNames } from "./chromium-pack.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { zipSync, strToU8 } = createRequire(join(REPO, "sdk/js/package.json"))("fflate");
const FILES = ["apps/browser-chromium/manifest.json"], APP = "apps/browser-chromium";
const DAY = 86_400_000, daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const NEXT = "999.0.1.2";
const committed = JSON.parse(readFileSync(join(REPO, FILES[0]), "utf8"));

// A stand-in for Google: the lists, and small zips with the programs in the places the pack names.
let server, sources, root, zips, stable, broken, odd;
before(async () => {
  server = createServer((q, r) => {
    const url = new URL(q.url, "http://x");
    if (odd?.at === url.pathname) { r.statusCode = odd.status ?? 200; return r.end(odd.body); }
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
  stable = NEXT; broken = undefined; odd = undefined;
  zips = Object.fromEntries(Object.entries(committed.engine.artifacts).map(([p, a]) => [p, Buffer.from(zipSync({ [a.entry]: strToU8(`program for ${p}`), "about.txt": strToU8("x") }))]));
});
const text = (f) => readFileSync(join(root, f), "utf8"), manifest = () => JSON.parse(text(FILES[0]));
/** Stands in for the commands. */
const ran = [];
const run = (cmd, args) => { ran.push([cmd === "pnpm" ? "pnpm" : "node", ...args].join(" ")); return true; };
const go = (more = {}) => { ran.length = 0; return update({ root, sources, run, log: () => {}, ...more }); };
const untouched = () => { for (const f of FILES) assert.equal(text(f), readFileSync(join(REPO, f), "utf8"), `${f} is as it was`); assert.ok(!existsSync(join(root, APP, "changes")), "no new version either"); };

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
  const m = manifest(); m.engine.version = "9.9.9.9"; writeFileSync(join(root, FILES[0]), JSON.stringify(m, null, 2));
  const { problems } = checkPack(root, committed.engine.minUpstream);
  assert.equal(problems.length, 5); assert.match(problems.join(), /mac-arm64 download is not version 9\.9\.9\.9.*minUpstreamSource/s);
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
  assert.equal(now.filter((l, i) => l !== was[i]).length, 1 + 4 * 3 + 2, "engine, address, hash and size of four, the date and its source");
  assert.ok(!text(FILES[0]).includes(committed.engine.version));
  const notes = readdirSync(join(root, APP, "changes"));
  assert.equal(notes.length, 1);
  assert.equal(readFileSync(join(root, APP, "changes", notes[0]), "utf8"), `patch: Chrome ${NEXT}
`);
  assert.equal(m.version, committed.version, "the count starts where it did");
  assert.equal(r.packVersion, appVersion(join(root, APP)));
  assert.notEqual(r.packVersion, committed.version, "people get it as an update");
  assert.deepEqual(checkPack(root).problems, []);
  assert.equal(ran[0], "pnpm build");
  assert.match(ran[1], /^node tools\/e2e\/chromium-pack\.e2e\.mjs --binary \/mini --zip .+\.zip$/);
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
  stable = "997.0.0.0"; await assert.rejects(go(), /does not have 997.*Nothing was changed/s);
  await assert.rejects(go({ sources: { ...sources, versions: "http://127.0.0.1:1/" } }), /could not reach.*--version/s);
  assert.equal((await go({ wanted: { version: committed.engine.version, released: daysAgo(1), source: "x" } })).changed, false);
  untouched();
});

test("a list that cannot be reached or reads differently says so plainly and changes nothing", async () => {
  const until = age(committed.engine.minUpstream).until;
  const fails = async (what, more) => {
    const e = await go(more).then(() => assert.fail("it went on"), (x) => x);
    assert.match(e.message, what);
    assert.ok(e.message.includes(`Nothing was changed. The pack still has Chrome ${committed.engine.version}, which Mini starts until ${until}.`), e.message);
    assert.match(e.message, /\n {4}pnpm chromium:update --version .* --released .* --source /);
    assert.doesNotMatch(e.message, /JSON|iterable|undefined|not a function/, "no words of the program's own");
    untouched(); assert.deepEqual(ran, []);
  };
  for (const list of ["versions", "dates"]) await fails(/could not be found: could not reach 127\.0\.0\.1:1 \(/, { sources: { ...sources, [list]: "http://127.0.0.1:1/" } });
  const differs = /answered, but not with the list this command knows\. If a browser shows http.*tools\/chromium-pack\.mjs has to follow/;
  for (const at of ["/versions", "/dates"]) {
    odd = { at, status: 503, body: "busy" }; await fails(/answered 503 instead of its list/);
    for (const body of ["<html>Sign in to the network</html>", "", "null", "{}", "[]", '{"error":"moved"}']) { odd = { at, body }; await fails(differs); }
  }
  for (const version of ["999", 999, null]) { odd = { at: "/versions", body: JSON.stringify({ channels: { Stable: { version } } }) }; await fails(differs); }
  for (const time of [1_798_000_000, "2026-12-17", null]) { odd = { at: "/dates", body: JSON.stringify([{ version: NEXT, time }]) }; await fails(differs); }
});

test("a new version that Mini cannot use ends in an error", async () => {
  await assert.rejects(go({ binary: "/mini", run: (c, a) => run(c, a) && !String(a[0]).includes("e2e") }), /Do not merge it/);
});

test("the names in a zip are read from its directory", () => {
  const file = join(root, "a.zip"); writeFileSync(file, zips.win64);
  assert.deepEqual(zipNames(file), [committed.engine.artifacts.win64.entry, "about.txt"]);
});
