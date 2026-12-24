// Settings › About › This build (FLOWS.md SET-31, UPD-03): the words of the Version, Build, Host, Engine and Updates rows.
// Pure, so they are tested without the page. Every value comes from what the shell already has: `GET /api/v1/status`
// (version, api, shellBuild, role, dev), `GET /api/v1/engines` (the engine new pages open in) and the shell's own platform.
// Copy details for a report puts the same lines on the clipboard, with a few counts; nothing is sent anywhere.
import type { EngineInfo } from "../../api/client";
import type { ShellOs } from "./dataLocationModel";
import type { SummaryLine } from "./diagnosticsReport";

/** The parts of the host's status these rows read. Every one may be missing on an older host. */
export interface BuildFacts {
  version?: string;
  /** The host API version (`api`, "v1"). */
  api?: string;
  /** SHA-256 of the shell the host embeds (`shellBuild`). */
  shellBuild?: string;
  /** "desktop", "server" (mini serve) or "mobile". */
  role?: string;
  dev?: boolean;
}

/** How many characters of the shell build id to show and copy: enough to tell two builds apart. */
export const BUILD_ID_CHARS = 12;

const OS_NAME: Record<ShellOs, string> = { mac: "macOS", windows: "Windows", linux: "Linux", other: "" };
const ROLE_NAME: Record<string, string> = { desktop: "the desktop app", server: "mini serve", mobile: "the phone app" };

/** What this Mini runs as, in words ("the desktop app"); a role this build does not know keeps its own name. */
export const roleName = (role: string): string => ROLE_NAME[role] ?? role;

export function shortBuild(id: string | undefined): string {
  const s = (id ?? "").trim().toLowerCase();
  return /^[0-9a-f]{8,}$/.test(s) ? s.slice(0, BUILD_ID_CHARS) : "";
}

export function versionLine(f: BuildFacts): string {
  return f.version ? `Mini ${f.version}` : "Mini (the host did not say which version)";
}

/** "Shell 1a2b3c4d5e6f · Linux", or what is known of it. */
export function buildLine(f: BuildFacts, os: ShellOs): string {
  const id = shortBuild(f.shellBuild);
  const parts = [id ? `Shell ${id}` : "", OS_NAME[os], f.dev ? "development build" : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "The host did not say which build this is.";
}

/** "mini-host 1.4.2 · API v1 · the desktop app". */
export function hostLine(f: BuildFacts): string {
  const parts = [f.version ? `mini-host ${f.version}` : "mini-host", f.api ? `API ${f.api}` : "", f.role ? (ROLE_NAME[f.role] ?? f.role) : ""].filter(Boolean);
  return parts.join(" · ");
}

/** The engine new pages open in, with its version when the host gives one; the others are counted. */
export function engineLine(engines: readonly EngineInfo[] | undefined): string {
  const cur = engines?.find((e) => e.current) ?? engines?.find((e) => e.builtIn) ?? engines?.[0];
  if (!engines || !cur) return "";
  const name = cur.builtIn ? "System web view" : cur.label || cur.id;
  const v = cur.version ? ` ${cur.version}` : "";
  const packs = engines.filter((e) => !e.builtIn && e.installed && e !== cur).length;
  const more = packs ? ` · ${packs} more engine pack${packs === 1 ? "" : "s"} installed` : "";
  return `${name}${v}${cur.builtIn ? "" : " (engine pack)"}${more}`;
}

/** The same rows, one per line, for a bug report. */
export function versionText(f: BuildFacts, os: ShellOs, engine: string): string {
  const lines = [versionLine(f)];
  const full = shortBuild(f.shellBuild) ? (f.shellBuild ?? "").trim().toLowerCase() : "";
  lines.push(`Build: ${[full ? `shell ${full}` : "unknown", OS_NAME[os], f.dev ? "development" : ""].filter(Boolean).join(", ")}`);
  lines.push(`Host: ${hostLine(f)}`);
  if (engine) lines.push(`Engine: ${engine}`);
  return lines.join("\n");
}

/**
 * What "Copy details for a report" puts on the clipboard: the build, then what this window runs, in counts. Every line is about
 * Mini; nothing in it names the person, a folder, a workspace, an app they made or anything they opened.
 */
export function reportText(f: BuildFacts, os: ShellOs, engine: string, shell: readonly SummaryLine[]): string {
  return [versionText(f, os, engine), ...shell.map((l) => `${l.label}: ${l.value}`)].join("\n");
}

/** The Updates row: manual installs, said plainly (UPD-03). */
export const UPDATES_MANUAL = "Mini never downloads or installs an update by itself. Where it can replace itself, Install and restart does it once you have downloaded the update. Elsewhere, get the new build from the release page and install it over this one. Your data stays, since it lives outside the app.";
export const NO_RELEASE_PAGE = "Updates are manual today. This build names no release page.";

/** The release page to open: the newer version's own page when the host found one, else the project's list of releases. */
export function releasePage(repo: string | undefined, available?: { url: string } | null): string {
  if (available?.url && /^https:\/\//.test(available.url)) return available.url;
  const r = (repo ?? "").trim();
  return /^[\w.-]+\/[\w.-]+$/.test(r) ? `https://github.com/${r}/releases` : "";
}
