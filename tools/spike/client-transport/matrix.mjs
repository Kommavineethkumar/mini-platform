// SPIKE ONLY. Runs the scripted session for every transport over every simulated link, one at a time,
// and writes one JSON per run plus a one-line summary each. Nothing leaves this machine.
//
//   node tools/spike/client-transport/matrix.mjs --binary PATH --out DIR [--reps 2] [--idle-ms 20000]
//        [--transports direct,proxy,split] [--links lan,home,poor]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const binary = arg("binary"), out = arg("out");
if (!binary || !out) { console.error("--binary and --out are required"); process.exit(2); }
const reps = Number(arg("reps", "2")), idleMs = arg("idle-ms", "20000");
const transports = arg("transports", "direct,proxy,split").split(","), links = arg("links", "lan,home,poor").split(",");
mkdirSync(out, { recursive: true });

const runOne = (transport, link, rep) => new Promise((resolve) => {
  const file = join(out, `${transport}-${link}-${rep}.json`);
  const child = spawn(process.execPath, [join(here, "run.mjs"), "--binary", binary, "--transport", transport, "--link", link, "--idle-ms", idleMs, "--out", file], { stdio: "ignore" });
  const timer = setTimeout(() => child.kill("SIGKILL"), 15 * 60 * 1000);
  child.on("exit", (code) => { clearTimeout(timer); resolve({ file, code }); });
});

let failed = 0;
// Reps are the outer loop so a slow drift in the machine's load spreads over every cell instead of one.
for (let rep = 1; rep <= reps; rep++) for (const link of links) for (const transport of transports) {
  const { file, code } = await runOne(transport, link, rep);
  let line = `exit ${code}, no result file`;
  if (existsSync(file)) {
    const r = JSON.parse(readFileSync(file, "utf8")), p = r.phases ?? {};
    const failures = Object.entries(p).filter(([, v]) => v?.failed).map(([k]) => k);
    line = `exit ${code} up ${r.total?.upBytes} down ${r.total?.downBytes} conns ${r.total?.conns} cold ${p.coldShell?.ms} echo ${p.terminalKeys?.echoMs?.median} first ${p.agentReply?.firstTextMs}`
      + (failures.length ? ` FAILED ${failures.join(",")}` : "");
    if (failures.length || code !== 0) failed++;
  } else failed++;
  console.log(`${transport} ${link} #${rep}: ${line}`);
}
console.log(`done, ${failed} run(s) with a failure`);
process.exit(failed ? 1 : 0);
