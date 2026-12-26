// The apps a person made themselves (Builder), as Recipes offers them: what each of their tables keeps, in the words of the app's own
// declaration, and its actions with plain titles. All of it is read from the host's list of actions, where an app made in Builder says
// `x-record` beside its list (apps/builder/src/core/app/records.ts `recordWords`). An app's words are text to show, nothing more:
// they are cut to one short line, and a table that does not say itself in the expected shape is not offered. Pure.
import { keyLabel } from "./readable";

/** An action as the host lists it. */
export interface MadeAction { id: string; appId?: unknown; appName?: unknown; sideEffect?: unknown; input?: unknown; output?: unknown }
export type MadeType = "text" | "long" | "number" | "date" | "datetime" | "yesno" | "choice" | "link" | "email" | "url" | "list";
export interface MadeField { name: string; /** "next contact" */ words: string; type: MadeType; options?: string[] }
export interface MadeTable {
  appId: string; app: string; table: string;
  /** "customer", "customers". */
  one: string; many: string;
  /** The field that names a record. */
  title: string;
  /** The action that lists them. */
  list: string;
  fields: MadeField[];
}

const TYPES: ReadonlySet<string> = new Set(["text", "long", "number", "date", "datetime", "yesno", "choice", "link", "email", "url", "list"]);
const LIST = /^([a-z][\w-]*(?:\.[\w-]+)*)\.list\.v1$/;
const NAME = /^[A-Za-z]\w{0,39}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** One short line of an app's own words. */
export const appLine = (v: unknown, max = 40): string =>
  (typeof v === "string" ? v.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069{}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "") : "");
export const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
export const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const an = (word: string): string => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);

/** "nextStep" is "next step"; "contactNext", as some apps write it, "next contact". */
const wordsOf = (name: string): string => lower(appLine(keyLabel(name))).replace(/^(\w+) next$/, "next $1");

/** Every table a recipe can start on or work with, by app name. */
export function madeTables(actions: readonly MadeAction[]): MadeTable[] {
  const out: MadeTable[] = [];
  for (const a of actions) {
    const m = LIST.exec(a.id), schema = a.output;
    if (!m?.[1] || typeof a.appId !== "string" || a.appId.startsWith("dev.mini.") || a.sideEffect !== "none" || !isRecord(schema)) continue;
    const said = schema["x-record"], props = isRecord(schema.properties) ? schema.properties : {};
    const items = isRecord(props.items) && isRecord(props.items.items) && isRecord(props.items.items.properties) ? props.items.items.properties : {};
    if (!isRecord(said) || !isRecord(said.fields) || !["createdAt", "updatedAt"].every((k) => isRecord(items[k]) && items[k].type === "integer")) continue;
    const one = lower(appLine(said.one)), many = lower(appLine(said.many)), title = appLine(said.title);
    const takes = isRecord(a.input) && isRecord(a.input.properties) ? a.input.properties : {};
    const fields = Object.entries(said.fields).flatMap(([name, type]): MadeField[] => {
      // a field with the name of a record's own time hides it, so such a table can't be watched
      if (!NAME.test(name) || typeof type !== "string" || !TYPES.has(type)) return [];
      const choices = type === "choice" && isRecord(takes[name]) && Array.isArray(takes[name].enum) ? takes[name].enum.filter((o): o is string => typeof o === "string").slice(0, 24) : undefined;
      return [{ name, words: wordsOf(name), type: type as MadeType, ...(choices ? { options: choices } : {}) }];
    });
    if (!one || !many || !fields.some((f) => f.name === title) || fields.some((f) => f.name === "createdAt" || f.name === "updatedAt")) continue;
    out.push({ appId: a.appId, app: appLine(a.appName) || upper(a.appId.split(".").pop() ?? a.appId), table: m[1].split(".").pop() ?? "", one, many, title, list: a.id, fields });
  }
  return out.sort((a, b) => a.app.localeCompare(b.app));
}

/** The other actions of the same table: `customers.add.v1` from `customers.list.v1`. */
export const besideList = (list: string, verb: "add" | "update" | "import" | "change-shared"): string => list.replace(/list\.v1$/, `${verb}.v1`);

/** Actions of a made app that Mini calls by itself (its widget, its reminders, its rows in the launcher): no step a person would pick. */
const INNER = /\.(?:widget|reminders|launcher\.\w+)\.v1$/;

/**
 * What the step picker calls a made app's actions, under the app's own name: "Add a customer". `null`: one it does not offer.
 * Undefined for any other app's, which keeps its own title.
 */
export function madeTitle(action: Pick<MadeAction, "id" | "appId">, tables: readonly MadeTable[]): string | null | undefined {
  const own = tables.filter((t) => t.appId === action.appId);
  if (!own.length) return undefined;
  const t = own.find((x) => action.id.startsWith(x.list.replace(/list\.v1$/, "")));
  if (!t) return INNER.test(action.id) ? null : undefined;
  switch (action.id.slice(t.list.length - "list.v1".length)) {
    case "list.v1": return `Find ${t.many}`;
    case "add.v1": return `Add ${an(t.one)}`;
    case "update.v1": return `Change ${an(t.one)}`;
    case "remove.v1": return `Remove ${an(t.one)}`;
    case "import.v1": return `Add many ${t.many} at once`;
    case "change-shared.v1": return `Add or change a shared ${t.one}`;
    case "remove-shared.v1": return `Remove a shared ${t.one}`;
    default: return undefined;
  }
}
/** The actions as the host lists them, the ones of made apps under those titles. The ones left out of the picker keep their own. */
export function nameMade<A extends MadeAction & { title: string }>(actions: readonly A[]): A[] {
  const tables = madeTables(actions);
  return actions.map((a) => { const title = tables.length ? madeTitle(a, tables) : undefined; return title ? { ...a, title } : a; });
}
