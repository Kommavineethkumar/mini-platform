// From what was heard to a recording: only what draws, with what looks like a secret covered, as the file it would be saved as.
import { maskedText } from "../secretCover";
import { readCast, writeCast } from "./cast";
import { covered } from "./cover";
import type { Meta } from "./kept";
import type { Raw } from "./record";
import { cleaned, oneLine } from "./stream";

export const newId = (): string => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;

export async function makeRecording(raw: Raw, title: string, theme: string): Promise<{ meta: Meta; text: string }> {
  const { events, count } = await covered(cleaned(raw.events), raw.cols, raw.rows);
  const name = oneLine(maskedText(title), 80) || "Terminal", length = Math.round(raw.ms) / 1000;
  const text = writeCast({ cols: raw.cols, rows: raw.rows, length, title: name, at: raw.startedAt, events });
  return { text, meta: { id: newId(), name, at: raw.startedAt, length, size: text.length, covered: count, theme } };
}

/** A file from elsewhere, as it is played here: what was left out of it stays out. */
export function openFile(text: string, file: string): { ok: true; meta: Meta; text: string; missed: number } | { ok: false; error: string } {
  const r = readCast(text);
  if (!r.ok) return r;
  const name = r.cast.title || oneLine(file.replace(/\.(?:cast|json|txt)$/i, ""), 80) || "Recording", own = writeCast({ ...r.cast, title: name });
  return { ok: true, text: own, missed: r.missed, meta: { id: newId(), name, at: r.cast.at ?? Date.now(), length: r.cast.length, size: own.length, covered: null, theme: "" } };
}
/** The file with the name it has now. */
export function renamed(text: string, name: string): string {
  const end = text.indexOf("\n");
  try { return JSON.stringify({ ...(JSON.parse(text.slice(0, end)) as object), title: name }) + text.slice(end); } catch { return text; }
}
