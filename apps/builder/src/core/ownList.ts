// "Start with your own list" on Start (ui/OwnStart.tsx): what a person typed, as the description of an app (core/ready/own.ts).
// Pure: no DOM, no Preact.
import { type FieldRow, newRow, usedRows } from "./fieldRows";
import type { OwnApp, OwnType } from "./ready/own";

/** What the form starts with: a name, and two lines to fill in. */
export const firstRows = (): FieldRow[] => [newRow("Name"), newRow(), newRow()];

/** One of them, for an English word that says many: "berries" is "berry". Any other word is kept as it is. */
function single(word: string): string | undefined {
  const w = word.toLowerCase();
  if (w === "people") return "person";
  if (w === "children") return "child";
  if (!/^[a-z]{3,}s$/.test(w) || /(?:ss|us|is|news)$/.test(w)) return undefined;
  if (/ies$/.test(w) && w.length > 4) return `${word.slice(0, -3)}y`;
  return /(?:sses|shes|ches|xes|zes)$/.test(w) ? word.slice(0, -2) : word.slice(0, -1);
}

const lower = (s: string) => (/^.[A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** "Plants I water" is an app of that name about plants, one of which is a plant. */
export function ownList(said: string, rows: readonly FieldRow[]): OwnApp {
  const name = said.replace(/\s+/g, " ").trim(), words = name.split(" ");
  const last = words.at(-1) ?? "", end = single(last), start = words.length > 1 ? single(words[0] ?? "") : undefined;
  const many = end || !start ? lower(name) : lower(words[0] ?? "");
  const one = end ? lower([...words.slice(0, -1), end].join(" ")) : start ? lower(start) : lower(name);
  return {
    name: name.charAt(0).toUpperCase() + name.slice(1), one, many,
    fields: usedRows(rows).map((r) => ({
      label: r.label.trim(), type: r.type as OwnType, ...(r.type === "choice" ? { options: (r.options ?? []).map((o) => o.word.trim()).filter(Boolean) } : {}),
      ...(r.type === "record" && r.kind?.trim() ? { kind: r.kind.trim() } : {}), ...(r.required ? { required: true } : {}), ...(r.unique ? { unique: true } : {}),
    })),
  };
}
export const ownListAsk = (app: OwnApp): string => `Make a list: ${app.name}`;
export const OWN_LIST_SAY = "Your list is ready. Add the first one, or change what it keeps under Edit.";
