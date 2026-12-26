// Settings › Diagnostics, the in-page Host and Shell summary and its "Copy diagnostics" text (flow SET-29). Pure: the page
// gathers what the shell already holds (the host's status, the installed apps, the frames this window runs, the appearance
// settings) and this module turns it into a few lines. Written for a person pasting it into a support request: versions,
// counts, states and settings flags only. Never a path, an address, a profile, workspace, account or computer name, a page
// title or anything typed. Every word that came from outside goes through `plain()`.
import type { HostStatus } from "../../api/client";

export interface DiagnosticsInput {
  status: Pick<HostStatus, "version" | "role" | "uptimeMs" | "relaySession" | "portals" | "api" | "dev"> | null;
  /** Installed apps: id, version and whether each is on. */
  apps: readonly { id: string; version?: string; enabled?: boolean; source?: string }[];
  /** Panes on screen in this window, app frames it runs, and the JS heap in bytes when the engine says (Chromium only). */
  shell: { panes: number; frames: number; heapBytes?: number; engine: string; platform: string };
  /** Settings flags as their plain values ("system", "full", "larger"). */
  settings: Record<string, string>;
}
export interface SummaryLine { label: string; value: string }
export interface DiagnosticsSummary { host: SummaryLine[]; shell: SummaryLine[] }

/**
 * Keeps a word only when it is a plain name or version: letters, digits, spaces and . _ + - ( ) : #. Anything that looks like
 * an address, a path or an e-mail is replaced. Cut to 48 characters. (The same rule as System Monitor's report.)
 */
export function plain(text: unknown, fallback = "(hidden)"): string {
  const s = [...String(text ?? "")].filter((c) => { const n = c.charCodeAt(0); return n > 0x1f && n !== 0x7f; }).join("").trim();
  if (!s) return fallback;
  if (/[\\/@~]|:\/\/|^[a-z]:/i.test(s)) return fallback;
  if (!/^[\p{L}\p{N} ._+:()#-]+$/u.test(s)) return fallback;
  return s.length > 48 ? `${s.slice(0, 47)}…` : s;
}

/** What this Mini runs as, in words a person uses. */
const ROLE_WORD: Record<string, string> = { desktop: "Desktop app", server: "Server", mobile: "Phone app" };
/** "linux" (or a browser's "Linux x86_64") reads "Linux"; a platform not known here keeps its own name. */
export function platformName(platform: string): string {
  if (/^(macos|mac|darwin)/i.test(platform)) return "macOS";
  if (/^win/i.test(platform)) return "Windows";
  return /^linux/i.test(platform) ? "Linux" : platform;
}

export function uptimeText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "unknown";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}
export function bytesText(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "unknown";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${Math.round(n / 1024 / 1024)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The engine family from the user agent: never the whole string (it can carry a device model). */
export function engineFamily(ua: string): string {
  if (/Edg\//.test(ua)) return "Chromium (Edge WebView)";
  if (/Chrome\/|Chromium\//.test(ua)) return "Chromium";
  if (/Firefox\//.test(ua)) return "Gecko";
  if (/AppleWebKit\//.test(ua)) return "WebKit";
  return "unknown";
}

/** The Host and Shell rows the page shows. */
export function diagnosticsSummary(i: DiagnosticsInput): DiagnosticsSummary {
  const s = i.status;
  const portals = s?.portals ?? [];
  const portalStates = [...new Set(portals.map((p) => plain(p.status, "unknown")))];
  const host: SummaryLine[] = s ? [
    { label: "Version", value: `Mini ${plain(s.version)}${s.dev ? " (development)" : ""}` },
    { label: "Runs as", value: ROLE_WORD[s.role] ?? plain(s.role) },
    { label: "Running for", value: uptimeText(s.uptimeMs) },
    { label: "Relay", value: s.relaySession ? "A paired session is open" : "No paired session" },
    { label: "Portals", value: portals.length ? `${count(portals.length, "portal")} (${portalStates.join(", ")})` : "None connected" },
  ] : [{ label: "Host", value: "Not answering" }];
  const on = i.apps.filter((a) => a.enabled !== false).length;
  const dev = i.apps.filter((a) => a.source === "dev").length;
  const shell: SummaryLine[] = [
    { label: "This window", value: `${count(i.shell.panes, "pane")} · ${count(i.shell.frames, "app frame")}` },
    { label: "Apps", value: `${on} on of ${i.apps.length} installed${dev ? ` · ${dev} linked for development` : ""}` },
    ...(i.shell.heapBytes !== undefined ? [{ label: "Shell memory", value: `${bytesText(i.shell.heapBytes)} (script heap)` }] : []),
    { label: "Engine", value: `${plain(i.shell.engine, "unknown")} on ${platformName(plain(i.shell.platform, "unknown"))}` },
  ];
  return { host, shell };
}

/** The text "Copy diagnostics" puts on the clipboard. `now` is the time it was made. */
export function diagnosticsReport(i: DiagnosticsInput, now: number): string {
  const sum = diagnosticsSummary(i);
  const out: string[] = [];
  out.push("Mini diagnostics (Settings › Advanced › Diagnostics)");
  out.push(`Created ${new Date(now).toISOString().replace(/\.\d+Z$/, "Z")}`);
  out.push("");
  out.push("Host");
  for (const l of sum.host) out.push(`  ${l.label}: ${l.value}`);
  if (i.status?.api) out.push(`  API: ${plain(i.status.api)}`);
  out.push("");
  out.push("Shell");
  for (const l of sum.shell) out.push(`  ${l.label}: ${l.value}`);
  out.push("");
  out.push("Installed apps");
  const apps = [...i.apps].sort((a, b) => a.id.localeCompare(b.id));
  if (!apps.length) out.push("  none");
  // A linked development app is named by nothing: its id is the person's own project.
  for (const a of apps) out.push(a.source === "dev" ? `  a linked development app ${plain(a.version ?? "", "?")}` : `  ${plain(a.id, "app")} ${plain(a.version ?? "", "?")}${a.enabled === false ? " (off)" : ""}`);
  out.push("");
  out.push("Settings");
  const keys = Object.keys(i.settings).sort();
  for (const k of keys) out.push(`  ${plain(k)}: ${plain(i.settings[k], "?")}`);
  out.push("");
  out.push("This report holds no addresses, file names, page titles, names or anything you typed. It describes Mini only.");
  return out.join("\n");
}
