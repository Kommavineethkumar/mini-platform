// A file with a place in it, as one chip: the file in front in the Editor with the line or the selection, or `@cart.ts:12`. The text
// is what is on disk now; edits in the Editor that are not saved are said, not guessed at.
import { parseSource } from "@mini/sdk";
import type { ContextAttachment } from "../../core/types";
import type { Controller } from "../controller";
import { fileNameOf } from "../composerAdd";

/** What one attachment holds (`ATTACH_MAX_CHARS`), with room for the words before the text. */
const MAX_CHARS = 39_500;
const MAX_SHOWN = 200;

export interface Place { path: string; line: number; to?: number; /** `editor`: where the person is there. Else they typed it. */ from: "editor" | "typed"; selected?: boolean; unsaved?: boolean }

export const linesWords = (from: number, to: number): string => (from === to ? `line ${from}` : `lines ${from} to ${to}`);

/** The lines around `at` that fit: whole ones, as many before it as after it where the file has them. */
function around(lines: readonly string[], at: number, room: number): { from: number; to: number } {
  let from = at, to = at, left = room - (lines[at]?.length ?? 0) - 1;
  for (let grew = true; grew;) {
    grew = false;
    for (const next of [to + 1, from - 1]) {
      const l = lines[next];
      if (l === undefined || l.length + 1 > left) continue;
      left -= l.length + 1;
      if (next > to) to = next; else from = next;
      grew = true;
    }
  }
  return { from, to };
}

export function placeText(p: Place, body: string): string {
  const lines = body.split("\n"), count = lines.at(-1) === "" && lines.length > 1 ? lines.length - 1 : lines.length;
  const to = p.to ?? p.line, said = linesWords(p.line, to), past = p.line > count;
  const head = [`File: ${p.path}`];
  if (p.unsaved) head.push(`The person is on ${said} in the Editor, where the file has edits that are not saved. Below is the saved file, so its lines may differ.`);
  else if (past) head.push(`The person means ${said}, but the file has only ${count} ${count === 1 ? "line" : "lines"}.`);
  else {
    const last = Math.min(to, count, p.line + MAX_SHOWN - 1);
    head.push(`${p.from === "typed" ? `The person points at ${said}` : p.selected ? `The person selected ${said} in the Editor` : `The person is on ${said} in the Editor`}:`,
      ...lines.slice(p.line - 1, last).map((l, i) => `${p.line + i}: ${l.length > 400 ? `${l.slice(0, 400)}…` : l}`),
      ...(last < Math.min(to, count) ? [`(and on to line ${Math.min(to, count)})`] : []));
  }
  const lead = `${head.join("\n")}\n\n`, room = MAX_CHARS - lead.length;
  if (body.length <= room) return `${lead}The whole file:\n${body}`;
  const at = Math.min(p.line, count) - 1, part = around(lines, at, room);
  // One line longer than all the room (a packed file): its start.
  const text = lines.slice(part.from, part.to + 1).join("\n").slice(0, room);
  return `${lead}The file is too long to add whole. Its ${linesWords(part.from + 1, part.to + 1)} of ${count}:\n${text}`;
}

const newest = (c: Pick<Controller, "state">, re: RegExp) => (c.state.actions ?? []).filter((a) => re.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;

export async function readPlace(c: Pick<Controller, "mini" | "state">, p: Place): Promise<ContextAttachment> {
  const name = fileNameOf(p.path), action = newest(c, /^editor\.read\.v\d+$/) ?? newest(c, /^files\.read\.v\d+$/);
  const no = (why: string) => new Error(`Could not read ${name}: ${why}`);
  if (!action) throw no("turn on the Editor or Files first.");
  const res = await c.mini.invoke(action, { path: p.path }).catch(() => null);
  if (res?.status === "pending") throw no("it waits for your answer in Requests.");
  if (res?.status !== "ok") throw no("it is not there any more, or it is not a text file.");
  const out = res.output as { content?: unknown; text?: unknown } | null, body = typeof out?.content === "string" ? out.content : out?.text;
  if (typeof body !== "string") throw no("it is not a text file.");
  const source = parseSource({ kind: "file", path: p.path, line: p.line });
  return { kind: "file", refId: p.from === "editor" ? FRONT_CHIP : `place:${p.path}:${p.line}`, label: `${name}, ${linesWords(p.line, p.to ?? p.line)}`, text: placeText(p, body), ...(source ? { from: source } : {}) };
}
export const FRONT_CHIP = "work:front";
