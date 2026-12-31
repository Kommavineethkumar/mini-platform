#!/usr/bin/env node
// Is the agent getting better? One command, offline, under a minute:
//
//   pnpm eval:agent                      the task score against the kept one, plus the memory and harness evals
//   pnpm eval:agent --against main       the same tasks on another version of the code too, side by side
//   pnpm eval:agent --update             keep the new score (commit apps/agent/test/harness-eval/tasks/baseline.json and jobs/*.score.json)
//   pnpm eval:agent --update trips       keep only the score of the jobs in tasks/jobs/trips.ts (tasks: only of tasks.ts)
//   pnpm eval:agent --live               a real model does the tasks. It costs money: see what it asks for first
//
// What the score proves and what it does not: apps/agent/test/harness-eval/README.md, "Task score".
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AGENT = "apps/agent";
const TASKS = `${AGENT}/test/harness-eval/tasks`;
const BASELINE = join(ROOT, TASKS, "baseline.json");
/** Jobs across apps keep their score beside them, one file each, so that two people who add jobs do not change the same file. */
const JOBS = join(ROOT, TASKS, "jobs");
const OUT = join(ROOT, "tmp/agent-evals");
/** The offline evals that go with the score. The live-gating tests start nine child runs and check no agent behaviour, so `pnpm test` has them. */
const ALONGSIDE = [
  ["Memory eval", ["test/memory-eval"]],
  ["Harness eval", ["test/harness-eval/harness-eval.test.ts", "test/harness-eval/not-exercised.test.ts"]],
  ["Long work", ["test/harness-eval/long-work.test.ts"]],
  ["A whole day", ["test/harness-eval/day/day.test.ts", "test/harness-eval/day/back-and-forth.test.ts"]],
];

const sum = (tasks, of) => tasks.reduce((n, t) => n + t[of], 0);
const usd = (n) => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const change = (now, was) => (was ? `${now >= was ? "+" : "-"}${Math.abs(((now - was) / was) * 100).toFixed(1)}%` : "new");

/** The part of a score that is kept: enough to say which task changed and by how much. */
export function kept(score) {
  const { tasks } = score;
  return {
    passed: tasks.filter((t) => t.passed).length,
    modelCalls: sum(tasks, "modelCalls"),
    toolCalls: sum(tasks, "toolCalls"),
    usd: Number(sum(tasks, "usd").toFixed(4)),
    failed: sum(tasks, "failed"),
    repeated: sum(tasks, "repeated"),
    tasks: Object.fromEntries(tasks.map((t) => [t.id, { passed: t.passed, modelCalls: t.modelCalls, toolCalls: t.toolCalls, usd: Number(t.usd.toFixed(4)) }])),
  };
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const jobScores = () => readdirSync(JOBS).filter((f) => f.endsWith(".score.json")).map((f) => join(JOBS, f));

/** The kept score as one: `baseline.json` for tasks.ts, and a file for each file of jobs. */
export function keptScore(files = [BASELINE, ...jobScores()].map(readJson)) {
  const tasks = Object.assign({}, ...files.map((f) => f.tasks)), all = Object.values(tasks);
  return { passed: all.filter((t) => t.passed).length, modelCalls: sum(all, "modelCalls"), toolCalls: sum(all, "toolCalls"), usd: Number(sum(all, "usd").toFixed(4)), tasks };
}

/** Below this change in cost, and with the same steps, a task keeps the line it had: a kept score that moves in every change conflicts in every merge. */
const SAME = 0.03;
/** The new lines of a kept score, with the old line of every task that did about the same. */
export function lines(now, was = {}) {
  const same = (a, b) => b && a.passed === b.passed && a.modelCalls === b.modelCalls && a.toolCalls === b.toolCalls && Math.abs(a.usd - b.usd) <= b.usd * SAME;
  const rows = Object.entries(now).map(([id, t]) => `    ${JSON.stringify(id)}: ${JSON.stringify(same(t, was[id]) ? was[id] : t).replaceAll(":", ": ").replaceAll(",", ", ").replace("{", "{ ").replace("}", " }")}`);
  return `{\n  "tasks": {\n${rows.join(",\n")}\n  }\n}\n`;
}

/** Writes the kept scores, all of them or only those named, and returns the files. */
function keep(tasks, only) {
  const files = new Map([["tasks", BASELINE], ...tasks.filter((t) => t.file).map((t) => [t.file, join(JOBS, `${t.file}.score.json`)])]);
  const unknown = only.filter((n) => !files.has(n));
  if (unknown.length) throw new Error(`There is no ${unknown.join(", ")}. There are ${[...files.keys()].join(", ")}.`);
  const written = [...files].filter(([name]) => !only.length || only.includes(name));
  // A file in the middle of a merge cannot be read, and is written anew.
  const before = (file) => { try { return readJson(file).tasks; } catch { return {}; } };
  for (const [name, file] of written) writeFileSync(file, lines(kept({ tasks: tasks.filter((t) => (t.file ?? "tasks") === name) }).tasks, before(file)));
  return written.map(([, file]) => file);
}

/** What got worse from `was` to `now`, in words. Empty when nothing did. */
export function worse(now, was) {
  const out = [];
  for (const [id, before] of Object.entries(was.tasks)) {
    const after = now.tasks[id];
    if (!after) out.push(`“${id}” is gone`);
    else if (before.passed && !after.passed) out.push(`“${id}” no longer passes`);
  }
  // Compared over the tasks both pass: a new task, or one that now gets to its end, is not a rise.
  const both = Object.keys(was.tasks).filter((id) => was.tasks[id].passed && now.tasks[id]?.passed);
  const of = (score, key) => both.reduce((n, id) => n + score.tasks[id][key], 0);
  if (of(now, "modelCalls") > of(was, "modelCalls") * 1.05) out.push(`model calls rose from ${of(was, "modelCalls")} to ${of(now, "modelCalls")}`);
  if (of(now, "usd") > of(was, "usd") * 1.05) out.push(`cost rose from ${usd(of(was, "usd"))} to ${usd(of(now, "usd"))}`);
  return out;
}

export function render(score, was, wasName) {
  const { tasks } = score, now = kept(score), lines = [];
  lines.push(`**${now.passed} of ${tasks.length} tasks passed**, ${now.modelCalls} model calls, ${now.toolCalls} tool calls, ${usd(now.usd)}.`);
  if (was) lines.push(`${wasName}: ${was.passed} of ${Object.keys(was.tasks).length} passed, ${was.modelCalls} model calls (${change(now.modelCalls, was.modelCalls)}), ${was.toolCalls} tool calls (${change(now.toolCalls, was.toolCalls)}), ${usd(was.usd)} (${change(now.usd, was.usd)}).`);
  if (Number.isFinite(now.failed)) lines.push(`${now.failed} steps failed${Number.isFinite(was?.failed) ? ` (was ${was.failed})` : ""}, ${now.repeated} were made again unchanged after they had${Number.isFinite(was?.repeated) ? ` (was ${was.repeated})` : ""}.`);
  lines.push("", "| Task | Result | Model calls | Tool calls | Cost | Change in cost |", "| --- | --- | ---: | ---: | ---: | ---: |");
  let group = "";
  for (const t of tasks) {
    if (t.group !== group) { group = t.group; lines.push(`| **${group}** | | | | | |`); }
    const before = was?.tasks[t.id];
    const calls = before && before.modelCalls !== t.modelCalls ? `${t.modelCalls} (was ${before.modelCalls})` : `${t.modelCalls}`;
    lines.push(`| ${t.id} | ${t.passed ? "pass" : t.open ? "not yet" : "FAIL"} | ${calls} | ${t.toolCalls} | ${usd(t.usd)} | ${before ? change(t.usd, before.usd) : was ? "new" : ""} |`);
  }
  const missed = tasks.filter((t) => !t.passed);
  if (missed.length) {
    lines.push("", "Not passed:");
    for (const t of missed) lines.push(`- **${t.id}**: ${t.open ?? t.missed.map((c) => `${c.name}${c.saw ? `, but: ${String(c.saw).replace(/\s+/g, " ").slice(0, 200)}` : ""}`).join("; ")}`);
  }
  return lines.join("\n");
}

function vitest(root, files, env = {}) {
  const cwd = join(root, AGENT);
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(ROOT, AGENT, "node_modules/vitest/vitest.mjs"), "run", ...files], { cwd, env: { ...process.env, NO_COLOR: "1", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    child.on("error", (e) => done({ ok: false, output: String(e) }));
    child.on("close", (code) => done({ ok: code === 0, output }));
  });
}

async function score(root, name) {
  const files = [join(OUT, `${name}.json`), join(OUT, `${name}-jobs.json`)];
  for (const f of files) rmSync(f, { force: true });
  const runs = await Promise.all([
    vitest(root, ["test/harness-eval/tasks/tasks.test.ts"], { TASK_SCORE_PATH: files[0] }),
    vitest(root, ["test/harness-eval/tasks/jobs.test.ts"], { JOB_SCORE_PATH: files[1] }),
  ]);
  for (const [i, f] of files.entries()) if (!existsSync(f)) throw new Error(`The ${i ? "jobs across apps" : "tasks"} did not run:\n${runs[i].output.slice(-4000)}`);
  return { score: { tasks: files.flatMap((f) => readJson(f).tasks) } };
}

/** Where packages are installed here. The jobs across apps run the apps' own code, so each app needs its packages too. */
const installed = () => ["", ...["apps", "packages", "sdk", "ui"].flatMap((top) => (existsSync(join(ROOT, top)) ? readdirSync(join(ROOT, top)).map((d) => join(top, d)) : []))].filter((at) => existsSync(join(ROOT, at, "node_modules")));

/** The agent and apps of another commit, with today's tasks. Shared packages (@mini/*) stay the ones installed here. */
async function scoreOf(ref) {
  const git = (...args) => spawnSync("git", ["-C", ROOT, ...args], { encoding: "utf8" });
  const commit = git("rev-parse", "--verify", `${ref}^{commit}`).stdout.trim();
  if (!commit) throw new Error(`There is no commit called ${ref}.`);
  const dir = mkdtempSync(join(tmpdir(), "mini-eval-agent-"));
  const tree = join(dir, "mini");
  try {
    const added = git("worktree", "add", "--detach", tree, commit);
    if (added.status !== 0) throw new Error(added.stderr);
    for (const at of installed()) if (existsSync(join(tree, at)) && !existsSync(join(tree, at, "node_modules"))) symlinkSync(join(ROOT, at, "node_modules"), join(tree, at, "node_modules"), "junction");
    rmSync(join(tree, TASKS), { recursive: true, force: true });
    cpSync(join(ROOT, TASKS), join(tree, TASKS), { recursive: true });
    cpSync(join(ROOT, AGENT, "test/harness-eval/cost-model.ts"), join(tree, AGENT, "test/harness-eval/cost-model.ts"));
    return { name: `${ref} (${commit.slice(0, 9)})`, ...(await score(tree, "against")) };
  } finally {
    // Unlinked first, so that removing the folder can never reach the installed packages behind the links.
    for (const at of installed()) rmSync(join(tree, at, "node_modules"), { force: true });
    git("worktree", "remove", "--force", tree);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function live() {
  const last = existsSync(BASELINE) ? keptScore() : undefined;
  const need = [
    ["HARNESS_EVAL_LIVE", process.env.HARNESS_EVAL_LIVE === "1", "1, to say you want to spend money"],
    ["HARNESS_EVAL_BACKEND", /^(anthropic|codex|ollama)$/.test(process.env.HARNESS_EVAL_BACKEND ?? ""), "anthropic (with ANTHROPIC_API_KEY) codex (with its CLI signed in) or ollama (with HARNESS_EVAL_OLLAMA_URL)"],
    ["HARNESS_EVAL_BUDGET_TOKENS", /^[1-9]\d*$/.test(process.env.HARNESS_EVAL_BUDGET_TOKENS ?? ""), "the most tokens the whole run may use"],
    ...(process.env.HARNESS_EVAL_BACKEND === "anthropic" ? [["ANTHROPIC_API_KEY", !!process.env.ANTHROPIC_API_KEY, "your key"]] : []),
    ...(process.env.HARNESS_EVAL_BACKEND === "ollama" ? [["HARNESS_EVAL_OLLAMA_URL", !!process.env.HARNESS_EVAL_OLLAMA_URL, "the address of your Ollama host"]] : []),
  ].filter(([, ok]) => !ok);
  if (need.length) {
    console.log(`A live run sends the tasks to a real model and costs money. Nothing was sent.\n\nTo start one, set:\n${need.map(([name, , what]) => `  ${name}=${what}`).join("\n")}`);
    console.log("\nOnce through takes roughly 4 million input tokens, sent without a cache. HARNESS_EVAL_ONLY=\"add to a list,Safety\" runs a few tasks or a group, HARNESS_EVAL_REPEAT=3 runs each three times, and no task starts once the budget is used up.");
    if (last) console.log(`The offline score is ${last.passed} of ${Object.keys(last.tasks).length}.`);
    return 2;
  }
  const file = join(OUT, "tasks-live.json");
  rmSync(file, { force: true });
  const run = await vitest(ROOT, ["test/harness-eval/tasks/live.test.ts"], { TASK_SCORE_PATH: file });
  if (!existsSync(file)) { console.log(run.output); return 1; }
  const got = JSON.parse(readFileSync(file, "utf8")), l = got.live;
  const text = `# Agent task score, real model\n\n${l.backend} ${l.model}, each task ${l.repeat} time(s). ${l.spent.toLocaleString("en-US")} of ${l.budget.toLocaleString("en-US")} tokens used.${l.skipped.length ? ` Not run, for the budget: ${l.skipped.join(", ")}.` : ""}\n\n${render(got)}\n`;
  writeFileSync(join(OUT, "tasks-live.md"), text);
  console.log(text);
  return run.ok ? 0 : 1;
}

async function main(args) {
  mkdirSync(OUT, { recursive: true });
  if (args.includes("--live")) return live();
  const at = args.indexOf("--against"), ref = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && (!ref || ref.startsWith("--"))) throw new Error("Say what to compare with, such as --against origin/main.");
  const started = performance.now();
  const [mine, other, ...rest] = await Promise.all([score(ROOT, "tasks"), ref ? scoreOf(ref) : undefined, ...ALONGSIDE.map(async ([name, files]) => ({ name, ...(await vitest(ROOT, files)) }))]);
  const now = kept(mine.score);
  const update = args.includes("--update"), was = other ? kept(other.score) : update ? undefined : keptScore();
  const text = `# Agent task score\n\n${render(mine.score, was, other?.name ?? "Kept score")}\n`;
  writeFileSync(join(OUT, "tasks.md"), text);
  console.log(text);
  for (const r of rest) console.log(`${r.ok ? "✓" : "✗"} ${r.name}: ${/Tests\s+(.+)/.exec(r.output)?.[1] ?? "did not run"}`);
  const bad = [...(was ? worse(now, was) : []), ...rest.filter((r) => !r.ok).map((r) => `${r.name} fails:\n${r.output.slice(-3000)}`)];
  if (update) {
    const files = keep(mine.score.tasks, args.slice(args.indexOf("--update") + 1).filter((a) => !a.startsWith("--") && a !== ref));
    console.log(`\nKept: ${now.passed} of ${mine.score.tasks.length} pass. Commit these with the change that moved them, and say why:\n${files.map((f) => `- ${relative(ROOT, f)}`).join("\n")}`);
    return rest.every((r) => r.ok) ? 0 : 1;
  }
  const broken = mine.score.tasks.filter((t) => !t.passed && !t.open && !bad.some((b) => b.includes(`“${t.id}”`)));
  for (const t of broken) bad.push(`“${t.id}” does not pass`);
  for (const t of mine.score.tasks) if (t.passed && t.open) bad.push(`“${t.id}” passes now: take its \`open\` line away and run with --update`);
  console.log(bad.length ? `\nWorse than ${other?.name ?? "the kept score"}:\n${bad.map((b) => `- ${b}`).join("\n")}` : `\nNothing got worse. ${((performance.now() - started) / 1000).toFixed(0)} seconds.`);
  return bad.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
}
