// The asciicast v2 format (.cast): a line of JSON about the recording, then one line for each thing that happened. asciinema and other
// players read it. A file that is opened may come from anyone: it is measured, checked line by line, and only what draws is kept.
import { cleaned, type Event, oneLine, sizeOf } from "./stream";

export const FILE_MAX = 10 * 1024 * 1024;
export const EVENTS_MAX = 300_000;
const HOURS_MAX = 24;
export interface Cast { cols: number; rows: number; /** Seconds. */ length: number; title: string; /** When it was made (ms), if it says so. */ at: number | null; events: Event[] }

export function writeCast(c: Cast): string {
  const head = { version: 2, width: c.cols, height: c.rows, ...(c.at ? { timestamp: Math.floor(c.at / 1000) } : {}), duration: c.length, ...(c.title ? { title: c.title } : {}), env: { TERM: "xterm-256color" } };
  return `${[head, ...c.events].map((x) => JSON.stringify(x)).join("\n")}\n`;
}

const no = (error: string) => ({ ok: false as const, error });
const NOT_ONE = "This is not a terminal recording. Terminal plays files made by asciinema or saved here, which end in .cast.";

/** `missed`: lines that could not be read and were left out. */
export function readCast(text: string): { ok: true; cast: Cast; missed: number } | { ok: false; error: string } {
  if (text.length > FILE_MAX) return no("This file is too large to play here. The limit is 10 MB.");
  const body = text.replace(/^\ufeff/, "");
  if (!body.trim()) return no("This file is empty.");
  const first = body.indexOf("\n");
  const head = json(first < 0 ? body : body.slice(0, first)) ?? (/^\s*\{/.test(body) ? json(body) : null);
  if (typeof head !== "object" || head === null || Array.isArray(head) || !("version" in head)) return no(NOT_ONE);
  const h = head as Record<string, unknown>;
  if (h.version === 1) return no("This recording is in an older format (version 1). Terminal plays version 2: asciinema can convert it.");
  if (typeof h.version === "number" && h.version > 2) return no(`This recording is in a newer format (version ${oneLine(String(h.version), 12)}). Terminal plays version 2: asciinema can convert it.`);
  if (h.version !== 2) return no(NOT_ONE);
  const size = sizeOf(`${h.width}x${h.height}`);
  if (!size) return no("This recording does not say how large its terminal was, or the size is not possible.");
  const events: Event[] = [];
  let missed = 0, now = 0, marks = false, any = false;
  for (let i = first < 0 ? body.length : first + 1; i < body.length;) {
    let end = body.indexOf("\n", i);
    if (end < 0) end = body.length;
    const raw = body.slice(i, end).trim();
    i = end + 1;
    if (!raw || raw.startsWith("#")) continue;
    if (events.length >= EVENTS_MAX) return no("This recording has too many steps to play here.");
    const e = json(raw);
    if (!Array.isArray(e) || e.length < 3 || typeof e[0] !== "number" || !Number.isFinite(e[0]) || e[0] < 0 || typeof e[1] !== "string" || typeof e[2] !== "string") { missed++; continue; }
    any = true;
    if (e[0] > HOURS_MAX * 3600) return no(`This recording is longer than ${HOURS_MAX} hours, which is too long to play here.`);
    // A clock that went back is held still.
    now = Math.max(now, e[0]);
    if (e[1] === "o") events.push([now, "o", e[2]]);
    else if (e[1] === "r") { if (sizeOf(e[2])) events.push([now, "r", e[2]]); else missed++; }
    else if (e[1] === "m") { marks = true; events.push([now, "m", oneLine(e[2])]); }
    // "i" is what was typed. It is never shown, or kept.
  }
  if (!any) return no(missed ? "This recording is damaged: none of it could be read." : "There is nothing in this recording to play.");
  const kept = cleaned(events, !marks);
  if (!kept.some((e) => e[1] === "o")) return no("There is nothing in this recording to show.");
  const said = typeof h.duration === "number" && Number.isFinite(h.duration) && h.duration <= HOURS_MAX * 3600 ? h.duration : 0;
  const at = typeof h.timestamp === "number" && h.timestamp > 0 && h.timestamp < 1e11 ? h.timestamp * 1000 : null;
  return { ok: true, missed, cast: { ...size, length: Math.max(now, said), title: typeof h.title === "string" ? oneLine(h.title, 80) : "", at, events: kept } };
}
function json(s: string): unknown { try { return JSON.parse(s) as unknown; } catch { return null; } }
