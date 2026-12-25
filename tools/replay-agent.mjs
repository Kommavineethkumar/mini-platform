#!/usr/bin/env node
// Runs a saved agent run again, offline, through the agent as it is in this checkout.
//
//   In Mini: See steps under a reply, Technical details, Save for replay…
//   pnpm replay:agent mini-run.json                 each step, then and now, and where the two part
//   pnpm replay:agent mini-run.json --requests DIR  also writes what the model would be sent at every turn, one file each
//   pnpm replay:agent mini-run.json --json          the same report as JSON
//   pnpm replay:agent mini-run.json --keep NAME --why "It said done and nothing was sent"
//                                                   keeps it as a test that expects what the agent does with it now
//        --told "words"  --not-told "words"         and words the model has to be told, or may not be (each more than once)
//        --hide "words"                             takes these words out as well, wherever they stand (more than once)
//
// The model's answers and the results of every step come from the file. No model is called, no key is needed, and nothing is
// sent, written or opened again. Exits with 1 when the replay parts from the saved run, and with 2 when it could not start.
// What it proves and what it leaves out: docs/design/agent-run-history.md.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AGENT = join(ROOT, "apps/agent");
/** Where kept runs are; a test of this tool keeps its own elsewhere. */
const SAVED = process.env.REPLAY_SAVED_RUNS ?? join(AGENT, "test/saved-runs/runs");

/** The loop and the replay as one module for Node. */
async function load(dir) {
  const req = createRequire(join(AGENT, "package.json"));
  const esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");
  const outfile = join(dir, "replay.mjs");
  await esbuild.build({
    stdin: { contents: 'export { replayRun } from "./test/harness-eval/replay-run"; export { readSaved, differs, kept, peoplesWords } from "./test/saved-runs/saved-run";', resolveDir: AGENT, loader: "ts" },
    outfile, bundle: true, platform: "node", format: "esm", logLevel: "error", loader: { ".md": "text", ".css": "empty", ".svg": "text" },
    define: { "import.meta.env": "{}" },
  });
  return import(pathToFileURL(outfile).href);
}

const k = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const ended = (e) => [e.status, e.reason].filter(Boolean).join(", ");

export function report(r, hidden = 0) {
  const wide = Math.min(44, Math.max(4, ...r.steps.map((s) => s.title.length)));
  const lines = [`Replayed “${r.title}” offline: ${r.modelCalls} model answers and ${r.steps.length} step${r.steps.length === 1 ? "" : "s"} from the file. Nothing was sent, written or paid for.`, ""];
  for (const s of r.steps) lines.push(`${s.same ? " " : "≠"} ${String(s.n).padStart(3)}  ${s.title.slice(0, wide).padEnd(wide)}  ${s.same ? s.now : `was: ${s.was}, now: ${s.now}`}${s.why ? `\n        ${s.why.split("\n")[0].slice(0, 200)}` : ""}`);
  const most = r.calls.reduce((a, c) => (c.tokens > (a?.tokens ?? 0) ? c : a), undefined);
  lines.push("", `Ended: ${ended(r.now)}${ended(r.now) === ended(r.was) ? ", as before" : ` (before: ${ended(r.was)})`}${r.now.error ? `. ${r.now.error}` : ""}`);
  if (most) lines.push(`Largest request now: turn ${most.n}, about ${k(most.tokens)} tokens${most.recordedTokens ? ` (${k(most.recordedTokens)} were counted then, with what the file leaves out)` : ""}`);
  if (r.unused) lines.push(`${r.unused} model answers in the file were never asked for: the run ended sooner.`);
  if (r.extra) lines.push(`The agent asked the model ${r.extra} more time${r.extra === 1 ? "" : "s"} than the file has answers for.`);
  if (r.unknown.length) lines.push(`Refused, because the file has no result for them: ${[...new Set(r.unknown)].join(", ")}`);
  if (r.gaps.length) lines.push("", "The file does not hold everything:", ...r.gaps.map((g) => `  - ${g}${hidden && g.startsWith("Passwords") ? ` (${hidden})` : ""}`));
  lines.push("", r.same ? "Same steps, same ending." : "Not the same. A change in the agent since, or something the file leaves out.");
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fail = (words) => { console.error(words); process.exit(2); };
  let args;
  try { args = parseArgs({ allowPositionals: true, options: { requests: { type: "string" }, json: { type: "boolean" }, keep: { type: "string" }, why: { type: "string" }, told: { type: "string", multiple: true }, "not-told": { type: "string", multiple: true }, hide: { type: "string", multiple: true } } }); } catch (e) { fail(e.message); }
  const [file] = args.positionals;
  if (!file) fail("Which saved run? pnpm replay:agent mini-run.json");
  const { keep, why, told, hide } = args.values, notTold = args.values["not-told"];
  if (keep !== undefined && !/^[a-z0-9][a-z0-9-]{2,60}$/.test(keep)) fail("--keep takes a short name in small letters, like nothing-was-sent");
  if (keep === undefined && (why ?? told ?? notTold ?? hide) !== undefined) fail("--why, --told, --not-told and --hide go with --keep NAME");
  // pnpm runs this at the repository root; a path is meant from where the person stands.
  const from = (p) => resolve(process.env.INIT_CWD ?? process.cwd(), p);
  let value;
  try { value = JSON.parse(readFileSync(from(file), "utf8")); } catch (e) { fail(`Could not read ${file}: ${e.message}`); }
  // Offline, whatever the agent does from here on.
  globalThis.fetch = () => { throw new Error("A replay must not use the network"); };
  const dir = mkdtempSync(join(tmpdir(), "mini-replay-"));
  try {
    const { replayRun, readSaved, differs, kept, peoplesWords } = await load(dir);
    const read = readSaved(value);
    if (read.error) fail(read.error);
    const r = await replayRun(read.run);
    if (args.values.requests) {
      const to = from(args.values.requests);
      mkdirSync(to, { recursive: true });
      for (const c of r.calls) writeFileSync(join(to, `turn-${String(c.n).padStart(3, "0")}.json`), JSON.stringify(c.request, null, 2));
      console.error(`${r.calls.length} requests written to ${to}`);
    }
    const { calls, run: _run, ...short } = r;
    console.log(args.values.json ? JSON.stringify({ ...short, calls: calls.map(({ request: _r, ...c }) => c) }, null, 2) : report(r, read.run.hidden));
    const say = args.values.json ? console.error : console.log;
    if (keep !== undefined) {
      const to = join(SAVED, `${keep}.json`), had = read.kept;
      if (!why?.trim() && !had?.why) fail("Say why it is worth keeping: --why \"It said done and nothing was sent\"");
      if (existsSync(to) && !had) fail(`There is a saved run called ${keep} already. Give this one another name, or keep that one again: pnpm replay:agent ${relative(ROOT, to)} --keep ${keep}`);
      const test = kept(read.run, r, { why, told, notTold, hide }, had);
      const never = differs(test.expected, r);
      if (never.length) fail(`Not kept: it does not do what you ask of it.\n${never.map((l) => `  ${l}`).join("\n")}`);
      // What it expects has to hold for the file as it is written, with everything taken out.
      const off = differs(test.expected, await replayRun(test.run));
      if (off.length) fail(`Not kept: with the private details taken out it does not come out the same.\n${off.map((l) => `  ${l}`).join("\n")}`);
      mkdirSync(SAVED, { recursive: true });
      const text = `${JSON.stringify(test, null, 1)}\n`;
      writeFileSync(to, text);
      say(["", `Kept as ${relative(ROOT, to)} (${Math.ceil(text.length / 1024)} KB). It passes now, and fails when the agent does something else with it.`,
        "It goes into the repository. Read it first: names and private matters are still in it. People wrote:", ...peoplesWords(test.run).slice(0, 12).map((w) => `  “${w.length > 200 ? `${w.slice(0, 200)}…` : w}”`),
        "Take words out with --hide \"words\". Run it with: pnpm -C apps/agent exec vitest run test/saved-runs"].join("\n"));
    } else if (read.kept) {
      const off = differs(read.kept.expected, r);
      say(off.length ? `\nKept as a test (${read.kept.why}), and it no longer passes:\n${off.map((l) => `  ${l}`).join("\n")}` : `\nKept as a test (${read.kept.why}), and it passes.`);
      process.exitCode = off.length ? 1 : 0;
    }
    if (keep === undefined && !read.kept) process.exitCode = r.same ? 0 : 1;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
