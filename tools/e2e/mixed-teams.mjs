// The two-person tests of Mini's own apps (apps/*/test/*two-people*), with one teammate on this checkout and the other on an older one:
// a feature that adds to what people share is met by the page that has never heard of it, over its own Mini.
//
//   node tools/e2e/mixed-teams.mjs                    # every app, the first person here and the second on the older version, and so on
//   node tools/e2e/mixed-teams.mjs tables checkin     # these apps
//   MINI_E2E_MIX=older,newer node tools/e2e/mixed-teams.mjs
//
// It needs MINI_E2E_BINARY and MINI_E2E_OLDER (docs/dev/TESTING.md, "Old and new Minis together"). Each test is run from a copy beside it
// that opens the older pages for whoever has them, and the copies are removed again. The words on a page can differ between the two
// versions, and a test looks for the ones of its own: so a test that fails is run once more as the older checkout has it, and it is a
// fault between versions only where it fails both ways. A test that fails without an older teammate as well is named apart.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url))), older = process.env.MINI_E2E_OLDER && resolve(process.env.MINI_E2E_OLDER);
if (!older || !process.env.MINI_E2E_BINARY) {
  console.error("Set MINI_E2E_BINARY and MINI_E2E_OLDER first: docs/dev/TESTING.md, \"Old and new Minis together\".");
  process.exit(1);
}
const mix = process.env.MINI_E2E_MIX ?? "newer,older", asked = process.argv.slice(2), LANES = 2, CONFIG = "mixed.vitest.config.ts";
const file = (path) => [path, ...[".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => path + end)].find((p) => /\.\w+$/.test(p) && existsSync(p));

/** The test with the older pages for whoever has them, or why it can't be. */
function mixed(text, app) {
  if (/mini: "older"/.test(text)) return { why: "says itself who has which version" };
  let people = 0;
  let out = text.replace(/vi\.doMock\("@mini\/sdk",\s*(async \(?\w+\)? => \(\{[^\n]*?mini(?:: (\w+))? \}\))\);/g, (all, sdk, name = "mini") => {
    people++;
    return `${all} __older = __versionOf(${name}) === "older"; vi.doMock(${JSON.stringify(join(older, "sdk/js/src/index.ts"))}, ${sdk});`;
  });
  if (!people) return { why: "opens no page as somebody" };
  out = out.replace(/import\("(\.\.\/src\/[^"]+|@mini\/sdk\/[^"]+)"\)/g, (all, what) => {
    const there = file(what.startsWith("@mini/sdk/") ? join(older, "sdk/js/src", what.slice(10)) : join(older, "apps", app, "test", what));
    return there ? `(__older ? import(/* @vite-ignore */ ${JSON.stringify(there)}) : ${all})` : all;
  });
  // The line that names the environment has to stay the first one.
  return { text: out.replace(/^(\/\/ @vitest-environment.*\n)?/, (first) => `${first}import { versionOf as __versionOf } from "../../../tools/e2e/two-people";\nlet __older = false;\n`) };
}

const running = new Set(), copies = new Set();
const clean = () => { for (const p of copies) rmSync(p, { force: true }); copies.clear(); };
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { for (const p of running) p.kill(); clean(); process.exit(1); });
process.on("exit", clean);

/** Runs one test file of an app, and says whether it passed. */
const run = (app, name, env, config = []) => new Promise((done) => {
  const p = spawn("npx", ["vitest", "run", `test/${name}`, ...config], { cwd: join(root, "apps", app), env: { ...process.env, ...env }, shell: process.platform === "win32" });
  let said = "";
  running.add(p);
  for (const from of [p.stdout, p.stderr]) from.on("data", (d) => { said += d; });
  p.on("close", (code) => { running.delete(p); done({ ok: code === 0, said }); });
});
const write = (path, text) => { copies.add(path); writeFileSync(path, text); };
async function runMixed(app, name, from, kind) {
  const source = join(from, "apps", app, "test", name), copy = existsSync(source) ? mixed(readFileSync(source, "utf8"), app) : { why: "is not there" };
  if (!copy.text) return copy;
  const to = `mixed.${kind}.${name}`;
  write(join(root, "apps", app, "test", to), copy.text);
  return run(app, to, { MINI_E2E_MIX: mix }, ["--config", CONFIG]);
}

const jobs = [], left = [], faults = [], broken = [];
for (const app of readdirSync(join(root, "apps")).sort()) {
  const dir = join(root, "apps", app, "test"), names = existsSync(dir) ? readdirSync(dir).filter((n) => /two-people.*\.tsx?$/.test(n) && !n.startsWith("mixed.")) : [];
  if (!names.length || (asked.length && !asked.includes(app))) continue;
  // Vitest opens nothing outside this checkout by itself, and the older one is beside it.
  const own = ["vitest.config.ts", "vite.config.ts"].find((n) => existsSync(join(root, "apps", app, n)));
  write(join(root, "apps", app, CONFIG), `import { mergeConfig } from "vite";\nimport own from "./${own}";\nexport default mergeConfig(own, { server: { fs: { strict: false } } });\n`);
  jobs.push(...names.map((name) => ({ app, name })));
}
const all = jobs.length;
await Promise.all(Array.from({ length: LANES }, async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { app, name } = job, at = relative(root, join(root, "apps", app, "test", name)), here = await runMixed(app, name, root, "newer");
    if (here.why) { left.push(`${at}: ${here.why}`); continue; }
    const there = here.ok ? here : await runMixed(app, name, older, "older");
    if (there.ok) { console.log(`passed  ${at}${here.ok ? "" : "  (in the older version's words)"}`); continue; }
    const plain = await run(app, name, { MINI_E2E_MIX: "newer" });
    (plain.ok ? faults : broken).push(at);
    console.log(`${plain.ok ? "FAILED " : "failed without an older teammate too "} ${at}${plain.ok ? `\n${here.said}` : ""}`);
  }
}));
console.log(`\n${all - left.length - faults.length - broken.length} of ${all} passed with ${mix.replace(",", " and ")} together.`);
for (const [what, list] of [["Failed only with an older teammate", faults], ["Failed without one too", broken], ["Not run this way", left]]) if (list.length) console.log(`${what}:\n  ${list.sort().join("\n  ")}`);
process.exitCode = faults.length ? 1 : 0;
