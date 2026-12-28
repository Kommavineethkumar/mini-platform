// What a made app reads from the person's other apps, as they chose it (docs/design/builder-app-sources.md). Mini's grant for
// `mini.use` is for a whole action ("List notes from Notes": every note, for ever). Here the person narrows it for each app:
// pinned notes, one column, one folder, times without words, or nothing at all.
//
// The choice is kept in the app's own storage under `SOURCES_PREFIX`, beside `ls:` and the records, so neither localStorage nor
// `mini.table` can name its key, and runtime.ts gives the page's code no other way to it. The gate stands around `mini.use` in the
// page, its jobs and its tools: it sets or intersects what is asked for AND filters what comes back, whatever the model's code
// asks. One entry for each action (`reads`); an action with no entry for the choice is refused, and so is everything while the
// choice cannot be read. This is Builder's runtime keeping it, in the app's own page and worker. Mini's host still grants the
// whole action.
//
// The gate is in every app that uses `mini.use`, whatever the Labs switch says, so an update never drops a choice. The switch
// decides whether the panel (sourcesPanel.ts) is offered; an app that has a choice always shows it.
//
// The rules, the gate and the panel are serialised with `toString()`: none may reference anything outside its own body.
// Pure: no DOM at module level, no Preact.
import { actionIdOk, type CatalogAction, MAX_USES, usedActions } from "./crossApp";
import { pagelessMini } from "./jobs";
import { bootSources } from "./sourcesPanel";
import { sourcesPackaging } from "./sourcesSwitch";

/** kv prefix of the choices, one key for each app read from. Outside `ls:` and `tb:`, so the app's code cannot name it. */
export const SOURCES_PREFIX = "mb:reads:";

/** What the person chose for one app. `off` keeps what was there before, for turning it on again. */
export interface SourceChoice {
  how: string;
  /** Notes: the word or #tag. */
  word?: string;
  /** Notes: the notes that were picked. */
  ids?: string[];
  /** Board: the column's id, when it was picked from the board, and its name; or the label. */
  id?: string;
  name?: string;
  /** Files: the folder, from the workspace folder. */
  path?: string;
  was?: SourceChoice;
  /** When it was chosen (ms), so the page that loads again right after can say so. */
  at?: number;
}

/** One app the made app reads from. */
export interface SourceApp {
  /** Its actions' own prefix, which is also its key in storage. */
  ns: string;
  name: string;
  ids: string[];
  /** What each action is called, in the order of `ids`. */
  titles: string[];
}

export interface SourceConfig {
  prefix: string;
  apps: SourceApp[];
  /** Offer the panel. False: only for an app that already has a choice. */
  offer: boolean;
}

type Row = Record<string, unknown>;
export interface ReadCall {
  c: SourceChoice;
  /** What the app asked for, as plain data. */
  input: Row;
  /** The ids of the things chosen, for a read that has `ids`. */
  ids: Set<string>;
  /** The refusal. */
  no: () => Error;
}
/** How one action is narrowed. An action without an entry, or without the choice in `by`, is refused while a choice is on. */
export interface ReadRule {
  /** The choices it can be narrowed by, as words. */
  by: string;
  /** The choices for which it needs the ids of what was chosen, read first with `list` when the choice does not name them. */
  ids?: string;
  /** What is sent. It may refuse. Absent: what the app asked. */
  in?(k: ReadCall): Row;
  /** What the app gets, made from fields that say nothing of what was left out. It may refuse. */
  out(k: ReadCall, answer: Row): Row;
  /** Another sentence for a failure whose own words name what was left out. */
  failed?(k: ReadCall, err: unknown): unknown;
}
export interface AppRules {
  /** The action that lists the things a choice is about, what to send for all of them, and where its answer has them. */
  list?: { id: string; most: number; rows: string };
  /** The choices that name the ids themselves. */
  named?: string;
  ok(c: SourceChoice): boolean;
  reads: Record<string, ReadRule>;
}

// ---- the rules: one function for each app, so that a page carries only those of the apps it reads -----------------------

export function notesRules(): AppRules {
  const all = "pinned word picked";
  const list = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const most = (v: unknown, usual: number, max: number) => (typeof v === "number" && v >= 1 ? Math.min(Math.floor(v), max) : usual);
  const fits = (c: SourceChoice, n: Row): boolean => {
    if (c.how === "pinned") return n.pinned === true;
    if (c.how === "picked") return !!c.ids?.includes(text(n.id));
    const words = `${text(n.title)}\n${text(n.text)}`.toLowerCase();
    const word = (c.word ?? "").trim().toLowerCase();
    if (!word.startsWith("#")) return words.includes(word);
    // A tag as Notes reads one: after a space or a bracket, and not the start of a longer one.
    for (let at = words.indexOf(word); at >= 0; at = words.indexOf(word, at + 1)) {
      if ((at === 0 || /[\s(]/.test(words[at - 1] ?? "")) && !/^[\p{L}\p{N}_-]/u.test(words.slice(at + word.length))) return true;
    }
    return false;
  };
  const named = (k: ReadCall) => {
    if (!k.ids.has(text(k.input.id))) throw k.no();
    return k.input;
  };
  const todos = (k: ReadCall, a: Row) => list(a.todos).filter((t) => k.ids.has(text(t.noteId)));
  return {
    list: { id: "notes.list.v1", most: 2000, rows: "notes" },
    named: "picked",
    ok: (c) => c.how === "pinned" || (c.how === "word" && text(c.word).trim().replace(/^#/, "") !== "") || (c.how === "picked" && Array.isArray(c.ids)),
    reads: {
      "notes.list.v1": {
        by: all,
        in: (k) => ({ ...k.input, total: false, limit: 2000, ...(k.c.how === "pinned" ? { pinned: true } : {}) }),
        out: (k, a) => {
          const notes = list(a.notes).filter((n) => fits(k.c, n));
          return { notes: notes.slice(0, most(k.input.limit, 200, 2000)), ...(k.input.total === true ? { total: notes.length } : {}) };
        },
      },
      "notes.search.v1": { by: all, in: (k) => ({ ...k.input, limit: 200 }), out: (k, a) => ({ notes: list(a.notes).filter((n) => fits(k.c, n)).slice(0, most(k.input.limit, 50, 200)) }) },
      "notes.get.v1": {
        by: all,
        in: (k) => {
          if (k.c.how === "picked" && !k.c.ids?.includes(text(k.input.id))) throw k.no();
          return k.input;
        },
        out: (k, a) => {
          const note = list([a.note])[0];
          if (!note || !fits(k.c, note)) throw k.no();
          return { note };
        },
      },
      "notes.todos.dated.v1": { by: all, ids: all, out: (k, a) => ({ todos: todos(k, a), more: false }) },
      "notes.todos.ticked.v1": { by: all, ids: all, out: (k, a) => ({ todos: todos(k, a), more: false }) },
      "notes.todos.open.v1": {
        by: all,
        ids: all,
        in: (k) => ({ ...k.input, limit: 500 }),
        out: (k, a) => {
          const found = todos(k, a);
          const some = found.slice(0, most(k.input.limit, 200, 500));
          const lines: string[] = [];
          let last: unknown = "";
          for (const t of some) {
            if (t.noteId !== last) lines.push(`${lines.length ? "\n" : ""}### ${text(t.noteTitle)}\n`);
            last = t.noteId;
            lines.push(`- ${text(t.text)}`);
          }
          if (found.length > some.length) lines.push(`\nAnd ${found.length - some.length} more.`);
          return { todos: some, count: found.length, notes: new Set(found.map((t) => t.noteId)).size, text: lines.join("\n") || "No open to-dos." };
        },
      },
      "notes.unchanged.v1": {
        by: all,
        ids: all,
        in: (k) => ({ ...k.input, limit: 200 }),
        out: (k, a) => {
          const found = list(a.notes).filter((n) => k.ids.has(text(n.id)));
          const notes = found.slice(0, most(k.input.limit, 50, 200));
          return { notes, count: found.length, text: notes.map((n) => `- ${text(n.title)}`).join("\n") };
        },
      },
      "notes.meeting.find.v1": {
        by: all,
        ids: all,
        out: (k, a) => {
          const has = (v: unknown) => list([v]).filter((n) => k.ids.has(text(n.noteId)))[0];
          const note = has(a.note), last = has(a.last);
          return { ...(note ? { note } : {}), ...(last ? { last } : {}) };
        },
      },
      "notes.revisions.list.v1": { by: all, ids: all, in: named, out: (_k, a) => ({ revisions: list(a.revisions) }) },
      "notes.export.v1": { by: all, ids: all, in: named, out: (_k, a) => a },
      "notes.about.v1": {
        by: all,
        ids: all,
        out: (k, a) => ({
          subject: a.subject,
          sections: list(a.sections).flatMap((s) => {
            const notes = list(s.notes).filter((n) => k.ids.has(text(n.id)));
            return notes.length ? [{ id: s.id, title: s.title, total: notes.length, notes }] : [];
          }),
        }),
      },
      // Not here, so refused: Trash, backups and exports of everything, what an import would find, and Notes' own widgets.
    },
  };
}

export function boardRules(): AppRules {
  const all = "mine column label";
  const list = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
  const fold = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const isColumn = (c: SourceChoice, id: unknown, name: unknown) => (c.id ? fold(id) === fold(c.id) : fold(name) === fold(c.name));
  const columns = (c: SourceChoice, v: unknown) => list(v).filter((x) => c.how !== "column" || isColumn(c, x.id, x.name));
  /** A task without the titles of the other tasks it waits for. */
  const alone = ({ blockedBy: _titles, ...t }: Row): Row => t;
  const isMe = (v: unknown) => ["", "me", "myself"].includes(fold(v));
  return {
    list: { id: "teamboard.tasks.list.v1", most: 500, rows: "tasks" },
    ok: (c) => c.how === "mine" || ((c.how === "column" || c.how === "label") && fold(c.name) !== ""),
    reads: {
      "teamboard.tasks.list.v1": {
        by: all,
        // The person chose from the board that is open, so an app they narrowed never names another project's.
        in: ({ c, input: { project: _another, ...input } }) => ({
          ...input,
          limit: 500,
          ...(c.how === "mine" ? { assignee: "me" } : {}),
          ...(c.how === "column" ? { column: c.id ?? c.name } : {}),
          ...(c.how === "label" && !fold(input.label) ? { label: c.name } : {}),
        }),
        out: ({ c, input }, a) => {
          const board = (a.board && typeof a.board === "object" ? a.board : {}) as Row;
          const shown = columns(c, board.columns);
          const tasks = list(a.tasks).filter((t) => {
            if (c.how === "mine") return isMe(input.assignee) || fold(t.assignee) === fold(input.assignee);
            if (c.how === "label") return Array.isArray(t.labels) && t.labels.some((l) => fold(l) === fold(c.name));
            return isColumn(c, t.columnId, t.column) && (!fold(input.column) || [fold(t.columnId), fold(t.column)].includes(fold(input.column)));
          });
          const limit = typeof input.limit === "number" && input.limit >= 1 ? Math.min(Math.floor(input.limit), 500) : 200;
          return {
            board: { workspace: board.workspace, project: board.project, columns: shown, ...(shown.some((x) => x.id === board.doneColumn) ? { doneColumn: board.doneColumn } : {}), ...(board.readOnly ? { readOnly: true } : {}) },
            tasks: tasks.slice(0, limit).map(alone),
          };
        },
        failed: ({ c }, err) => (/has no column/i.test(String(err)) ? new Error(`The column ${c.name} is not on the board any more. Choose again under "From your other apps".`) : err),
      },
      "teamboard.task.get.v1": {
        by: all,
        ids: all,
        in: (k) => {
          if (!k.ids.has(String(k.input.id))) throw k.no();
          return k.input;
        },
        out: (k, a) => {
          if (!k.ids.has(String(a.id))) throw k.no();
          return alone(a);
        },
      },
      "teamboard.report.v1": {
        by: "mine",
        in: (k) => {
          if (!isMe(k.input.assignee)) throw k.no();
          return { ...k.input, assignee: "me" };
        },
        out: (_k, a) => a,
      },
      "teamboard.today.list.v1": { by: all, ids: all, out: (k, a) => ({ day: a.day, tasks: list(a.tasks).filter((t) => k.ids.has(String(t.id))).map(alone) }) },
      "teamboard.work.tasks.v1": {
        by: all,
        ids: all,
        out: (k, a) => {
          const tasks = list(a.tasks).filter((t) => k.ids.has(String(t.id))).map(alone);
          return { tasks, total: tasks.length };
        },
      },
      "teamboard.fields.list.v1": { by: all, in: () => ({}), out: ({ c }, a) => ({ columns: columns(c, a.columns), fields: a.fields, cardFields: a.cardFields, template: a.template }) },
      // Not here, so refused: the whole board as a file, its people and projects, and what an import would find.
    },
  };
}

export function filesRules(): AppRules {
  const list = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
  /** The parts of a path from the workspace folder; null for one that leaves it (or tries to), or is no path. */
  const parts = (v: unknown): string[] | null => {
    if (v === undefined || v === null) return [];
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the workspace folder as Files itself writes it.
    const root = "${workspace}";
    if (typeof v !== "string" || v.includes("\0")) return null;
    let path = v.replace(/\\/g, "/");
    if (path === root || path.startsWith(`${root}/`)) path = path.slice(root.length + 1);
    else if (/^(?:\/|~|[a-z]:)/i.test(path)) return null;
    const out = path.split("/").filter((p) => p && p !== ".");
    return out.includes("..") ? null : out;
  };
  const same = (a: string | undefined, b: string | undefined) => (a ?? "").normalize("NFC").toLowerCase() === (b ?? "").normalize("NFC").toLowerCase();
  /**
   * The path that is sent for one the app asked for. A disk may or may not tell "trip" from "Trip", so any spelling of the folder
   * is taken and the chosen one is sent: whichever it is, what is read is inside. `folder`: the workspace folder and those above the
   * chosen one mean the chosen one.
   */
  const inside = (k: ReadCall, folder: boolean): string => {
    const mine = parts(k.c.path) ?? [];
    const asked = parts(k.input.path);
    if (!asked) throw k.no();
    if (folder && asked.length <= mine.length && asked.every((p, i) => same(p, mine[i]))) return mine.join("/");
    if (asked.length <= mine.length || !mine.every((p, i) => same(p, asked[i]))) throw k.no();
    return [...mine, ...asked.slice(mine.length)].join("/");
  };
  /** Whether a path that came back is the folder or in it, letter by letter: here another spelling may be another folder. */
  const holds = (k: ReadCall, v: unknown): boolean => {
    const mine = (parts(k.c.path) ?? []).join("/");
    return typeof v === "string" && !v.split("/").includes("..") && (v === mine || v.startsWith(`${mine}/`));
  };
  const folder = (k: ReadCall): Row => ({ ...k.input, path: inside(k, true) });
  const file = (k: ReadCall): Row => ({ ...k.input, path: inside(k, false) });
  const checked = (k: ReadCall, a: Row): Row => {
    if (!holds(k, a.path)) throw k.no();
    return a;
  };
  return {
    ok: (c) => c.how === "folder" && !!parts(c.path)?.length,
    reads: {
      "files.list.v1": { by: "folder", in: folder, out: (k, a) => ({ ...checked(k, a), entries: list(a.entries).filter((e) => holds(k, e.path)) }) },
      "files.search.v1": { by: "folder", in: folder, out: (k, a) => ({ results: list(a.results).filter((r) => holds(k, r.path)), truncated: a.truncated === true }) },
      "files.read.v1": { by: "folder", in: file, out: checked },
      "files.picture.read.v1": { by: "folder", in: file, out: checked },
      "files.large.v1": {
        by: "folder",
        in: folder,
        out: (k, a) => {
          checked(k, a);
          if (list(a.files).some((f) => !holds(k, f.path))) throw k.no();
          return a;
        },
      },
      "files.tidy.plan.v1": { by: "folder", in: folder, out: checked },
      "files.trash.list.v1": { by: "folder", out: (k, a) => ({ items: list(a.items).filter((i) => holds(k, i.from)) }) },
      "files.bookmark.list.v1": { by: "folder", out: (k, a) => ({ bookmarks: (Array.isArray(a.bookmarks) ? a.bookmarks : []).filter((p) => holds(k, p)) }) },
      "files.checkpoint.list.v1": {
        by: "folder",
        in: (k) => ({ limit: 100, ...(k.input.path === undefined ? {} : { path: inside(k, false) }) }),
        out: (k, a) => ({ checkpoints: list(a.checkpoints).filter((c) => holds(k, c.path)).slice(0, typeof k.input.limit === "number" ? Math.max(1, k.input.limit) : 100) }),
      },
      "files.checkpoint.diff.v1": {
        by: "folder",
        out: (k, a) => {
          if (!holds(k, (a.checkpoint as Row | undefined)?.path)) throw k.no();
          return a;
        },
      },
      "files.folder.checkpoint.list.v1": { by: "folder", in: (k) => (k.input.path === undefined ? {} : folder(k)), out: (k, a) => ({ kept: list(a.kept).filter((c) => holds(k, c.path)) }) },
      "files.folder.checkpoint.compare.v1": {
        by: "folder",
        out: (k, a) => {
          if (!holds(k, (a.kept as Row | undefined)?.path)) throw k.no();
          return a;
        },
      },
    },
  };
}

export function scheduleRules(): AppRules {
  const all = "titles busy";
  const list = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
  const keep = (from: Row, names: string) => Object.fromEntries(names.split(" ").filter((n) => from[n] !== undefined).map((n) => [n, from[n]]));
  /** Fields are named, never left out one by one: what Schedule learns to say later stays hidden too. */
  const event = (c: SourceChoice, e: Row): Row => (c.how === "busy" ? { ...keep(e, "id start end day"), title: "Busy", busy: true } : keep(e, "id title start end day busy repeats"));
  const clock = (v: unknown) => String(v ?? "").slice(11, 16);
  return {
    ok: (c) => c.how === "titles" || c.how === "busy",
    reads: {
      "schedule.events.list.v1": {
        by: all,
        in: (k) => {
          // Asked for one person's events, the times would say who is on them.
          if (k.input.person !== undefined && k.input.person !== null && k.input.person !== "") throw k.no();
          return k.input;
        },
        out: (k, a) => {
          const events = list(a.events).map((e) => event(k.c, e));
          return {
            ...keep(a, "from to now truncated incomplete problem"),
            events,
            count: events.length,
            text: typeof a.problem === "string" ? a.problem : events.map((e) => `${e.day}, ${clock(e.start)} to ${clock(e.end)}: ${e.title}`).join("\n") || "Nothing on your schedule.",
          };
        },
      },
      "schedule.event.get.v1": {
        by: all,
        out: (k, a) => ({ ...event(k.c, a), ...keep(a, "date when remindAt"), people: [], notes: "", count: 1, text: [a.when, k.c.how === "busy" ? "Busy" : a.title].filter(Boolean).join(": ") }),
      },
      // Start and end times only, whatever the choice.
      "schedule.time.open.v1": { by: all, out: (_k, a) => a },
    },
  };
}

/** The rules by app (the first part of its actions' ids). An app that is not here is on or off. */
export const SOURCE_RULES: Readonly<Record<string, () => AppRules>> = { notes: notesRules, teamboard: boardRules, files: filesRules, schedule: scheduleRules };

// ---- the gate ----------------------------------------------------------------------------------------------------------

type Ask = (action: string, input: unknown) => Promise<unknown>;
type Kv = { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> };

/** Stands around `mini.use`. Serialised into the page and into worker.js. */
export function sourceGate(cfg: SourceConfig, makes: Record<string, () => AppRules>) {
  const rules = new Map(cfg.apps.flatMap((app) => (makes[app.ns] ? [[app.ns, (makes[app.ns] as () => AppRules)()] as const] : [])));
  const has = (words: string | undefined, how: string) => !!words && words.split(" ").includes(how);
  /** The person's own no. A job that meets it has not failed (jobs.ts), or Mini would pause the app's other jobs as well. */
  const chosen = (text: string) => Object.assign(new Error(text), { chosen: true });
  const refusal = (app: SourceApp) => () => chosen(`You chose what this app reads from ${app.name}, and this is not part of it.`);

  /** Every choice there is. It throws when Mini does not say: no answer is not the same as no choice. */
  const load = async (kv: Kv): Promise<Map<string, SourceChoice>> => {
    const res = (await kv.cap("storage.kv", "getPrefix", { prefix: cfg.prefix, limit: 100 })) as { entries?: unknown } | null;
    if (!res || !Array.isArray(res.entries)) throw new Error("No answer.");
    const out = new Map<string, SourceChoice>();
    for (const row of res.entries as Array<{ key?: unknown; value?: unknown } | null>) {
      if (typeof row?.key !== "string" || !row.key.startsWith(cfg.prefix)) continue;
      const v = row.value as SourceChoice | null;
      // Something that is not a choice is still not "everything".
      out.set(row.key.slice(cfg.prefix.length), v && typeof v === "object" && typeof v.how === "string" ? v : { how: "" });
    }
    // A choice about an app made here was once kept for one of its tables, or for all such apps: it still holds back what it did.
    for (const { ns } of cfg.apps) {
      if (!ns.startsWith("local.") || out.has(ns)) continue;
      const old = Array.from(out).find(([key, c]) => (key === "local" || key.startsWith(`${ns}.`)) && c.how !== "all");
      if (old) out.set(ns, old[1]);
    }
    return out;
  };
  const ruleFor = (app: SourceApp, how: string, action: string): ReadRule | null => {
    const mine = rules.get(app.ns);
    const read = mine && Object.hasOwn(mine.reads, action) ? mine.reads[action] : undefined;
    if (!mine || !read || !has(read.by, how)) return null;
    return has(read.ids, how) && !has(mine.named, how) && !app.ids.includes(mine.list?.id ?? "") ? null : read;
  };
  const narrowed = async (app: SourceApp, c: SourceChoice, action: string, input: Row, ask: Ask): Promise<Row> => {
    const no = refusal(app);
    const read = ruleFor(app, c.how, action);
    const mine = rules.get(app.ns);
    if (!read || !mine) throw no();
    let ids = c.ids ?? [];
    if (has(read.ids, c.how) && !has(mine.named, c.how) && mine.list) {
      const all = await narrowed(app, c, mine.list.id, { limit: mine.list.most }, ask);
      ids = (all[mine.list.rows] as Row[]).map((r) => String(r.id));
    }
    const k: ReadCall = { c, input, ids: new Set(ids), no };
    const answer = await ask(action, read.in ? read.in(k) : input).catch((err: unknown) => {
      throw read.failed ? read.failed(k, err) : err;
    });
    if (!answer || typeof answer !== "object") throw no();
    return read.out(k, answer as Row);
  };
  const use = async (kv: Kv, action: string, input: unknown, ask: Ask): Promise<unknown> => {
    const app = cfg.apps.find((a) => a.ids.includes(action));
    // Not in the manifest either.
    if (!app) throw new Error("This app may not use that.");
    // Read each time, so a choice made in another open copy counts at once. Copied first: what is checked is what is sent.
    const asked: unknown = JSON.parse(JSON.stringify(input ?? {}) ?? "{}");
    const c = await load(kv).then((all) => all.get(app.ns), () => ({ how: "" }) as SourceChoice);
    if (!c || c.how === "all") return ask(action, asked);
    if (c.how === "off") throw chosen(`${app.name} is switched off for this app.`);
    if (!rules.get(app.ns)?.ok(c)) throw new Error(`Mini could not read what you chose for ${app.name}, so nothing was read from it.`);
    return narrowed(app, c, action, asked && typeof asked === "object" && !Array.isArray(asked) ? (asked as Row) : {}, ask);
  };
  /** The app's actions that a choice leaves it without. */
  const without = (app: SourceApp, how: string): string[] => app.ids.filter((id) => !ruleFor(app, how, id));
  return { use, load, without };
}
export type SourceGate = ReturnType<typeof sourceGate>;

// ---- which apps, and what they are called -------------------------------------------------------------------------------

/** Mini's own apps whose name is not the first part of their actions' ids. */
const NAMES: Readonly<Record<string, string>> = { teamboard: "Board", checkin: "Check-ins", keepintouch: "Keep in touch", platform: "Platform tools", sharedcosts: "Shared costs", sysmon: "System Monitor", testing: "Tests" };
/** Mini's own apps: theirs is the first part, however many parts follow. Another app's is its id, like `com.example.shop`, or `local.shop` when it was made here. */
const DOMAIN = /^(?:[a-z]{2,3}|info)$/;

/** Which app an action belongs to, from its id alone, so that a choice finds its app whatever Builder knew when it was packaged. */
export function sourceOf(action: string): string {
  const parts = action.split(".");
  if (parts[0] === "local" && parts.length >= 4) return parts.slice(0, 2).join(".");
  return parts.length >= 5 && DOMAIN.test(parts[0] ?? "") ? parts.slice(0, 3).join(".") : (parts[0] ?? action);
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The apps `html` reads from, in the order its script names them: exactly the ids of its manifest. */
export function sourceApps(html: string, catalog: readonly CatalogAction[] = []): SourceApp[] {
  const out: SourceApp[] = [];
  for (const id of usedActions(html).ids.filter(actionIdOk).slice(0, MAX_USES)) {
    const ns = sourceOf(id);
    const known = catalog.find((a) => a.id === id);
    const last = ns.split(".").pop() ?? ns;
    let app = out.find((a) => a.ns === ns);
    if (!app) {
      app = { ns, name: known?.app || NAMES[ns] || capital(last.replace(/[-_]/g, " ")), ids: [], titles: [] };
      out.push(app);
    }
    app.ids.push(id);
    app.titles.push(known?.title ?? capital(id.slice(ns.length + 1).replace(/\.v\d+$/, "").replace(/\.(?:list|get)$/, "").replace(/[._-]/g, " ")));
  }
  return out;
}

// ---- into the package ---------------------------------------------------------------------------------------------------

/** An expression that makes the gate, with the rules of these apps only. */
function gateSource(config: SourceConfig): string {
  const rules = config.apps.flatMap((a) => (SOURCE_RULES[a.ns] ? [`${JSON.stringify(a.ns)}:${(SOURCE_RULES[a.ns] as () => AppRules).toString()}`] : []));
  return `(${sourceGate.toString()})(${JSON.stringify(config).replace(/</g, "\\u003c")},{${rules.join(",")}})`;
}
const configOf = (html: string): SourceConfig => {
  const { offer, catalog } = sourcesPackaging();
  return { prefix: SOURCES_PREFIX, offer, apps: sourceApps(html, catalog) };
};

/** The source an installed page runs after `appBootSource`, or "" for an app that reads from no other. Never in the preview. */
export function sourcesBootSource(html: string): string {
  const config = configOf(html);
  return config.apps.length === 0 ? "" : `\n(${bootSources.toString()})(window,${JSON.stringify(config).replace(/</g, "\\u003c")},${gateSource(config)});`;
}

/** `pagelessMini` for worker.js (jobs.ts, tools.ts), whose `use` goes through the same gate as the page's. */
export function pagelessSource(html: string): string {
  const config = configOf(html);
  if (config.apps.length === 0) return pagelessMini.toString();
  // The same worker for the same app, whatever the switch says.
  return `((gate,made)=>(cfg,ctx,own,later)=>{const mini=made(cfg,ctx,own,later);return Object.freeze({...mini,use:(action,input)=>gate.use(ctx,String(action),input,mini.use)})})(${gateSource({ ...config, offer: false })},${pagelessMini.toString()})`;
}
