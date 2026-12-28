// A field that has another name or another kind than before (docs/design/builder-updates.md, "When a field changes"). The page's own
// declaration says so with "moved": {"mobile": "phone: text"}, and the records are read by it (records.ts `recordTools`). This says
// what fits what, writes that word into a page, and carries it on into the next versions. Pure: no DOM, no Preact.
import { tablesText } from "../ready/declare";
import { type FieldType, readTables, type TableField, TABLES_ATTR, type TableSpec, typeWord } from "./records";

const WORDS: readonly FieldType[] = ["text", "long", "email", "url", "choice"];
/** How much of what was put in as `was` reads as `now`: `some` is for what may not fit, and is kept beside the field where it does not. */
export function fits(was: TableField, now: TableField): "all" | "some" | "none" {
  if (was.works || now.works) return "none";
  const from = was.type, to = now.type;
  if (from === "file" || to === "file") return from === to ? "all" : "none";
  if (from === "link" || to === "link") return from === to && was.table === now.table ? "all" : "none";
  if (from === "record" && to === "record") return was.kind === now.kind ? "all" : "none";
  if (to === "record") return WORDS.includes(from) ? "all" : "none";
  if (from === to || to === "text" || to === "long" || to === "list") return "all";
  const words = WORDS.includes(from);
  if (to === "email" || to === "url") return words ? "all" : "none";
  if (to === "choice") return from === "record" ? "none" : "some";
  if (to === "number") return words ? "some" : "none";
  if (to === "yesno") return words || from === "number" ? "some" : "none";
  return from === "date" || from === "datetime" ? "all" : words ? "some" : "none";
}

/** The kind of a field as a declaration writes it, without what it asks for. */
const kindText = (f: TableField): string => (f.type === "choice" ? `choice: ${(f.options ?? []).join(" | ")}` : f.type === "link" ? `link: ${f.table ?? ""}` : f.type === "record" ? `record: ${f.kind ?? ""}` : typeWord(f));
const oldText = (f: TableField): string => `${f.name}: ${kindText(f)}`;

const BLOCK = new RegExp(`(<script\\b[^>]*\\s${TABLES_ATTR}(?=[\\s=>])[^>]*>)([\\s\\S]*?)(</script\\s*>)`, "i");
type Defs = Record<string, Record<string, unknown> & { fields: Record<string, unknown> }>;

/** The page with the old names of its fields as `moved` says: by table, then by field. The same page when it cannot be written. */
function withMoves(html: string, moved: ReadonlyMap<string, ReadonlyMap<string, readonly TableField[]>>): string {
  if (moved.size === 0 || (html.match(new RegExp(BLOCK.source, "gi")) ?? []).length !== 1) return html;
  let defs: Defs;
  try { defs = JSON.parse(BLOCK.exec(html)?.[2] ?? "") as Defs; } catch { return html; }
  const next = Object.fromEntries(Object.entries(defs).map(([name, def]) => {
    const said = moved.get(name.toLowerCase());
    if (!said) return [name, def];
    const { fields, ...more } = def, had = more.moved && typeof more.moved === "object" ? more.moved : {};
    return [name, { ...more, moved: { ...had, ...Object.fromEntries([...said].map(([f, olds]) => [f, olds.length === 1 && olds[0] ? oldText(olds[0]) : olds.map(oldText)])) }, fields }];
  }));
  const out = html.replace(BLOCK, (_m, open: string, _b, close: string) => `${open}\n${tablesText(next)}\n${close}`);
  // Never at the cost of a page that worked.
  return readTables(out).problems.length > readTables(html).problems.length ? html : out;
}

/** The page with what `was` holds shown in the field `to` of the same table. */
export function movedTo(html: string, table: string, was: TableField, to: string): string {
  const f = readTables(html).tables.find((t) => t.name === table)?.fields.find((x) => x.name === to);
  if (!f) return html;
  return withMoves(html, new Map([[table, new Map([[to, [...(f.moved ?? []), { ...was, moved: undefined }, ...(was.moved ?? [])]]])]]));
}

/**
 * `after`, the version that follows `before`, with the old names it left out: a model that writes a page again seldom repeats what only
 * matters for records from two versions ago, and without it those would look empty.
 */
export function carryMoved(before: string, after: string): string {
  if (before === after || !/"moved"/.test(before)) return after;
  const now = readTables(after).tables, out = new Map<string, Map<string, TableField[]>>();
  for (const t of readTables(before).tables) {
    const same: TableSpec | undefined = now.find((x) => x.name === t.name);
    if (!same) continue;
    // A name that is a field of its own again is read as one.
    const shown = new Set(same.fields.map((f) => f.name)), named = new Set(same.fields.flatMap((f) => (f.moved ?? []).map((o) => o.name)));
    for (const f of t.fields) {
      const olds = (f.moved ?? []).filter((o) => !shown.has(o.name) && !named.has(o.name));
      const at = same.fields.find((x) => x.name === f.name || x.moved?.at(-1)?.name === f.name);
      if (!olds.length || !at || at.works || olds.some((o) => fits(o, at) === "none")) continue;
      const mine = out.get(t.name) ?? new Map<string, TableField[]>();
      out.set(t.name, mine.set(at.name, [...(at.moved ?? []), ...olds]));
    }
  }
  return withMoves(after, out);
}
