// What a run made, thing by thing, with the view that opens each: the task on its board, the note, the event on its day.
// The footer only counts them ("1 note written, 1 other change"); the row under an answer (ui/MadeRow.tsx) opens them.
//
// It is read from the run's own steps, never from `Run.files`: that list decides what deleting the chat deletes, and most apps
// are not on it. A step counts only when it is known to have happened. What an app answered is data: every id, path and title is
// checked here, and a thing whose app has no view that opens it is left out, since opening just the app is not a way back to it.
// Pure, tested (test/made-things.test.ts).
import { cardLine } from "./run-card";
import type { ActionInfo, Run, RunContext, Step } from "./types";
import { spelledAs } from "./workspaceId";

export interface MadeThing {
  /** The same for the same thing, however often the run touched it. A file is one thing whichever app wrote it. */
  key: string;
  app: string;
  /** The app's own name, for "Open in Board". */
  appName: string;
  /** The thing's id in its app, or its path in the workspace. */
  ref: string;
  title: string;
  /** A kit icon for when the app's own cannot be drawn. */
  icon: string;
  view: "main";
  params: Record<string, string>;
  /** Where the run worked, so where the thing is. */
  place?: RunContext;
}

type Rec = Record<string, unknown>;
type MadeRun = Pick<Run, "steps"> & Partial<Pick<Run, "id" | "context" | "skillsContext" | "dryRun">>;
type MadeRuns = Readonly<Record<string, MadeRun | undefined>>;
type Actions = readonly Pick<ActionInfo, "id" | "appId" | "appName">[] | null | undefined;

/** Most things kept for one run, however many a step says it made. */
const MOST = 60;
/** The longest title kept, ellipsis included. */
const TITLE_MAX = 80;
const FILES = "dev.mini.files";
const EDITOR = "dev.mini.editor";

const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const cut = (v: unknown) => rec(v)._truncated === true;
const words = (v: unknown) => cardLine(typeof v === "string" ? v.slice(0, 1000) : v, TITLE_MAX);
const idOf = (v: unknown) => (typeof v === "string" && /^[\w:.@-]{1,128}$/.test(v) ? v : undefined);
/** A path inside the workspace folder, as Files and the Editor take it. */
const pathOf = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 1024 && !/^[/\\~]|^[A-Za-z]:|\$\{|[\p{Cc}\p{Cf}]|(^|[/\\])\.\.([/\\]|$)/u.test(v) ? v : undefined);

// ---------------------------------------------------------------- what each app's actions answer, and what its view opens

interface Read { ref: string; title: unknown; params: Record<string, string>; /** The project it was put in, when the call named one. */ project?: string }
type Reader = (input: Rec, output: Rec) => Read[];

/** An answer that holds the thing itself (`{ note: { id, title } }`), opened by its id in `param`. */
const holds = (key: string, param: string, name = "name"): Reader => (_input, output) => things([output[key]], param, name);
function things(list: readonly unknown[], param: string, name: string): Read[] {
  return list.slice(0, MOST).flatMap((v) => {
    const it = rec(v), id = idOf(it.id);
    return id ? [{ ref: id, title: it[name], params: { [param]: id } }] : [];
  });
}
const file = (v: unknown, param: "path" | "folder" = "path"): Read[] => {
  const path = pathOf(v);
  return path ? [{ ref: path, title: path.split(/[\\/]/).filter(Boolean).pop(), params: { [param]: path } }] : [];
};

/** The day an event starts on: Schedule opens an event by its id and that day (apps/schedule/src/openAt.ts). */
const event: Reader = (input, output) => {
  const id = idOf(output.id);
  // Not created, but with an id: the same event was there already, at the day and time that were asked for.
  const day = String((output.created === true ? output.start : input.date) ?? "").slice(0, 10);
  return id && /^\d{4}-\d{2}-\d{2}$/.test(day) ? [{ ref: id, title: output.title ?? input.title, params: { eventId: id, day } }] : [];
};

/** App, its icon, what a thing with no title is called, the actions, and how to read them. Each view param was read in that app's own code. */
const MAKERS: readonly (readonly [app: string, icon: string, untitled: string, action: RegExp, read: Reader])[] = [
  ["dev.mini.notes", "note", "A note", /^notes\.(create|append|copy|update|restore|todo\.add|todo\.set)\.v\d+$/, holds("note", "noteId", "title")],
  ["dev.mini.notes", "note", "A note", /^notes\.meeting\.start\.v\d+$/, (input, output) => things([{ id: output.noteId, title: input.title }], "noteId", "title")],
  ["dev.mini.teamboard", "kanban", "A task", /^teamboard\.task\.(create|update)\.v\d+$/, (input, output) => {
    // Only a new task can be put on another project's board, and only when the call names it.
    const project = idOf(typeof input.project === "string" ? input.project.trim() : undefined);
    return things([output.task], "task", "title").map((t) => (project ? { ...t, project } : t));
  }],
  ["dev.mini.schedule", "cal", "An event", /^schedule\.event\.create\.v\d+$/, event],
  ["dev.mini.builder", "box", "An app", /^builder\.(draft\.create|starter\.use|app\.(?:change|fix|build|rename)|setup\.create|addon\.create)\.v\d+$/, (_input, output) => (output.built === false ? [] : things([{ id: output.draftId, name: output.name }], "project", "name"))],
  ["dev.mini.builder", "sunmoon", "A theme", /^builder\.theme\.create\.v\d+$/, (_input, output) => { const id = idOf(output.themeId); return id ? [{ ref: id, title: output.name, params: { start: "theme", theme: id } }] : []; }],
  ["dev.mini.builder", "grid", "A board kit", /^builder\.kit\.create\.v\d+$/, (_input, output) => { const kit = rec(output.kit), id = idOf(kit.id); return id ? [{ ref: id, title: kit.name, params: { start: "boardkit" } }] : []; }],
  ["dev.mini.canvas", "lay1", "Board notes", /^canvas\.notes\.add\.v\d+$/, (_input, output) => {
    const board = rec(output.board), frame = rec(output.frame), openParams = rec(rec(output.open).params);
    const go = typeof openParams.go === "string" && /^[a-z0-9]{1,16}:\d{1,9}(,[a-z0-9]{1,16}:\d{1,9}){0,23}$/.test(openParams.go) ? openParams.go : undefined;
    const bId = idOf(board.id);
    const ref = idOf(frame.id) ?? go?.split(",")[0] ?? bId;
    if (!ref) return [];
    const params: Record<string, string> = {};
    if (bId && bId !== "main") params.board = bId;
    if (go) params.go = go;
    return [{ ref, title: frame.title ?? board.title ?? "Board notes", params }];
  }],
  ["dev.mini.creative", "users", "A session", /^creative\.(session\.start|cards\.add|card\.(?:change|edit))\.v\d+$/, holds("session", "session", "title")],
  ["dev.mini.recipes", "wand", "A recipe", /^recipes\.save\.v\d+$/, holds("recipe", "recipeId", "title")],
  ["dev.mini.recipes", "clock", "A routine", /^recipes\.routine\.create\.v\d+$/, (_input, output) => things([output.routine], "routineId", "label").map((t) => ({ ...t, params: { tab: "routines", ...t.params } }))],
  [FILES, "file", "A file", /^files\.(write|create|picture\.keep)\.v\d+$/, (_input, output) => file(output.path)],
  [FILES, "folder", "A folder", /^files\.folder\.create\.v\d+$/, (_input, output) => file(output.path, "folder")],
  // Several files at once answer with their folder; one alone with its own path.
  [FILES, "folder", "A folder", /^files\.write\.many\.v\d+$/, (_input, output) => (output.written === 0 ? [] : file(output.path, output.path === output.folder ? "folder" : "path"))],
  ["dev.mini.tables", "grid", "A table", /^tables\.make\.v\d+$/, (_input, output) => file(output.path)],
  [EDITOR, "file", "A file", /^editor\.write\.v\d+$/, (_input, output) => file(output.path)],
  // Every card was there already: the deck is as it was.
  ["dev.mini.flashcards", "layers", "A deck", /^flashcards\.cards\.add\.v\d+$/, (input, output) => (output.added === 0 && rec(output.deck).created !== true ? [] : holds("deck", "deck")(input, output))],
  ["dev.mini.trips", "map", "A trip", /^trips\.(add|update|duplicate)\.v\d+$/, holds("trip", "trip")],
  ["dev.mini.cookbook", "book", "A dish", /^cookbook\.dish\.(add|update)\.v\d+$/, holds("dish", "dish")],
  ["dev.mini.bills", "doc", "A bill", /^bills\.(add|update)\.v\d+$/, holds("bill", "bill")],
  ["dev.mini.habits", "check", "A habit", /^habits\.(add|update)\.v\d+$/, holds("habit", "habit")],
  ["dev.mini.chores", "check", "A chore", /^chores\.(add|update)\.v\d+$/, holds("chore", "chore")],
  ["dev.mini.chores", "check", "A chore", /^chores\.addmany\.v\d+$/, (_input, output) => things(Array.isArray(output.added) ? output.added : [], "chore", "name")],
  ["dev.mini.belongings", "box", "A thing", /^belongings\.(add|update)\.v\d+$/, holds("thing", "thing")],
  ["dev.mini.spending", "chart", "An entry", /^spending\.(add|update)\.v\d+$/, (_input, output) => {
    // Spending shows one month at a time, so an entry is opened with its month.
    const month = /^(\d{4}-\d{2})-\d{2}/.exec(String(rec(output.entry).date ?? ""))?.[1];
    return month ? things([output.entry], "entry", "what").map((t) => ({ ...t, params: { month, ...t.params } })) : [];
  }],
  ["dev.mini.people", "user", "A person", /^people\.save\.v\d+$/, holds("contact", "person")],
  ["dev.mini.keepintouch", "user", "A person", /^keepintouch\.person\.(add|update)\.v\d+$/, holds("person", "person")],
];

/** Every `.delete` of these apps deletes the thing it names, save a deck's cards, which take the deck along only when it says so. */
const DELETES = /^(?:[\w.]+\.delete|people\.remove)\.v\d+$/;
const DECK_CARDS = /^flashcards\.cards\.delete\./;
const MOVES = /^files\.(trash|rename|move)\.v\d+$/;

/** The names a delete gives for what it took away, asked for or answered. */
function goneNames(input: Rec, output: Rec): Set<string> {
  const deleted = Array.isArray(output.deleted) ? output.deleted : [output.deleted];
  const all = [input.id, input.deck, input.trip, output.id, ...(Array.isArray(input.ids) ? input.ids : []), ...[output.deck, output.entry, ...deleted].map((x) => rec(x).id)];
  return new Set(all.filter((x): x is string => typeof x === "string" && !!x));
}

// ---------------------------------------------------------------- reading a run

/** A call of an app that ran and did what it says: not one that failed, was only tried out or put back, or whose effect nobody knows. */
const happened = (s: Step): boolean =>
  s.kind === "tool" && s.status === "ok" && !!s.action && !s.virtual && !s.simulated && !s.blocked && !s.unsettled && !s.takenBack;

const isFile = (app: string) => app === FILES || app === EDITOR;
const keyOf = (app: string, ref: string) => (isFile(app) ? `file:${ref}` : `${app}:${ref}`);

/** Where a run's calls went: the project its chat is tied to, else where the person was when it started. */
export function runPlace(run: Pick<MadeRun, "context" | "skillsContext">): RunContext | undefined {
  const at = rec(run.context), own = run.skillsContext ?? at;
  const workspace = own.workspace ?? at.workspace, { project } = own;
  if (typeof workspace !== "string" || !workspace) return undefined;
  return { workspace, ...(typeof project === "string" && project ? { project } : {}) };
}

/** The things one step made or changed, or none. The action must be that app's own: any app can declare an id of that shape. */
function stepThings(s: Step, run: MadeRun, actions: Actions): MadeThing[] {
  if (run.dryRun || !happened(s) || cut(s.output)) return [];
  const id = s.action ?? "";
  const maker = MAKERS.find(([, , , action]) => action.test(id));
  if (!maker) return [];
  const [app, icon, untitled, , read] = maker;
  const listed = actions?.find((a) => a?.id === id && a.appId === app);
  if (!listed) return [];
  const place = runPlace(run);
  return read(rec(s.input), rec(s.output)).map(({ ref, title, params, project }) => ({
    key: keyOf(app, ref), app, appName: words(listed.appName) || "its app", ref, title: words(title) || untitled, icon, view: "main" as const, params,
    ...(place ? { place: project ? { ...place, project } : place } : {}),
  }));
}

/** Take out what a step deleted, and follow a file to its new name. */
function takeAway(s: Step, held: Map<string, MadeThing>, actions: Actions): void {
  // A delete nobody knows the outcome of may have worked: a chip that leads nowhere is worse than none.
  if (!held.size || !s.action || !happened({ ...s, unsettled: false })) return;
  const input = rec(s.input), output = rec(s.output);
  if (MOVES.test(s.action)) {
    const from = pathOf(output.from) ?? pathOf(rec(output.item).from) ?? pathOf(input.path), to = pathOf(output.path);
    if (!from) return;
    for (const [key, t] of [...held]) {
      if (!isFile(t.app) || (t.ref !== from && !t.ref.startsWith(`${from}/`))) continue;
      held.delete(key);
      const [now] = to ? file(to + t.ref.slice(from.length), "folder" in t.params ? "folder" : "path") : [];
      if (now) held.set(keyOf(t.app, now.ref), { ...t, key: keyOf(t.app, now.ref), ref: now.ref, title: words(now.title) || t.title, params: now.params });
    }
    return;
  }
  if (!DELETES.test(s.action) || (DECK_CARDS.test(s.action) && output.deckRemoved !== true)) return;
  const app = actions?.find((a) => a?.id === s.action)?.appId;
  const names = goneNames(input, output);
  // A deck or a trip can be named by its title.
  for (const [key, t] of [...held]) if (t.app === app && (names.has(t.ref) || names.has(t.title))) held.delete(key);
}

/** The sub-agent runs a run's steps started. */
const subRunIds = (s: Step): string[] => [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)].filter((x): x is string => !!x);

/**
 * What a run and the sub-agents it started made or changed and left there, each thing once, in the order it was first made and
 * under its newest title. `runs` looks the sub-agents' runs up; `actions` is what the installed apps offer now, so a thing whose
 * app is gone or switched off is not offered.
 */
export function madeThings(run: MadeRun, runs: MadeRuns | undefined, actions: Actions): MadeThing[] {
  const held = new Map<string, MadeThing>(), seen = new Set<string>();
  const visit = (r: MadeRun) => {
    if (r.id) { if (seen.has(r.id)) return; seen.add(r.id); }
    for (const s of r.steps ?? []) {
      for (const id of subRunIds(s)) { const sub = runs?.[id]; if (sub) visit(sub); }
      for (const t of stepThings(s, r, actions)) held.set(t.key, t);
      takeAway(s, held, actions);
    }
  };
  visit(run);
  return [...held.values()].slice(0, MOST);
}

/** The one thing a step made, as it is now, for the step's own "Open in Board". None when the run took it away again, or the step made several. */
export function madeByStep(step: Step, run: MadeRun, runs: MadeRuns | undefined, actions: Actions): MadeThing | undefined {
  const own = stepThings(step, run, actions);
  return own.length === 1 ? madeThings(run, runs, actions).find((t) => t.key === own[0]?.key) : undefined;
}

/** The sub-agent runs whose record is not here yet, so what they made is not known. */
export function unreadRuns(run: MadeRun, runs: MadeRuns | undefined): string[] {
  const out = new Set<string>(), seen = new Set<string>();
  const visit = (r: MadeRun) => {
    for (const id of (r.steps ?? []).flatMap(subRunIds)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const sub = runs?.[id];
      if (sub) visit(sub); else out.add(id);
    }
  };
  visit(run);
  return [...out];
}

const bare = (id: string | undefined) => id?.split("/").at(-1);

/** The place to name when a thing is opened: only when it is not where the person is now, since naming one switches to it. */
export function placeToName(place: RunContext | undefined, here: RunContext | undefined): { workspace: string; project?: string } | undefined {
  const workspace = spelledAs(place?.workspace, here?.workspace);
  if (!place || !workspace || (workspace === here?.workspace && bare(place.project) === bare(here?.project))) return undefined;
  return { workspace, ...(place.project ? { project: place.project } : {}) };
}
