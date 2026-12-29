// What people keep in an app, compared between the version they have and the one about to be published. A version that leaves a
// list or a field out, or reads it another way, would hide what people already put in it, so Publish and Share say so first
// (core/published.ts, ui/LossNote.tsx). Read from the two pages' own declarations; no code of the app runs. Pure: no DOM.
import { fits } from "./moved";
import { readTables, type FieldType, type TableField, type TableSpec } from "./records";

export interface Loss {
  /** What people would notice: "The phone of each lead". */
  what: string;
  /** What to ask Builder for, to keep it. */
  keep: string;
  /** A field that is gone, and the new ones that could show what people put in it (moved.ts `movedTo`), the likeliest first. */
  move?: { table: string; from: TableField; to: { name: string; label: string }[] };
}

const words = (name: string) => name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().trim();

const KIND: Record<FieldType, string> = {
  text: "words", long: "words", number: "a number", date: "a date", datetime: "a date and time", yesno: "yes or no", choice: "a choice",
  link: "a link to another list", email: "an email address", url: "a web address", list: "several words", file: "a file", record: "a record of another app",
};

/** Where a value that does not fit the new kind is not read: it stays in the record, and shows in a version of the old kind. */
const NOT: Partial<Record<FieldType, string>> = {
  number: "a number", date: "a date", datetime: "a date and time", yesno: "yes or no", choice: "one of the words to choose from",
};
const near = (a: string, b: string) => { const x = words(a).split(" "), y = words(b).split(" "); return x.filter((w) => y.includes(w)).length; };

function fieldLoss(t: TableSpec, was: TableField, same: TableSpec): Loss | null {
  const name = was.label ?? words(was.name);
  const now = same.fields.find((x) => x.name === was.name) ?? same.fields.find((x) => x.moved?.some((o) => o.name === was.name));
  const each = `The ${name} of each ${t.one}`;
  // Nobody put it in, so nothing of theirs goes with it.
  if (was.works) return null;
  if (now?.works) return { what: `${each}: it is now worked out, and no longer what people put in`, keep: `Keep the field "${was.name}" of "${t.name}" as ${was.type}, and work the new value out in a field beside it.` };
  // Going back to the version where it had its old name, which still has all of it (records.ts `along`).
  if (!now && was.moved?.some((o) => { const at = same.fields.find((x) => x.name === o.name); return at !== undefined && fits(was, at) === "all"; })) return null;
  if (!now) {
    const to = same.fields.filter((f) => !f.moved && !t.fields.some((o) => o.name === f.name) && !t.hidden?.some((o) => o.name === f.name) && fits(was, f) !== "none")
      .sort((a, b) => Number(b.type === was.type) - Number(a.type === was.type) || near(b.name, was.name) - near(a.name, was.name));
    return {
      what: each, keep: `Keep the field "${was.name}" of "${t.name}" in the tables as it was, and show it.`,
      ...(to.length ? { move: { table: t.name, from: was, to: to.slice(0, 2).map((f) => ({ name: f.name, label: f.label ?? words(f.name) })) } } : {}),
    };
  }
  const fit = fits(was, now);
  if (fit === "some" && NOT[now.type]) return { what: `${each} where it is not ${NOT[now.type]}`, keep: `Keep the field "${was.name}" of "${t.name}" as ${was.type}, and put ${KIND[now.type]} in a new field beside it. Copy the old value across once where it fits.` };
  if (now.type !== was.type && fit === "none") {
    return {
      what: `${each}: it was ${KIND[was.type]} and is now ${KIND[now.type]}`,
      keep: `Keep the field "${was.name}" of "${t.name}" as ${was.type}, and put ${KIND[now.type]} in a new field beside it. Copy the old value across once where it fits.`,
    };
  }
  if (was.type === "link" && now.type === "link" && was.table !== now.table) {
    return { what: `${each}: it now points at another list`, keep: `Keep the field "${was.name}" of "${t.name}" linked to "${was.table ?? ""}", and link to the other list in a new field.` };
  }
  if (was.type === "record" && now.type === "record" && was.kind !== now.kind) {
    return { what: `${each}: it now looks for something else in other apps`, keep: `Keep the field "${was.name}" of "${t.name}" as "record: ${was.kind ?? ""}", and look for the other thing in a new field.` };
  }
  // A version from before such records reads this one as words, and saves those words over it.
  if (was.type !== "record" && now.type === "record" && now.name === was.name) {
    return {
      what: `${each}, for whoever still has the version before this one`,
      keep: `Keep the field "${was.name}" of "${t.name}" only as an earlier name: put the record of another app in a field with a new name, and declare "moved": {"<new name>": "${was.name}: ${was.type}"} in that table.`,
    };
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
      const loss = fieldLoss(t, f, same);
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
