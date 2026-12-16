import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// macOS MM:SS.xx, procps [days-]HH:MM:SS. Never read command lines or tokens.
export function cpuSecs(time) {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(time);
  if (!match) throw new Error("Unexpected ps CPU time");
  const [, days = 0, hours = 0, minutes, seconds] = match;
  return days * 86400 + hours * 3600 + minutes * 60 + Number(seconds);
}

function pssKiB(pid) {
  if (process.platform !== "linux") return null;
  try {
    const data = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
    const match = /^Pss:\s+(\d+) kB$/m.exec(data);
    return match ? Number(match[1]) : null;
  } catch {
    return null; // Process ended or access denied. Never report a partial sum as the total.
  }
}

export function summarize(root, rows, readPss = pssKiB) {
  const children = new Map();
  let host;
  for (const line of rows.trim().split("\n")) {
    const [pid, parent, rss, time] = line.trim().split(/\s+/);
    const row = { pid: Number(pid), rss: Number(rss), cpu: cpuSecs(time) };
    if (row.pid === root) host = row;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  }
  if (!host) throw new Error("Mini exited during sampling");
  const tree = [host];
  for (const p of tree) tree.push(...(children.get(String(p.pid)) ?? []));
  const engine = tree.slice(1);
  const pss = tree.map(p => readPss(p.pid));
  const mib = kib => Math.round(kib / 1024);
  return {
    hostRssMB: mib(host.rss), hostCpuS: host.cpu,
    engineRssMB: mib(engine.reduce((sum, p) => sum + p.rss, 0)),
    engineCpuS: engine.reduce((sum, p) => sum + p.cpu, 0),
    engineProcs: engine.length,
    treePssMiB: pss.includes(null) ? null : mib(pss.reduce((a, b) => a + b, 0)),
  };
}

export function sample(pid, profile) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,time="], { encoding: "utf8" });
  const usage = summarize(pid, rows);
  const disk = execFileSync("du", ["-sk", profile], { encoding: "utf8" });
  return { ...usage, profileKiB: Number(disk.split(/\s+/)[0]) };
}
