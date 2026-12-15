// Labs: X-ray (browse.html#xray), the report: "the curious, journalists, and privacy-minded teams who want evidence
// rather than a blocked count", and "an X-ray report as a page snapshot". This is the person's own copy, made on their
// press in site information, of what X-ray shows them for this page as plain text: the other sites it reached by
// company, its scripts by layer, the cuts in force and what they stopped, and what this device keeps for its sites. It
// says only what the panel already shows: sites, counts and sizes, never an address, a page's text, a cookie's name or
// a stored value. Pure: nothing is read, kept or sent here, and nothing goes to the Agent.
import { dataLines, lastsWords, siteDetail, storedLines, storedSites, xraySummary, type Xray } from "./xray";
import { ownerDetail, ownerNote, ownersLine, ownersOf } from "./xrayOwners";
import { layerFigures, layersLine, type Layers } from "./xrayLayers";
import { stoppedLine, type Stopped } from "./xrayStopped";
import { watchReportLines, type ReportWatch } from "./xrayWatch";
import { savedReportLines, type CutSaved } from "./xrayBefore";
import { AGENT_READ_FAILED, agentStorageLine, entryCount, storeBytesOf } from "./agentStorageRows";
import type { AgentSiteStore } from "../agentStorage";
import type { StoredResult } from "../webview";

/**
 * What agents saved for the page's site, as "Kept on this device" says it: how much and how many entries, or that it could not
 * be read. Never a key or a value. There is none (null) for a private tab or a page that is not on the web, so nothing about
 * agent storage is shown, counted or copied there.
 */
export type AgentFigure = { bytes: number; entries: number } | "failed";

/** The figure for a read of one site's agent storage. `site` is false for a private tab or a page that is not on the web. */
export function agentFigureOf(site: boolean, read: { store: AgentSiteStore | null; failed: boolean }): AgentFigure | null {
  if (!site) return null;
  if (read.store) return { bytes: storeBytesOf(read.store), entries: entryCount(read.store) };
  return read.failed ? "failed" : null;
}

/** Its line in "Kept on this device": the size and entries as their own named line, or nothing when nothing is saved. */
export function agentFigureLine(f: AgentFigure | null | undefined): string | null {
  if (!f) return null;
  if (f === "failed") return AGENT_READ_FAILED;
  return f.entries > 0 ? agentStorageLine(f.bytes, f.entries) : null;
}

export interface ReportCuts {
  /** Cut on this page's site. */
  here: readonly string[];
  /** Cut on every site and in force here. */
  everywhere: readonly string[];
  /** Cut on every site but let through here. */
  letThrough: readonly string[];
  paused: boolean;
}

export interface ReportInput {
  /** The page's site ("news.test"), or "" when it has none. Never the page's address. */
  page: string;
  now: Date;
  x: Xray | null;
  layers: Layers | null;
  cuts: ReportCuts;
  stops: Stopped;
  stored: StoredResult | null;
  /** What agents saved for this page's site (see AgentFigure); null for a private tab or a page that is not on the web. */
  agentStorage?: AgentFigure | null;
  /** While Watch is on: what changed since the press and when each new site turned up (round sixty-five). */
  watch?: ReportWatch | null;
  /** What the newest cut changed, compared with this tab's last load of the page before it (core/xrayBefore.ts). */
  saved?: CutSaved | null;
}

/** The button and what it says when pressed. */
export const REPORT_BUTTON = "Copy report";
export const REPORT_TITLE = "Copy what X-ray shows for this page as text: sites, counts and sizes, with no addresses or page content";
export const REPORT_COPIED = "Copied. The report has sites, counts and sizes only.";
export const REPORT_FAILED = "Couldn't copy just now.";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** "12 Dec 2026 at 14:05", in this computer's own time. */
export function reportWhen(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} at ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// Round sixty-nine, the report as a file: the gap rounds fifty-seven to sixty-seven left ("saving the report as a file"),
// for the journalist or team who wants evidence they can keep or attach, not only paste. The same text as Copy report,
// handed to this computer's downloads as a plain text file on the person's press. Nothing else is written or sent.
export const REPORT_SAVE = "Save report";
export const REPORT_SAVE_TITLE = "Save what X-ray shows for this page as a text file: sites, counts and sizes, with no addresses or page content";
export const REPORT_SAVE_PRIVATE_TITLE = "Save what X-ray shows for this page as a text file: sites, counts and sizes. The file stays on this computer after private tabs close";
export const REPORT_SAVE_FAILED = "Couldn't save just now.";
/** What the panel says once the file is handed to downloads. */
export const reportSaved = (name: string) => `Saving as ${name}. It has sites, counts and sizes only.`;

/**
 * The file's name: "x-ray-news.test-2026-12-12-1405.txt", in this computer's own time. Only the page's site goes in,
 * kept to letters, digits, dots and dashes, so a file name never carries an address, a path or a query.
 */
export function reportFileName(page: string, d: Date): string {
  const site = page.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 100).replace(/[.-]+$/g, "");
  return `x-ray-${site || "page"}-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}.txt`;
}

const requests = (n: number) => `${n} ${n === 1 ? "request" : "requests"}`;
const cookies = (n: number) => `${n} ${n === 1 ? "cookie" : "cookies"}`;
const join = (s: readonly string[]) => (s.length <= 1 ? s.join("") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`);
const named = (site: string) => (ownerNote(site) ? `${site} (${ownerNote(site)})` : site);

/** The whole report, one line per fact, in the panel's own words. */
export function xrayReport(r: ReportInput): string {
  const page = r.page || "this page";
  const out: string[] = [
    `X-ray of ${page}, ${reportWhen(r.now)}`,
    "Sites and counts since the page loaded, as this computer's engine counted them. No addresses, page text, cookie names or stored values.",
  ];

  out.push("", "Other sites this page reached");
  if (!r.x) out.push("Not read.");
  else {
    out.push(`${xraySummary(r.x)}.`);
    const owners = ownersOf(r.x, r.page);
    const grouped = ownersLine(owners);
    if (grouped) out.push(grouped);
    for (const o of owners) {
      if (!o.known) { out.push(`- ${o.name}: ${siteDetail(o.sites[0])}, ${requests(o.count)}`); continue; }
      out.push(`- ${o.name}: ${ownerDetail(o)}${o.sameOwner ? ", same owner as this site" : ""}, ${requests(o.count)}`);
      for (const s of o.sites) out.push(`  - ${s.site}: ${siteDetail(s)}, ${requests(s.count)}`);
    }
    if (r.x.more > 0) out.push(`- and requests to ${r.x.more} more ${r.x.more === 1 ? "origin" : "origins"} the engine counted together`);
    if (!r.x.complete) out.push("This computer's engine may miss some requests.");
  }

  if (r.watch) out.push("", ...watchReportLines(r.watch));

  if (r.layers) {
    out.push("", "Scripts by layer", layersLine(r.layers));
    for (const l of r.layers.layers) {
      const sites = l.key === "own" ? "" : ` (${join(l.sites.map((s) => s.site))})`;
      out.push(`- ${l.name}: ${layerFigures(l.scripts, l.bytes, l.sizePartial)}${sites}`);
    }
    if (r.layers.partial) out.push("Some early scripts may be missing.");
  }

  const c = r.cuts;
  if (c.here.length || c.everywhere.length || c.letThrough.length) {
    out.push("", c.paused ? `Cut on ${page}, paused` : `Cut on ${page}`);
    if (c.here.length) out.push(`Cut here: ${join(c.here.map(named))}`);
    if (c.everywhere.length) out.push(`Cut on every site: ${join(c.everywhere.map(named))}`);
    if (c.letThrough.length) out.push(`Cut on every site but let through here: ${join(c.letThrough.map(named))}`);
    if (c.paused) out.push(`Paused: pages of ${page} load from these sites again.`);
    else {
      const stopped = stoppedLine(r.stops);
      if (stopped) {
        out.push(stopped);
        for (const s of r.stops.sites) out.push(`- ${s.site}: ${requests(s.count)}`);
      }
    }
  }

  if (r.saved) out.push("", ...savedReportLines(r.saved));

  const agent = agentFigureLine(r.agentStorage);
  if (r.stored || agent) {
    out.push("", "Kept on this device");
    const lines = r.stored ? storedLines(r.stored) : [];
    const sites = r.stored ? storedSites(r.stored) : [];
    const data = r.stored ? dataLines(r.stored) : [];
    if (!lines.length && !data.length && !agent) out.push("Nothing Mini can see.");
    out.push(...lines);
    if (agent) out.push(agent);
    for (const s of sites) out.push(`- ${s.site}${s.own ? " (this site)" : ""}: ${cookies(s.count)}${s.longestDays > 0 ? `, the longest lasts ${lastsWords(s.longestDays)}` : ""}`);
    for (const d of data) out.push(`- ${d}`);
  }

  return `${out.join("\n")}\n`;
}
