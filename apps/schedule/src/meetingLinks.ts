// Meeting links: the web addresses written in an event's notes, and a name for the tab group they would open in. The notes
// can be written by other people, so they are only data: https only, no user names or passwords, nothing on the person's own
// machine or a private network, each address once, at most eight. The join link is left out. Pure.
import type { ScheduleEvent } from "./model";

export const MEETING_LINKS_MAX = 8;
export const MEETING_GROUP_FALLBACK = "Meeting";
export const MEETING_GROUP_MAX = 40;

export interface MeetingLinks {
  /** Addresses as the browser would open them (query and fragment kept), each once, in the order written. */
  urls: string[];
  /** Where those addresses go: each host once, in order of first use, without a leading `www.`. */
  hosts: string[];
  /** A name for the tab group: the title, cut to fit. */
  groupName: string;
}

// The host and path stop at a space, a bracket, a quote or a backtick. Square brackets are allowed after the first ? or # only,
// where filters like `?ids[]=1` use them. So a host can never hold brackets: an address like https://[::1]/x never matches.
const LINK = /https?:\/\/[^\s<>"'`\][?#]+(?:[?#][^\s<>"'`]*)?/gi;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".corp"];

/** Whether `u` points at the person's own machine or a private network, judging by its name, port or number only. */
function isPrivateTarget(u: URL): boolean {
  if (u.port !== "") return true;
  const host = u.hostname;
  if (IPV4.test(host) || !host.includes(".")) return true;
  return PRIVATE_SUFFIXES.some((s) => host.endsWith(s));
}

/** `https://a.example./x` and `https://a.example/x` are the same page: write the host without its trailing dots. False when nothing is left. */
function dropTrailingDots(u: URL): boolean {
  const host = u.hostname.replace(/\.+$/, "");
  if (host === "") return false;
  if (host !== u.hostname) u.hostname = host;
  return true;
}

/**
 * Whether the match `notes[start, end)` stopped in the middle of an address: right before a `[` in the path, or before a quote
 * that does not close the one written just before the link. Listing the cut-off address would open a different page.
 */
function cutShort(notes: string, start: number, end: number): boolean {
  const next = notes[end];
  if (next === "[") return true;
  if (next === '"' || next === "'" || next === "`") return notes[start - 1] !== next;
  return false;
}

/**
 * The link without what closes a sentence or a bracket around it. Sentence marks (. , ; : ! ?) always go; `wrap` is a
 * markdown mark (* _ ~) written just before the link, and goes too. A closing ) or ] goes only when it has no opener in the link.
 */
function trimEnd(text: string, wrap: string): string {
  const marks = `.,;:!?${wrap}`;
  let parens = 0;
  let squares = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") parens++;
    else if (ch === ")") parens--;
    else if (ch === "[") squares++;
    else if (ch === "]") squares--;
  }
  let end = text.length;
  while (end > 0) {
    const ch = text[end - 1];
    if (marks.includes(ch)) end--;
    else if (ch === ")" && parens < 0) { parens++; end--; }
    else if (ch === "]" && squares < 0) { squares++; end--; }
    else break;
  }
  return text.slice(0, end);
}

/** The address `text` stands for when it can be opened from notes, or null. `before` is the character written just before it. */
function openable(text: string, before: string | undefined): URL | null {
  // `[https://a.example/?x=1](https://a.example/?x=1)`: the first address is the one that was written out.
  const cut = before === "[" ? text.indexOf("](") : -1;
  const url = trimEnd(cut >= 0 ? text.slice(0, cut) : text, before === "*" || before === "_" || before === "~" ? before : "");
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || !dropTrailingDots(u)) return null;
    return isPrivateTarget(u) ? null : u;
  } catch {
    return null;
  }
}

function groupNameOf(title: string): string {
  let name = (typeof title === "string" ? title : "").replace(/\s+/g, " ").trim().slice(0, MEETING_GROUP_MAX);
  // A cut inside an emoji would leave half of it.
  if (/[\uD800-\uDBFF]$/.test(name)) name = name.slice(0, -1);
  return name.trim() || MEETING_GROUP_FALLBACK;
}

/** The links in the event's notes (not its join link) and the name to group them under. Never throws. */
export function meetingLinks(event: Pick<ScheduleEvent, "title" | "notes" | "link">): MeetingLinks {
  let join: string | null = null;
  try {
    const j = typeof event.link === "string" && event.link ? new URL(event.link) : null;
    if (j && dropTrailingDots(j)) join = j.href;
  } catch { /* a join link that does not parse hides nothing */ }
  const urls: string[] = [];
  const hosts: string[] = [];
  const notes = typeof event.notes === "string" ? event.notes : "";
  for (const m of notes.matchAll(LINK)) {
    if (cutShort(notes, m.index, m.index + m[0].length)) continue;
    const u = openable(m[0], notes[m.index - 1]);
    if (!u || u.href === join || urls.includes(u.href)) continue;
    urls.push(u.href);
    const host = u.hostname.replace(/^www\./, "");
    if (!hosts.includes(host)) hosts.push(host);
    if (urls.length >= MEETING_LINKS_MAX) break;
  }
  return { urls, hosts, groupName: groupNameOf(event.title) };
}
