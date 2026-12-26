// What people keep in an app, compared between the version they have and the one about to be published. A version that leaves a
// list or a field out, or reads it another way, would hide what people already put in it, so Publish and Share say so first
// (core/published.ts, ui/LossNote.tsx). Read from the two pages' own declarations; no code of the app runs. Pure: no DOM.
import { readTables, type FieldType, type TableField, type TableSpec } from "./records";

export interface Loss {
  /** What people would notice: "The phone of each lead". */
  what: string;
  /** What to ask Builder for, to keep it. */
  keep: string;
}

const words = (name: string) => name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().trim();

/** Kinds a value may change to and still read as it was. */
const FITS: Partial<Record<FieldType, readonly FieldType[]>> = {
  text: ["long"], email: ["text", "long"], url: ["text", "long"], choice: ["text", "long"],
};
const KIND: Record<FieldType, string> = {
  text: "words", long: "words", number: "a number", date: "a date", datetime: "a date and time", yesno: "yes or no", choice: "a choice",
  link: "a link to another list", email: "an email address", url: "a web address", list: "several words", file: "a file",
};

function fieldLoss(t: TableSpec, was: TableField, now: TableField | undefined): Loss | null {
  const name = was.label ?? words(was.name);
  const each = `The ${name} of each ${t.one}`;
  // Nobody put it in, so nothing of theirs goes with it.
  if (was.works) return null;
  if (now?.works) return { what: `${each}: it is now worked out, and no longer what people put in`, keep: `Keep the field "${was.name}" of "${t.name}" as ${was.type}, and work the new value out in a field beside it.` };
  if (!now) return { what: each, keep: `Keep the field "${was.name}" of "${t.name}" in the tables as it was, and show it.` };
  if (now.type !== was.type && !FITS[was.type]?.includes(now.type)) {
    return {
      what: `${each}: it was ${KIND[was.type]} and is now ${KIND[now.type]}`,
      keep: `Keep the field "${was.name}" of "${t.name}" as ${was.type}, and put ${KIND[now.type]} in a new field beside it. Copy the old value across once where it fits.`,
    };
  }
  if (was.type === "link" && now.type === "link" && was.table !== now.table) {
    return { what: `${each}: it now points at another list`, keep: `Keep the field "${was.name}" of "${t.name}" linked to "${was.table ?? ""}", and link to the other list in a new field.` };
  }
  if (was.type === "choice" && now.type === "choice") {
    const has = new Set((now.options ?? []).map((o) => o.trim().toLowerCase()));
    const gone = (was.options ?? []).filter((o) => !has.has(o.trim().toLowerCase()) && now.was?.[o] === undefined);
    if (gone.length > 0) {
      const list = gone.map((o) => `“${o}”`).join(", ");
      return { what: `${each} where it says ${list}, which can no longer be chosen`, keep: `Keep ${list} as ${gone.length === 1 ? "a choice" : "choices"} of the field "${was.name}" of "${t.name}".` };
    }
  }
  return null;
}

/** Names the app keeps things under itself, outside its tables: "app:budget". Its own marks are not something people put in. */
const OWN_KEYS = new Set(["app:seeded", "app:widget", "app:view"]);
const keysOf = (html: string): Set<string> => new Set([...html.matchAll(/["'`](app:[A-Za-z][\w-]{0,40})["'`]/g)].map((m) => m[1] ?? "").filter((k) => !OWN_KEYS.has(k)));

/** What people who have `before` would stop seeing, or see wrong, in `after`. Empty when everything they kept is still read. */
export function lossesBetween(before: string, after: string): Loss[] {
  if (before === after) return [];
  const now = readTables(after).tables;
  const out: Loss[] = [];
  for (const t of readTables(before).tables) {
    const same = now.find((x) => x.name === t.name);
    if (!same) {
      out.push({ what: `The list of ${t.many}`, keep: `Keep the table "${t.name}" with all its fields, and show it.` });
      continue;
    }
    for (const f of t.fields) {
      const loss = fieldLoss(t, f, same.fields.find((x) => x.name === f.name));
      if (loss) out.push(loss);
    }
  }
  const has = keysOf(after);
  for (const key of keysOf(before)) {
    if (has.has(key)) continue;
    out.push({ what: `What it kept as “${words(key.slice(4).replace(/-/g, " "))}”`, keep: `Keep reading what is saved under "${key}".` });
  }
  return out;
}

/** The ask that keeps everything: written in the chat box, never sent by itself. */
export const keepAsk = (losses: readonly Loss[]): string =>
  `People already use this app, so keep what they put in it.\n${losses.map((l) => `- ${l.keep}`).join("\n")}`;
