// A passage of a recording on its way to Notes or to Board, with where it is from and the way back to that very moment. Pure.
import { firstLine, titled } from "@mini/sdk/write-down";
import { clock, isId, nameOf, type Recording } from "./model";

export interface Passage { text: string; start: number; end: number; note: string }
/** What opens a recording here at a moment (view params). Ids and a time only, never the words. */
export const backTo = (id: string, at: number) => ({ view: "main", params: { recording: { id, at: Math.round(at) } } });
/** The same read back: it comes from whoever opened this view. */
export function readBackTo(params: unknown): { id: string; at: number } | null {
  const r = (params as { recording?: unknown } | null | undefined)?.recording as { id?: unknown; at?: unknown } | null | undefined;
  return r && typeof r === "object" && isId(r.id) ? { id: r.id, at: typeof r.at === "number" && Number.isFinite(r.at) && r.at >= 0 ? r.at : 0 } : null;
}

const label = (s: string) => s.replace(/\[/g, "(").replace(/\]/g, ")");
export function passageTo(to: "note" | "task", p: Passage, r: Pick<Recording, "id" | "title" | "at">): { intent: string; data: Record<string, unknown> } {
  const back = backTo(r.id, p.start), from = `${nameOf(r)}, at ${clock(p.start)}`;
  if (to === "note") return { intent: "create.note", data: { text: `${p.note ? `${p.note}\n\n` : ""}${p.text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n> — Source: ${label(from)} · via Voice`, back } };
  // The note on a highlight is what the person wants done about it; without one the words are the task.
  const { title, notes } = titled(firstLine(p.note || p.text));
  return { intent: "create.task", data: { title, notes: [notes, p.note ? `“${p.text}”` : "", `From “${from}”`].filter(Boolean).join("\n\n"), back } };
}
