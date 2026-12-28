// An app's tables in Mini's launcher and its search (docs/design/builder-app-surfaces.md "Everywhere in Mini"). Everything here
// follows from the declaration (records.ts): the model writes nothing for it. The package gains
//
//   launcher.commands   "Search customers" (a screen) and "Add a customer" (the form of the add action), per table
//   launcher.search     the same action, asked by Mini's own search once the person lets it look in this app
//   <app>.launcher.records.v1   the action that answers both: rows with a second line, tags, every field in words and what can
//                       be done with a record. It only reads. What changes a record is the table's own actions.
//   <app>.launcher.undo.v1      takes out again what the person just added (`undoAdded`)
//
// What was typed can be a record too: "Ana Ruiz, call Friday, Talking" (quickWords.ts, docs/design/builder-quick-add.md). The
// answer then has one row more, which says all that was understood. Only a press on it adds anything, through the add action.
//
// `recordScreens` is serialised into worker.js with `toString()`, so it may reference nothing outside its own body. A record's
// text is the person's, or a file's, or another app's: it is cut and cleaned until Mini takes every row (sdk/types/launcher.ts).
// Pure: no DOM, no Preact.
import { mustGive } from "./fieldRules";
import type { recordWords } from "./openRecord";
import type { QuickRead, quickWords } from "./quickWords";
import type { AppRecord, kvRecordStore, RecordWorkerConfig, recordTools, SharedReader, TableField, TableSpec } from "./records";

export const LAUNCH_LIMITS = {
  /** Commands of one app; the other tables are reached through "Search everything". */
  commands: 6,
  /** Rows of one answer. */
  page: 40,
  /** Rows of one table where every table is searched at once. */
  perTable: 8,
  /** Characters of an answer, well under Mini's 512 KB whatever they are written in. */
  answer: 120_000,
  /** A longer record is changed in the app, not in a form here. */
  form: 12_000,
  /** Characters of the long texts beside the list. */
  detail: 1200,
  /** A choice of more words than this, or of longer ones, is set in the form. */
  marks: 6,
  markWord: 24,
  /** Characters of a question. A longer one is no search, and cut short it would add half of what was typed. */
  typed: 500,
  /** An app that was added to this long ago may offer to add a line that does not name it (ms). */
  lately: 14 * 24 * 60 * 60 * 1000,
  /** How long an addition can be taken back, as long as Mini offers it (ms). */
  undo: 10 * 60 * 1000,
} as const;

export const launcherActionId = (ns: string): string => `${ns}.launcher.records.v1`;
export const launcherUndoId = (ns: string): string => `${ns}.launcher.undo.v1`;

/** Characters that draw nothing or turn the text around: Mini refuses a manifest whose titles hold one. */
const HIDDEN = /[\u180b-\u180f\u00ad\u061c\u115f\u1160\u200b-\u200f\u2028-\u202e\u2060-\u2069\u2800\u3164\ufeff\uffa0]/g;
/** One line for the manifest, without half a character at its end; "" when nothing of it can be seen. */
const line = (v: string, max: number): string => {
  const s = v.replace(HIDDEN, "").replace(/[\s\p{Cc}]+/gu, " ").replace(/\p{Cs}/gu, "").trim();
  let out = "";
  for (const ch of s) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(out) ? out.trim() : "";
};
const an = (word: string) => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);
const words = (name: string) => name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The tables in the order the app itself works with them: how often its script uses each one's handle
 * (`const leads = mini.table("leads")`), then as they are declared.
 */
export function busiestFirst(tables: readonly TableSpec[], html: string): TableSpec[] {
  const uses = (t: TableSpec): number => {
    const named = new RegExp(`(?:([\\w$]+)\\s*=\\s*)?mini\\s*\\.\\s*table\\s*\\(\\s*["'\`]${t.name}["'\`]\\s*\\)`, "gi");
    let n = 0;
    for (const m of html.matchAll(named)) n += 1 + (m[1] ? html.split(new RegExp(`(?<![\\w$.])${m[1].replace(/\$/g, "\\$")}\\s*\\.`)).length - 1 : 0);
    return n;
  };
  return tables.map((t, i) => ({ t, i, n: uses(t) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.t);
}

/** "Add a customer". A table where nothing must be given has no form of its own accord, so the command asks for what names it. */
function addCommand(t: TableSpec, action: string): Record<string, unknown> {
  const one = line(t.one, 40) || words(t.name);
  const asked = t.fields.some(mustGive) ? [] : [t.title, ...t.fields.filter((f) => f.name !== t.title && !f.works && ["text", "number", "email", "url", "date"].includes(f.type)).map((f) => f.name)].slice(0, 3);
  return {
    id: `add-${t.name}`,
    title: `Add ${an(one)}`,
    icon: "plus",
    keywords: [`new ${line(one, 34)}`, `create ${line(one, 32)}`],
    mode: "run",
    action,
    ...(asked.length ? { arguments: asked.map((name, i) => ({ name, title: capital(t.fields.find((f) => f.name === name)?.label ?? words(name)), ...(i === 0 ? { required: true } : {}) })) } : {}),
  };
}

/** What the tables add to an app's manifest: the action and the `launcher` block (crates/mini-contract/src/launcher.rs). */
export function launcherManifest(ns: string, app: string, tables: readonly TableSpec[], html: string): { actions: Record<string, unknown>[]; launcher: Record<string, unknown> } | null {
  if (tables.length === 0) return null;
  const action = launcherActionId(ns);
  const name = line(app, 30) || "the app";
  const searchOf = (t: TableSpec) => {
    const many = line(t.many, 40) || words(t.name);
    return {
      id: `search-${t.name}`,
      title: `Search ${many}`,
      icon: "search",
      keywords: [`find ${line(t.one, 34) || words(t.name)}`],
      mode: "screen",
      action,
      input: { table: t.name },
    };
  };
  const order = busiestFirst(tables, html);
  const both = order.flatMap((t) => [searchOf(t), addCommand(t, `${ns}.${t.name}.add.v1`)]);
  const everything = { id: "search-all", title: `Search everything in ${name}`, icon: "search", keywords: order.map((t) => line(t.many, 40) || words(t.name)).slice(0, 12), mode: "screen", action };
  return {
    actions: [{
      id: action,
      title: `Find in ${name}`,
      description: `Answers Mini's own launcher and search with the ${tables.map((t) => t.many).join(", ")} of ${name}. To read them, use the list actions.`,
      input: {
        type: "object",
        properties: {
          query: { type: "string", maxLength: LAUNCH_LIMITS.typed, description: "Words to look for in any field" },
          table: { type: "string", enum: tables.map((t) => t.name), description: "Only these. Without it: all of them" },
          cursor: { type: "string", maxLength: 12, description: "The next page, as the last answer gave it" },
        },
        additionalProperties: false,
      },
      output: { type: "object" },
      sideEffect: "none",
      handler: "worker",
    }, {
      id: launcherUndoId(ns),
      title: `Undo adding to ${name}`,
      description: `Takes out again what the person just added to ${name} from Mini. Only for the person, for ten minutes, and only while it is as it was added. Mini's Undo fills this in. To remove anything else, use the remove actions.`,
      input: {
        type: "object",
        properties: { table: { type: "string", enum: tables.map((t) => t.name), description: "What it is" }, id: { type: "string", minLength: 1, maxLength: 200, description: "Its id, as the add action gave it" } },
        required: ["table", "id"],
        additionalProperties: false,
      },
      output: { type: "object" },
      sideEffect: "local",
      handler: "worker",
    }],
    launcher: { commands: both.length <= LAUNCH_LIMITS.commands ? both : [...both.slice(0, LAUNCH_LIMITS.commands - 1), everything], search: { action, title: name } },
  };
}

/** The sentence for the person before they add the app (surfaces.ts `surfaceNotes`). */
export const launcherNote = (tables: readonly TableSpec[]): string[] => (tables.length ? [`You can look for its ${tables.length === 1 ? tables[0]?.many : "records"} from Mini's search, and open, add or change one there without opening the app first.`] : []);

// ---- the worker --------------------------------------------------------------------------------------

export interface LaunchWorkerConfig {
  action: string;
  /** The package can change shared records, with its `-shared` actions (records.ts `sharedManifestActions`). */
  shares: boolean;
  records: RecordWorkerConfig;
  limits: typeof LAUNCH_LIMITS;
}
type WorkerCtx = { actor?: { kind?: string }; cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown> };
type Row = Record<string, unknown>;

export function recordScreens(cfg: LaunchWorkerConfig, tools: ReturnType<typeof recordTools>, makeStore: typeof kvRecordStore, words: ReturnType<typeof recordWords>, read: ReturnType<typeof quickWords>): Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>> {
  const { tables, app } = cfg.records;
  const { cap, an } = words;
  const label = (f: TableField) => one(words.label(f), 40) || "Field";
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  /** One line that Mini takes: no control or turned-around characters, no half character, and "" when nothing of it can be seen. */
  const one = (v: unknown, max: number): string => {
    let out = "";
    for (const ch of tools.text(v, max * 4, false)) {
      const c = ch.codePointAt(0) ?? 0;
      if ((c >= 0x7f && c < 0xa0) || c === 0x200b || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff || (c >= 0xd800 && c < 0xe000)) continue;
      if (out.length + ch.length > max - 1) {
        out += "\u2026";
        break;
      }
      out += ch;
    }
    out = out.trim();
    return /[^\s\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200c-\u200f\u2800\u3164\ufe00-\ufe0f\uffa0]/.test(out.replace(/[\udb40][\udc00-\udfff]/g, "")) ? out : "";
  };

  type Rows = (table: string, slim?: boolean) => Promise<AppRecord[]>;
  /** A field in words: a link by the name of what it links to, a day as a person writes it. */
  const said = (f: TableField, r: Row, linked: Map<string, Map<string, AppRecord>>): string =>
    words.said(f, r, (table, id) => {
      const to = tables.find((t) => t.name === table);
      const target = linked.get(table)?.get(id);
      return to && target ? tools.title(to, target) : "";
    });

  const cards = async (t: TableSpec, rowsOf: Rows, linked: Map<string, Map<string, AppRecord>>, query: string, copy: SharedReader | null) => {
    const own = await rowsOf(t.name);
    // Searching every table, a full one is not read a second time for the names in it, nor at all for a table with nothing in it.
    if (tables.some((o) => o.fields.some((f) => f.type === "link" && f.table === t.name))) linked.set(t.name, new Map(own.map((r) => [r.id, { id: r.id, [t.title]: r[t.title] } as AppRecord])));
    if (own.length > 0) for (const f of t.fields) if (f.type === "link" && f.table && !linked.has(f.table)) linked.set(f.table, new Map((await rowsOf(f.table, true)).map((r) => [r.id, r])));
    const wanted = fold(query).split(/\s+/).filter(Boolean);
    const at = (title: string): number => {
      const s = fold(title);
      const q = wanted.join(" ");
      return !q ? 0 : s.startsWith(q) ? 3 : s.includes(` ${q}`) ? 2 : wanted.every((w) => s.includes(w)) ? 1 : 0;
    };
    const find = (wanted: string[]) => own
      .filter((r) => {
        // Archived ones are out of the way until someone looks for something.
        if (wanted.length === 0) return !tools.old(r);
        const hay = fold(t.fields.map((f) => (f.type === "yesno" ? (r[f.name] === true ? tools.say(f) : "") : said(f, r, linked))).join(" "));
        return wanted.every((w) => hay.includes(w));
      })
      .map((r) => ({ r, n: at(tools.title(t, r)) }))
      .sort((a, b) => Number(!!tools.old(a.r)) - Number(!!tools.old(b.r)) || b.n - a.n || b.r.updatedAt - a.r.updatedAt || (a.r.id < b.r.id ? -1 : 1))
      .map((x) => x.r);
    return { own, find: (q: string) => find(fold(q).split(/\s+/).filter(Boolean)), found: find(wanted), card: (r: AppRecord) => card(t, r, linked, copy && (copy.live() ? "now" : "kept")) };
  };

  /** What the buttons of a row call. Shared records have actions of their own; without them a row only opens and copies. */
  const verbs = (t: TableSpec, shared: boolean) => {
    const ids = cfg.records.ids[t.name];
    if (!ids || (shared && !cfg.shares)) return null;
    const own = (verb: string) => ids.list.replace(/list\.v1$/, `${verb}-shared.v1`);
    return shared ? { add: own("change"), change: own("change"), remove: own("remove") } : { add: ids.add, change: ids.update, remove: ids.remove };
  };

  const card = (t: TableSpec, r: AppRecord, linked: Map<string, Map<string, AppRecord>>, shared: "now" | "kept" | null): Row => {
    const name = tools.title(t, r);
    const title = one(name, 200) || `${cap(one(t.one, 40) || "record")} without ${an(tools.say(t.fields.find((f) => f.name === t.title) ?? t.title))}`;
    const filled = t.fields.map((f) => ({ f, v: said(f, r, linked) })).filter((x) => x.v !== "");
    const rest = filled.filter((x) => x.f.name !== t.title && !["choice", "yesno", "long", "file"].includes(x.f.type));
    // The second line: what it belongs to first, then what comes first in the declaration. A bare number or day needs its name.
    const second = [...rest.filter((x) => x.f.type === "link" || x.f.type === "record"), ...rest.filter((x) => x.f.type !== "link" && x.f.type !== "record")]
      .slice(0, 3)
      .map((x) => one(x.f.type === "number" || x.f.type === "date" || x.f.type === "datetime" ? `${label(x.f)} ${x.v}` : x.v, 90))
      .filter(Boolean)
      .join(" \u00b7 ");
    const tags = [
      ...(tools.old(r) ? ["Archived"] : []),
      ...filled.filter((x) => x.f.type === "choice" && x.f.name !== t.title).map((x) => one(x.v, 40)),
      ...filled.filter((x) => x.f.type === "yesno" && r[x.f.name] === true).map((x) => label(x.f)),
    ].filter(Boolean).slice(0, 3).map((text) => ({ text }));
    const long = filled.filter((x) => x.f.type === "long");
    const text = long.map((x) => (long.length > 1 ? `${label(x.f)}\n${x.v}` : x.v)).join("\n\n");
    // The title is over it already, unless it was too long to be shown whole.
    const facts = filled.filter((x) => x.f.type !== "long" && !(x.f.name === t.title && title === name)).map((x) => ({ label: label(x.f), value: one(x.v, 300) })).filter((x) => x.value).slice(0, shared ? 19 : 20);
    if (shared === "kept") facts.push({ label: "Shared", value: one(`As it was when ${app} was last open here`, 300) });

    const use = verbs(t, !!shared);
    const actions: Row[] = [{ do: "open", title: one(`Open ${t.one}`, 60), icon: "right", view: "main", params: { table: t.name, record: r.id } }];
    const settable = t.fields.filter((f) => f.type !== "file" && !f.works);
    if (use && JSON.stringify(r).length <= cfg.limits.form) {
      const now: Row = { id: r.id };
      for (const f of settable) {
        const v = r[f.name];
        if (v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) continue;
        // A link is shown by name where that is enough to find it again.
        const same = f.type === "link" && v ? Array.from(linked.get(String(f.table))?.values() ?? []).filter((o) => fold(said(f, { [f.name]: o.id }, linked)) === fold(said(f, r, linked))).length : 0;
        now[f.name] = f.type === "record" || (same === 1 && said(f, r, linked)) ? said(f, r, linked) : v;
      }
      actions.push({ do: "form", title: one(`Edit ${t.one}`, 60), icon: "edit", key: "Mod+E", action: use.change, input: now, after: "refresh" });
    }
    if (use) {
      const { marks, markWord } = cfg.limits;
      const choice = settable.find((f) => f.type === "choice" && (f.options ?? []).length <= marks && (f.options ?? []).every((o) => o.length <= markWord));
      for (const o of choice?.options ?? []) if (choice && o !== r[choice.name] && one(o, markWord + 1)) actions.push({ do: "run", title: `Mark as ${one(o, markWord + 1)}`, icon: "check", section: label(choice), action: use.change, input: { id: r.id, [choice.name]: o }, after: "refresh" });
      const yes = settable.find((f) => f.type === "yesno");
      if (yes) actions.push({ do: "run", title: `Mark as ${r[yes.name] === true ? "not " : ""}${one(tools.say(yes), 40)}`, icon: "check", action: use.change, input: { id: r.id, [yes.name]: r[yes.name] !== true }, after: "refresh" });
    }
    if (name) actions.push({ do: "copy", title: one(`Copy ${tools.say(t.fields.find((f) => f.name === t.title) ?? t.title)}`, 60), icon: "copy", key: "Mod+Shift+C", text: name });
    const mail = filled.find((x) => x.f.type === "email" && x.f.name !== t.title);
    if (mail) actions.push({ do: "copy", title: one(`Copy ${tools.say(mail.f)}`, 60), icon: "copy", text: mail.v });
    const site = filled.find((x) => x.f.type === "url");
    if (site) actions.push(/^https?:\/\/[^\s]+$/i.test(site.v) && site.v.length <= 2000 ? { do: "link", title: one(`Open ${tools.say(site.f)}`, 60), icon: "link", url: site.v } : { do: "copy", title: one(`Copy ${tools.say(site.f)}`, 60), icon: "copy", text: site.v });
    if (use) actions.push({ do: "run", title: one(`Delete ${t.one}`, 60), icon: "trash", tone: "danger", action: use.remove, input: { id: r.id }, after: "refresh" });

    const short = text.length > cfg.limits.detail ? `${Array.from(text.slice(0, cfg.limits.detail)).slice(0, -1).join("")}\u2026` : text;
    return {
      id: `${t.name}:${r.id}`.slice(0, 200),
      title,
      ...(second ? { subtitle: second } : {}),
      ...(tags.length ? { tags } : {}),
      detail: { ...(short ? { text: short } : {}), facts },
      actions,
    };
  };

  /** The row that adds one, filled with what was typed where that can name it. */
  const adder = (t: TableSpec, typed: string, shared: boolean): Row[] => {
    const use = verbs(t, shared);
    const named = t.fields.find((f) => f.name === t.title);
    const name = typed && named && ["text", "long"].includes(named.type) ? one(typed, 80) : "";
    if (!use || (typed && !name)) return [];
    return [{
      id: `add:${t.name}`,
      title: name ? one(`Add \u201c${name}\u201d as ${an(t.one)}`, 200) : one(`Add ${an(t.one)}`, 200),
      icon: "plus",
      actions: [{ do: "form", title: one(`Add ${an(t.one)}`, 60), icon: "plus", action: use.add, ...(name ? { input: { [t.title]: name } } : {}), after: "refresh" }],
    }];
  };

  /** What was typed as a record of `t`: null where nothing in it can be one, or its action cannot be called from here. */
  const readAs = async (t: TableSpec, typed: string, rowsOf: Rows, linked: Map<string, Map<string, AppRecord>>, shared: boolean): Promise<QuickRead | null> => {
    if (!typed || !verbs(t, shared)) return null;
    for (const f of t.fields) if (f.type === "link" && f.table && !linked.has(f.table)) linked.set(f.table, new Map((await rowsOf(f.table, true)).map((r) => [r.id, r])));
    return read(t, typed, { app, now: new Date(), names: (table) => {
      const to = tables.find((o) => o.name === table);
      return to ? Array.from(linked.get(table)?.values() ?? []).map((r) => tools.title(to, r)) : [];
    } });
  };
  /**
   * The row that adds it. With something missing a press opens the form, filled in with the rest. `own`: the records there are. One
   * that has the same where no two may is shown instead, since adding would only be refused.
   */
  const quickRow = (t: TableSpec, got: QuickRead, own: AppRecord[], shared: boolean): Row | null => {
    const use = verbs(t, shared), name = one(got.name, 120);
    if (!use || (!name && got.said.length === 0)) return null;
    const there = own.find((r) => t.fields.some((f) => f.unique && got.values[f.name] !== undefined && fold(String(r[f.name] ?? "")).trim() === fold(String(got.values[f.name])).trim()));
    if (there) return { id: `quick:${t.name}`, title: one(`Already in ${app}: ${tools.title(t, there) || t.one}`, 200), subtitle: one(`No two ${t.many} can have the same ${t.fields.filter((f) => f.unique).map((f) => tools.say(f)).join(" or ")}`, 200), icon: "info", actions: [{ do: "open", title: one(`Open ${t.one}`, 60), icon: "right", view: "main", params: { table: t.name, record: there.id } }] };
    const again = name !== "" && own.some((r) => fold(tools.title(t, r)) === fold(got.name));
    const lacks = got.missing.map((f) => tools.say(f)).slice(0, 3).join(", ");
    const facts = got.said.map((x) => ({ label: one(x.label, 40) || "Field", value: one(x.value, 300) })).filter((x) => x.value);
    const second = [
      ...facts.map((x) => one(`${x.label} ${x.value}`, 80)),
      ...(lacks ? [`Still needs: ${lacks}`] : []),
      ...(again ? [`There is already ${an(t.one)} with this name`] : []),
    ].join(" \u00b7 ");
    // The form's own button says this too.
    const form: Row = { do: "form", title: one(lacks ? `Add ${an(t.one)}` : "Add with changes", 60), icon: "edit", action: use.add, input: got.values };
    return {
      id: `quick:${t.name}`,
      title: name ? one(`Add to ${one(app, 60)}: ${name}`, 200) : one(`Add ${an(t.one)} to ${app}`, 200),
      ...(second ? { subtitle: one(second, 290) } : {}),
      icon: "plus",
      detail: { facts: [...(name ? [{ label: one(cap(t.one), 40) || "Name", value: one(got.name, 300) }] : []), ...facts].slice(0, 20) },
      actions: lacks ? [form] : [{ do: "run", title: one(`Add ${an(t.one)}`, 60), icon: "plus", action: use.add, input: got.values }, form],
    };
  };

  return {
    /** The person's Undo of an addition: the record goes only as it was added, so nothing done to it since is lost. */
    [cfg.records.undo]: async (input, ctx) => {
      const q = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Row;
      if (ctx.actor?.kind !== "user") throw new Error("Only the person can undo this. To remove a record, use its remove action.");
      const t = tables.find((o) => o.name === q.table);
      const key = `${cfg.records.prefix}${t?.name}:${String(q.id)}`;
      const r = t && typeof q.id === "string" && q.id ? tools.read(t, ((await ctx.cap("storage.kv", "get", { key })) as { value?: unknown } | null)?.value) : null;
      if (!t || !r) throw new Error(`It is no longer in ${app}.`);
      if (r.updatedAt !== r.createdAt) throw new Error(`This ${t.one} was changed since, so it was left as it is.`);
      if (Date.now() - r.createdAt > cfg.limits.undo) throw new Error(`This ${t.one} was added a while ago. Open ${app} to remove it.`);
      for (const o of tables) for (const f of o.fields) if (f.type === "link" && f.table === t.name && (await makeStore(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.records.prefix).load(o.name, (v) => tools.read(o, v)?.[f.name] === r.id)).some(Boolean)) throw new Error(`Some ${o.many} belong to this ${t.one} now, so it was left as it is.`);
      await ctx.cap("storage.kv", "delete", { key });
      return { message: `Took ${(t.fields.some((f) => f.name === t.title && (f.type === "text" || f.type === "long")) && one(tools.title(t, r), 80)) || `the ${t.one}`} out of ${app} again.` };
    },
    [cfg.action]: async (input, ctx) => {
      const q = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Row;
      const typed = typeof q.query === "string" ? tools.text(q.query, cfg.limits.typed, false) : "";
      const skip = typeof q.cursor === "string" && /^\d{1,6}$/.test(q.cursor) ? Number(q.cursor) : 0;
      const only = q.table === undefined || q.table === null || q.table === "" ? null : tables.find((t) => t.name === String(q.table).toLowerCase());
      if (only === undefined) throw new Error(`${app} keeps no list of that name.`);
      const store = makeStore(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.records.prefix, undefined, cfg.records.team);
      const copy = await store.shared();
      /**
       * One full table at a time, and of a table that is only linked to (`slim`) just what names a record: a worker could not hold
       * several full ones whole (records.ts `recordActions`).
       */
      const rowsOf: Rows = async (name, slim) => {
        const t = tables.find((o) => o.name === name);
        if (!t) return [];
        const take = (saved: unknown) => {
          const r = tools.read(t, saved);
          return !r ? r : slim ? { id: r.id, [t.title]: r[t.title] } : tools.work(t, r);
        };
        return ((copy ? (await copy(name)).map(take) : await store.load(name, take)) as Array<AppRecord | null>).filter((r): r is AppRecord => r !== null);
      };
      const linked = new Map<string, Map<string, AppRecord>>();
      let size = 0;
      /** As many as fit in one answer; the next page starts after them. */
      const fill = (list: AppRecord[], from: number, max: number, make: (r: AppRecord) => Row): Row[] => {
        const out: Row[] = [];
        for (const r of list.slice(from, from + max)) {
          if (size > cfg.limits.answer) break;
          const row = make(r);
          size += JSON.stringify(row).length;
          out.push(row);
        }
        return out;
      };

      if (only) {
        const { own, found, card: make } = await cards(only, rowsOf, linked, typed, copy);
        const items = fill(found, skip, cfg.limits.page, make);
        const end = skip + items.length >= found.length;
        const exact = found.some((r) => fold(tools.title(only, r)) === fold(typed));
        const got = end && !exact ? await readAs(only, typed, rowsOf, linked, !!copy) : null;
        const quick = got && (got.said.length > 0 || got.named) ? quickRow(only, got, own, !!copy) : null;
        if (end && (typed ? !exact : found.length === 0)) items.push(...(quick ? [quick] : adder(only, typed, !!copy)));
        const many = one(only.many, 40) || "records";
        return {
          screen: "list", search: "app", placeholder: `Search ${many}`, items,
          empty: { title: typed ? `No ${many} match` : `No ${many} yet`, text: one(typed ? "Try fewer words." : `Open ${app} to add one.`, 300) },
          ...(end ? {} : { next: String(skip + items.length) }),
        };
      }

      const sections: Row[] = [];
      // At most one row that adds, in the table the line fits best; the first of the app's where it fits several.
      let best: { n: number; row: Row; offer: boolean } | null = null;
      for (const t of tables) {
        const { own, find, found: all, card: make } = await cards(t, rowsOf, linked, typed, copy);
        const got = await readAs(t, typed, rowsOf, linked, !!copy);
        // "customer Kim" may mean the one there is, who is shown before a row that would add another.
        const found = all.length === 0 && got?.named && got.name && got.said.length === 0 ? find(got.name) : all;
        const n = got ? (got.named ? 100 : 0) + (got.fits ? 10 : 0) + got.matched - got.missing.length : 0;
        if (got && (!best || n > best.n) && (got.named || got.said.length > 0)) {
          const row = quickRow(t, got, own, !!copy);
          // Not named: only an app that is in use, and only for a line it understood.
          if (row) best = { n, row, offer: got.named || (got.fits && own.some((r) => r.createdAt > Date.now() - cfg.limits.lately)) };
        }
        const items = fill(found, 0, cfg.limits.perTable, make);
        const more = found.length - items.length;
        const title = one(cap(t.many), 40) || "Records";
        if (items.length) sections.push({ title: more > 0 ? `${title} (${items.length} of ${found.length})` : title, items });
      }
      const add = tables.flatMap((t) => adder(t, "", !!copy));
      if (!typed && add.length) sections.push({ title: "Add", items: add });
      if (best?.offer) sections.push({ title: "Add", items: [best.row] });
      // Not sure enough to stand among everything Mini found. In here, with nothing else to show, it is one button away.
      const instead = best && !best.offer ? { action: (best.row.actions as Row[])[0] } : {};
      return { screen: "list", search: "app", placeholder: one(`Search ${app}`, 60), sections, empty: { ...instead, title: typed ? "Nothing matches" : "Nothing here yet", text: one(best ? [best.row.title, best.row.subtitle].filter(Boolean).join(" \u00b7 ") : typed ? "Try fewer words." : `Open ${app} to add something.`, 300) } };
    },
  };
}
