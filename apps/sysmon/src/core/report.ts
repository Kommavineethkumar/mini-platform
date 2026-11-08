// The "Copy diagnostics" text. Written for a person pasting it into a support request, so it holds only what helps and nothing
// personal: versions, the operating system, counts and sizes, executable names of Mini's own processes, and Mini's own folder
// categories. Never an address, a path, a file name, a page title, a user or computer name, or a command line. Every word that
// came from outside this file goes through `safe()`, so even a surprising process name cannot carry any of that.
import type { MetricsSnapshot } from "./types";
import { appName, bytes, cpu as pct, duration, plural } from "./format";
import { groupName } from "./model";

/**
 * Keeps a label only when it is a plain name: letters, digits, spaces and . _ + - (and : between parts of an id). Anything that
 * looks like an address, a path, an e-mail, or contains other characters, is replaced. Cut to 48 characters.
 */
export function safe(text: unknown, fallback = "(hidden)"): string {
  const s = String(text ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!s) return fallback;
  if (/[\\/@~]|:\/\/|^[a-z]:/i.test(s)) return fallback;
  if (!/^[\p{L}\p{N} ._+:()#-]+$/u.test(s)) return fallback;
  return s.length > 48 ? `${s.slice(0, 47)}…` : s;
}

const ENGINE: Record<string, string> = { linux: "WebKitGTK", macos: "WKWebView (WebKit)", windows: "WebView2 (Chromium)" };

const row = (cells: string[], widths: number[]) => cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join("  ").trimEnd();
function table(head: string[], rows: string[][]): string[] {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  return [row(head, widths), ...rows.map((r) => row(r, widths))].map((l) => `  ${l}`);
}

export interface ReportInput { snapshot: MetricsSnapshot; appVersion: string; now: number }

export function buildReport({ snapshot: s, appVersion, now }: ReportInput): string {
  const h = s.host;
  const name = (g: { id: string; label: string; appId: string | null; kind: Parameters<typeof groupName>[0]["kind"] }) =>
    safe(groupName({ ...g, label: safe(g.label, "helper"), appId: g.appId === null ? null : safe(g.appId, "app") }, appName));
  const out: string[] = [];
  out.push(`Mini diagnostics (System Monitor ${safe(appVersion)})`);
  out.push(`Created ${new Date(now).toISOString().replace(/\.\d+Z$/, "Z")}`);
  out.push("");
  out.push("Versions");
  out.push(`  Mini ${safe(h.version)} (${safe(h.role)})`);
  out.push(`  Operating system: ${safe(h.os)} ${safe(h.arch)}${h.osVersion ? `, ${safe(h.osVersion)}` : ""}${h.kernel ? `, kernel ${safe(h.kernel)}` : ""}`);
  out.push(`  Built-in web engine: ${ENGINE[h.os] ?? "the system web view"}`);
  const engines = s.groups.filter((g) => g.kind === "engine").map((g) => safe(appName(g.appId ?? "")));
  out.push(`  Engine packs running: ${engines.length ? engines.join(", ") : "none"}`);
  out.push(`  ${plural(h.cores, "processor core")}, ${bytes(h.totalMemoryBytes)} of memory in this computer`);
  out.push(`  Mini has been running for ${duration(s.uptimeMs)}`);
  out.push("");
  out.push("Mini's own use (CPU: 100% is one core; memory is resident memory, shared pages are counted in each process)");
  out.push(`  Total: ${pct(s.totals.cpu)} CPU, ${bytes(s.totals.rssBytes)} memory, ${plural(s.totals.processes, "process", "processes")}`);
  out.push("");
  out.push(...table(["Group", "Processes", "CPU", "Memory"], s.groups.map((g) => [name(g), String(g.processes), pct(g.cpu), bytes(g.rssBytes)])));
  out.push("");
  out.push("Processes");
  out.push(...table(
    ["Group", "Process", "Role", "CPU", "Memory"],
    s.groups.flatMap((g) => g.procs.map((p) => [name(g), safe(p.name, "process"), safe(p.role, "-"), pct(p.cpu), bytes(p.rssBytes)])),
  ));
  out.push("");
  out.push(`Disk (Mini's own folders${s.disk.partial ? ", counted partly" : ""})`);
  if (!s.disk.scannedAt) out.push("  Not measured yet.");
  else {
    out.push(...table(["Folder", "Size", "Files"], [...s.disk.categories.map((c) => [safe(c.label), bytes(c.bytes), String(c.files)]), ["Total", bytes(s.disk.totalBytes), String(s.disk.categories.reduce((n, c) => n + c.files, 0))]]));
    const clearable = s.disk.categories.find((c) => c.clearable);
    if (clearable) out.push(`  Caches Mini can clear: ${bytes(clearable.clearableBytes)}`);
  }
  out.push("");
  out.push("Health");
  const k = s.health;
  out.push(`  Event loop lag: ${k.eventLoopLagMs} ms now, ${k.eventLoopLagMaxMs} ms worst of the last samples`);
  out.push(`  Open connections: ${k.websockets.events} events, ${k.websockets.terminals} terminals, ${k.websockets.helpers} helpers`);
  out.push(`  Requests being served: ${k.inflightRequests}; waiting for your decision: ${k.pendingApprovals}`);
  for (const n of s.notes) out.push(`  Note: ${safe(n, "")}`);
  out.push("");
  out.push("This report holds no addresses, file names, page titles or personal data. It describes Mini only.");
  return out.join("\n");
}
