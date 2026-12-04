import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

// ps's comm field is the executable path, not the command line or its arguments.
export function macTreeRss(output, rootPid) {
  const children = new Map();
  for (const line of output.split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/);
    if (!match) continue;
    const [, pid, ppid, rss, command] = match;
    const row = { pid: Number(pid), rss: Number(rss), command };
    const siblings = children.get(Number(ppid)) ?? [];
    siblings.push(row);
    children.set(Number(ppid), siblings);
  }
  let total = 0, rendererKb = 0, renderers = 0, chromeProcesses = 0, headlessShell = false;
  const walk = (pid) => {
    for (const row of children.get(pid) ?? []) {
      // "Google Chrome" and "Google Chrome for Testing" name their processes after themselves.
      if (/\/(?:Google Chrome(?: for Testing)?(?: Helper(?: \(.*?\))?)?|chrome-headless-shell|headless_shell)$/.test(row.command)) {
        chromeProcesses++;
        total += row.rss;
        if (/\/(?:chrome-headless-shell|headless_shell)$/.test(row.command)) headlessShell = true;
        if (/ Helper \([^)]*\bRenderer\)$/.test(row.command)) { renderers++; rendererKb += row.rss; }
      }
      walk(row.pid);
    }
  };
  walk(rootPid);
  if (!chromeProcesses) throw new Error("No Chrome processes found in the harness process tree");
  return { totalMB: Math.round(total / 1024), rendererMB: headlessShell ? null : Math.round(rendererKb / 1024), renderers: headlessShell ? null : renderers };
}

/** Sum Chrome process RSS in KiB; shared pages can be counted more than once. */
export function treeRss(pid) {
  if (process.platform === "darwin") {
    return macTreeRss(execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" }), pid);
  }
  if (process.platform !== "linux") return { unsupported: `Process-tree RSS is unsupported on ${process.platform}` };
  const kids = new Map();
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (!kids.has(ppid)) kids.set(ppid, []);
      kids.get(ppid).push(Number(d));
    } catch { /* gone */ }
  }
  let total = 0, renderers = 0, rendererKb = 0, chromeProcesses = 0;
  const walk = (p) => {
    try {
      const st = readFileSync(`/proc/${p}/status`, "utf8");
      const kb = Number(st.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0);
      const cmd = readFileSync(`/proc/${p}/cmdline`, "utf8");
      if (/chrom/i.test(cmd)) { total += kb; chromeProcesses++; }
      if (cmd.includes("--type=renderer")) { renderers++; rendererKb += kb; }
    } catch { /* gone */ }
    for (const k of kids.get(p) ?? []) walk(k);
  };
  walk(pid);
  if (!chromeProcesses) throw new Error("No Chrome processes found in the harness process tree");
  return { totalMB: Math.round(total / 1024), rendererMB: Math.round(rendererKb / 1024), renderers };
}
