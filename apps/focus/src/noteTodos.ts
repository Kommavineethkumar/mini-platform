// The to-dos in Notes a finished block was for ("Start what you planned", Labs). Schedule says which ones a time block was set
// aside for, by their note and their words; Notes says where each is now. Pure: TodosAfterBlock.tsx asks and draws. Notes numbers
// a to-do by its line, which moves as the note is written in, so it is looked for again before anything is ticked.
export const DATED_ACTION = "notes.todos.dated.v1", TICK_ACTION = "notes.todo.set.v1";
export const NOTES_APP = "dev.mini.notes";
/** The `storage.kv` key that says which to-dos the current block is for. */
export const TODOS_KEY = "focus.noteTodos";
/** How far either side of today Notes is asked, in days: a to-do is planned for at most weeks before its date, or after it. */
const BACK = 60, AHEAD = 366;
const MOST = 4, WORDS_MAX = 120;

export interface TodoRef { noteId: string; text: string }
/** One of a block's. `ticked`: it was ticked from here, and where, so that it can be opened again. */
export interface BlockTodo extends TodoRef { ticked?: NoteLine }
/** The to-dos of one block: `startedAt` is the block's own start, which no other block has. */
export interface BlockTodos { startedAt: string; todos: BlockTodo[] }
/** A line of a note, as Notes takes it. */
export interface NoteLine { line: number; text: string }
/** One that is open there now. `locked`: only the person changes its note, in Notes, so a tick from here would be refused. */
export interface OpenLine extends NoteLine { locked?: true }
export const LOCKED = "This note is locked for other apps. Tick it in Notes.";

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Words as Schedule keeps them: one line, no control characters, cut to a title's length, never on half of a character. */
export const wordsOf = (v: unknown): string => (typeof v === "string" ? v : "").replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, WORDS_MAX).replace(/[\ud800-\udbff]$/, "").trim();
export const sameTodo = (a: TodoRef, b: TodoRef): boolean => a.noteId === b.noteId && a.text === b.text;

/** The to-dos in another app's answer, or in what was kept; what is not one is left out. */
export function todosOf(v: unknown): TodoRef[] {
  const out: TodoRef[] = [];
  for (const x of Array.isArray(v) ? v.slice(0, MOST) : []) {
    const t = rec(x), noteId = typeof t?.noteId === "string" && /^\S{1,200}$/.test(t.noteId) ? t.noteId : "", text = wordsOf(t?.text);
    if (noteId && text && !out.some((o) => sameTodo(o, { noteId, text }))) out.push({ noteId, text });
  }
  return out;
}

export function parseTodos(v: unknown): BlockTodos | null {
  const o = rec(v), was = Array.isArray(o?.todos) ? o.todos.map(rec) : [];
  const todos = todosOf(o?.todos).map((t): BlockTodo => {
    const at = rec(was.find((x) => x?.noteId === t.noteId && x.text === t.text)?.ticked);
    return at && Number.isSafeInteger(at.line) && typeof at.text === "string" && at.text ? { ...t, ticked: { line: at.line as number, text: at.text } } : t;
  });
  return o && typeof o.startedAt === "string" && Number.isFinite(Date.parse(o.startedAt)) && todos.length > 0 ? { startedAt: o.startedAt, todos } : null;
}

/** With one of them ticked, or (null) open again. */
export const withTick = (v: BlockTodos, todo: TodoRef, ticked: NoteLine | null): BlockTodos =>
  ({ ...v, todos: v.todos.map((t) => (sameTodo(t, todo) ? { noteId: t.noteId, text: t.text, ...(ticked ? { ticked } : {}) } : t)) });

/** What Notes is asked: its open to-dos with a date, from two months ago on. */
export function datedAsk(now: number): { today: string; from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = (n: number) => { const t = new Date(now), d = new Date(t.getFullYear(), t.getMonth(), t.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  return { today: day(0), from: day(-BACK), to: day(AHEAD) };
}

/** Where each of them stands open in its note now, by its place in `todos`; null for one that is not open there any more. Null when Notes gave no answer. */
export function linesOf(answer: unknown, todos: readonly TodoRef[]): (OpenLine | null)[] | null {
  const list = rec(answer)?.todos;
  if (!Array.isArray(list)) return null;
  return todos.map((t) => {
    for (const x of list) {
      const o = rec(x);
      if (!o || o.noteId !== t.noteId || wordsOf(o.text) !== t.text) continue;
      const m = typeof o.open === "string" ? /^(\d{1,6}):([\s\S]+)$/.exec(o.open) : null;
      if (m?.[2]) return { line: Number(m[1]), text: m[2], ...(o.locked === true ? { locked: true as const } : {}) };
    }
    return null;
  });
}

/** What the person reads when Notes, Mini or a rule did not let it be ticked, or opened again (`back`). */
export function tickRefused(e: unknown, back: boolean): string {
  const o = (rec(e) ?? {}) as { code?: unknown; message?: unknown }, not = back ? "It was not opened again" : "It was not ticked";
  if (o.code === "request_denied") return `${not}. You did not allow it.`;
  if (o.code === "request_expired") return `${not}. The request was not answered in time.`;
  if (o.code === "denied_by_rule") return `${not}. A rule in Mini does not let Focus change your notes.`;
  if (o.code === "capability_not_granted" || o.code === "capability_not_declared") return `${not}. Focus is not allowed to use other apps. You can change that in Settings.`;
  if (["timeout", "upstream_error", "network_error"].includes(String(o.code))) return `${not}. Notes did not answer. Look in the note before you try again.`;
  // A Notes that does not say `locked` yet refuses in words written for an agent.
  if (/agents can only read/i.test(String(o.message))) return `${not}. ${LOCKED}`;
  const said = wordsOf(o.message);
  return said ? `${not}. ${said}` : `${not}. Notes did not say why.`;
}
