#!/usr/bin/env node
// Local CI verifier: validates .github/workflows/*.yml syntax & structure and runs the parallel
// JS + Rust CI checks locally with compact uvx-style output.
//
//   node tools/ci-local.mjs [--quick] [--workflows-only]
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatDuration } from "./build.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function runStep(name, cmd, args, { cwd = ROOT, env = process.env } = {}) {
  const t0 = performance.now();
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    child.stdout.on("data", (d) => chunks.push(d));
    child.stderr.on("data", (d) => chunks.push(d));
    child.on("error", (err) => {
      resolvePromise({ name, ok: false, ms: performance.now() - t0, output: String(err) });
    });
    child.on("close", (code) => {
      resolvePromise({
        name,
        ok: code === 0,
        ms: performance.now() - t0,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

function validateWorkflows(root) {
  const dir = join(root, ".github/workflows");
  const files = readdirSync(dir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml")).sort();
  const problems = [];
  for (const f of files) {
    const full = join(dir, f);
    const text = readFileSync(full, "utf8");
    if (!/^name:\s+\S+/m.test(text)) problems.push(`${f}: missing top-level name`);
    if (!/^on:/m.test(text)) problems.push(`${f}: missing top-level on:`);
    if (!/^jobs:/m.test(text)) problems.push(`${f}: missing top-level jobs:`);
    if (text.includes("\t")) problems.push(`${f}: contains tab characters (invalid YAML indentation)`);
    // Check that local composite action paths referenced by `uses: ./.github/...` exist on disk.
    for (const m of text.matchAll(/uses:\s+(\.\/\.github\/[^\s#]+)/g)) {
      const target = join(root, m[1]);
      if (!existsSync(target)) problems.push(`${f}: missing local action ${m[1]}`);
    }
  }
  return { files, problems };
}

async function main() {
  const argv = process.argv.slice(2);
  const quick = argv.includes("--quick");
  const workflowsOnly = argv.includes("--workflows-only");
  const totalStart = performance.now();

  const home = process.env.HOME ?? "";
  const extraPath = [join(home, ".cargo/bin"), "/opt/homebrew/bin"].filter(existsSync);
  const env = { ...process.env, PATH: [...extraPath, process.env.PATH ?? ""].join(":"), NO_COLOR: "1" };

  // 1. Validate GitHub workflow files (plus Python PyYAML parse if available)
  const wfStart = performance.now();
  const { files, problems } = validateWorkflows(ROOT);
  const pyCheck = await runStep(
    "yaml-parse",
    "python3",
    [
      "-c",
      `import glob, sys
try:
    import yaml
except ImportError:
    sys.exit(0)
for p in sorted(glob.glob('.github/workflows/*.yml')):
    yaml.safe_load(open(p))
`,
    ],
    { env },
  );
  if (!pyCheck.ok) problems.push(`yaml parse failed: ${pyCheck.output.trim()}`);
  const relTest = await runStep("release-workflow.test", process.execPath, ["--test", "tools/release-workflow.test.mjs"], { env });
  if (!relTest.ok) problems.push(`release-workflow.test.mjs failed:\n${relTest.output.trim()}`);

  const wfMs = performance.now() - wfStart;
  if (problems.length) {
    console.error(`✗ workflows failed (${formatDuration(wfMs)})`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`  workflows  ok (${files.join(", ")})`.padEnd(64) + formatDuration(wfMs).padStart(7));
  if (workflowsOnly) {
    console.log(`✓ CI workflow checks passed in ${formatDuration(performance.now() - totalStart)}`);
    return;
  }

  // 2. Run parallel CI checks (mirrors the parallel `js`, `rust`, and `desktop` jobs in ci.yml)
  const tasks = [
    runStep("check-case", process.execPath, ["tools/check-case.mjs"], { env }),
    runStep("chromium-age", process.execPath, ["tools/chromium-pack.mjs", "check"], { env }),
    runStep("look-adopt", process.execPath, ["tools/check-look-adoption.mjs", "--structure"], { env }),
    runStep("build-tests", process.execPath, ["--test", "tools/build.test.mjs"], { env }),
    runStep("build-js", process.execPath, ["tools/build-js.mjs", "--quiet"], { env }),
    runStep("desktop-check", "cargo", ["check", "-p", "mini-desktop", "--lib", "--tests", "--locked"], { env }),
  ];
  if (!quick) {
    tasks.push(
      runStep("typecheck", "pnpm", ["typecheck"], { env }),
      runStep("desktop-test", "cargo", ["test", "-p", "mini-desktop", "--lib", "--locked"], { env }),
    );
  }

  const results = await Promise.all(tasks);
  let failed = 0;
  for (const r of results) {
    const badge = r.ok ? "ok" : "FAIL";
    console.log(`  ${r.name.padEnd(13)} ${badge}`.padEnd(64) + formatDuration(r.ms).padStart(7));
    if (!r.ok) {
      failed++;
      const lines = r.output.trim().split("\n").slice(-20).join("\n");
      if (lines) console.error(lines.replace(/^/gm, "    | "));
    }
  }

  const total = formatDuration(performance.now() - totalStart);
  if (failed > 0) {
    console.error(`✗ Local CI failed (${failed} step(s)) in ${total}`);
    process.exit(1);
  }
  console.log(`✓ Local CI passed (${results.length + 1} checks) in ${total}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
