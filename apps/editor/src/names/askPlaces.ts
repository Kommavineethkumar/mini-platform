// "Ask the Agent" about a list of places: all uses of a name, or what a new name changed and what still says the old one. The same
// `ask.agent` hand-off as a selection (../ask.ts): a prompt that waits to be finished and sent, with the exact list attached. Pure.
import { fenced } from "../ask";
import type { Match } from "../replace/model";
import type { Uses } from "./engine";

export interface PlacesAsk { intent: { intent: "ask.agent"; data: { prompt: string; attachments: { kind: "file"; title: string; text: string }[] } }; /** The same as one message, where no app takes the hand-off. */ prompt: string; title: string }
/** Longer lists are cut, and say so. */
export const MAX_ROWS = 400;

interface Row { path: string; line: number; text: string }
const listed = (rows: readonly Row[]): string => {
  const cut = rows.slice(0, MAX_ROWS).map((r) => `${r.path}:${r.line}: ${r.text.trim().slice(0, 200)}`);
  return fenced([...cut, ...(rows.length > cut.length ? [`(and ${rows.length - cut.length} more)`] : [])].join("\n"));
};
const n = (k: number, one: string, many: string): string => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
const ask = (title: string, prompt: string, lists: { title: string; text: string }[]): PlacesAsk => ({
  title, prompt: `${prompt}\n\n${lists.map((l) => `${l.title}:\n${l.text}`).join("\n\n")}`,
  intent: { intent: "ask.agent", data: { prompt, attachments: lists.map((l) => ({ kind: "file" as const, ...l })) } },
});

export function askUses(u: Uses): PlacesAsk {
  const rows = u.files.flatMap((f) => f.lines.map((l) => ({ path: f.path, line: l.line, text: l.text }))), [def] = u.defs, by = u.by && "program" in u.by ? `exact, from ${u.by.program}` : "found by name, so some may mean something else";
  return ask(`Uses of ${u.name}`, `The attached list has the places that use \`${u.name}\`${def ? `, defined at \`${def.path}:${def.line}\`` : ""} (${n(rows.length, "line", "lines")} in ${n(u.files.length, "file", "files")}, ${by}${u.left ? `, ${u.left.toLocaleString("en-US")} more not listed` : ""}). What I would like done there: `, [{ title: `Uses of ${u.name}`, text: listed(rows) }]);
}

type Changed = { path: string; matches: readonly Match[] };
const rowsOf = (files: readonly Changed[], next: string | null): Row[] => files.flatMap((f) => {
  const byLine = new Map<number, Match[]>(), words = (m: Match) => (next === null ? m.old : m.next ?? next);
  for (const m of f.matches) byLine.set(m.line, [...(byLine.get(m.line) ?? []), m]);
  return [...byLine].map(([line, [first, ...more]]) => {
    if (!first) return { path: f.path, line, text: "" };
    // The rest of the line stands after the first place: the other places in it are put in there, from the last one back.
    let rest = first.post;
    for (const m of more.reverse()) if (m.to - first.to <= rest.length) rest = rest.slice(0, m.from - first.to) + words(m) + rest.slice(m.to - first.to);
    return { path: f.path, line, text: `${first.pre}${words(first)}${rest}` };
  });
});
/** After a new name was given. `still`: the comments and texts that say the old one and were left. */
export function askRenamed(old: string, next: string, done: readonly Changed[], still: readonly Changed[]): PlacesAsk {
  const places = done.reduce((sum, f) => sum + f.matches.length, 0), lists = [{ title: `Changed from ${old} to ${next}`, text: listed(rowsOf(done, next)) }];
  if (still.length) lists.push({ title: `Still say ${old}`, text: listed(rowsOf(still, null)) });
  return ask(`After renaming ${old} to ${next}`, `I renamed \`${old}\` to \`${next}\` in ${n(places, "place", "places")} in ${n(done.length, "file", "files")}. Update the documentation, comments and texts that still use the old name${still.length ? `: the attached list “Still say ${old}” has the ones found so far` : ""}. Leave the code that is already renamed as it is.`, lists);
}
