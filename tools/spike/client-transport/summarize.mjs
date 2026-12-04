// SPIKE ONLY. Reads the matrix's per-run JSON files and prints one table per link, averaging the reps.
//
//   node tools/spike/client-transport/summarize.mjs DIR
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) { console.error("usage: summarize.mjs DIR"); process.exit(2); }

const cells = new Map();
for (const name of readdirSync(dir).filter((f) => /^[a-z]+-[a-z]+-\d+\.json$/.test(f)).sort()) {
  const [transport, link] = name.split("-");
  const r = JSON.parse(readFileSync(join(dir, name), "utf8"));
  const key = `${link} ${transport}`;
  if (!cells.has(key)) cells.set(key, []);
  cells.get(key).push(r);
}

const kb = (n) => (n / 1024).toFixed(0);
const rows = [
  ["First load of the shell, ms", (p) => p.coldShell?.ms],
  ["Open four apps, ms", (p) => Object.entries(p).filter(([k]) => k.startsWith("open:")).reduce((a, [, v]) => a + (v?.ms ?? NaN), 0)],
  ["Terminal key echo, median ms", (p) => p.terminalKeys?.echoMs?.median],
  ["Terminal key echo, p95 ms", (p) => p.terminalKeys?.echoMs?.p95],
  ["Terminal 60 KB burst, ms", (p) => p.terminalBurst?.ms],
  ["Agent reply, first text ms", (p) => p.agentReply?.firstTextMs],
  ["Agent reply, last text ms", (p) => p.agentReply?.lastTextMs],
  ["Reload of the shell, ms", (p) => p.warmShell?.ms],
  ["Reachable after a drop, ms", (p) => p.dropRestore?.reachableMs],
  ["Terminal usable after reload, ms", (p) => p.dropRestore?.terminalAfterReloadMs],
  ["Terminal back by itself after a drop, ms", (p) => p.dropRestore?.terminalBackMs],
  ["Idle bytes per minute (up+down)", (p) => p.idle ? ((p.idle.upBytes + p.idle.downBytes) * 60000) / p.idle.idleMs : undefined],
  ["Whole session, KB up", (_p, r) => r.total?.upBytes, kb],
  ["Whole session, KB down", (_p, r) => r.total?.downBytes, kb],
  ["Connections opened", (_p, r) => r.total?.conns],
  ["Most connections open at once", (_p, r) => r.total?.peakOpen],
];

const links = [...new Set([...cells.keys()].map((k) => k.split(" ")[0]))];
// built = the shipped transport (real.mjs), measured after the build beside the spike's prototypes.
const order = ["direct", "proxy", "split", "combo", "built"];
for (const link of ["lan", "home", "poor"].filter((l) => links.includes(l))) {
  const present = order.filter((t) => cells.has(`${link} ${t}`));
  console.log(`\n### ${link}  (${present.map((t) => `${t}: ${cells.get(`${link} ${t}`).length} run(s)`).join(", ")})\n`);
  console.log(`| Measure | ${present.join(" | ")} |`);
  console.log(`|---|${present.map(() => "---:").join("|")}|`);
  for (const [label, pick, fmt = (n) => n.toFixed(0)] of rows) {
    const cols = present.map((t) => {
      const vals = cells.get(`${link} ${t}`).map((r) => pick(r.phases ?? {}, r)).filter((v) => Number.isFinite(v));
      if (!vals.length) return "n/a";
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const spread = vals.length > 1 ? ` (${fmt(Math.min(...vals))} to ${fmt(Math.max(...vals))})` : "";
      return fmt(mean) + spread;
    });
    console.log(`| ${label} | ${cols.join(" | ")} |`);
  }
  for (const t of present) {
    const bad = cells.get(`${link} ${t}`).flatMap((r, i) => Object.entries(r.phases ?? {}).filter(([, v]) => v?.failed).map(([k]) => `run ${i + 1}: ${k}`));
    if (bad.length) console.log(`\nFailed steps, ${t}: ${bad.join("; ")}`);
  }
}
