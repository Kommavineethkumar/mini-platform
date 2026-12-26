// To-dos the team wrote in the shared notes of a meeting (sharedNotes.ts), offered as its next steps: Notes answers with the open
// ones, and one press adds those the meeting does not list yet. Nothing is added by itself, and the note stays as it is. Everyone
// who can read the meeting's next steps could read each of them in that note.
//
// Whose a to-do is goes by the note's own rule: "@" and a teammate's whole name, or a first name that only one person here has.
// One that names nobody goes to the person who presses, who can give it to somebody else in the step's menu.
// Pure apart from the client that is handed in.
import type { StepDraft } from "./OutcomeRows";
import { LINE_MAX } from "./cameOfIt";
import type { NotesClient } from "./meetingNotes";
import { dayFromKey, type Person } from "./model";
import { TEAM_NOTES } from "./sharedNotes";
import { cut, oneLine } from "./talk";

export interface SharedTodo { text: string; due?: string }
/** As many as Notes answers with (`TEAM_TODOS_MOST` in its worker). */
const TODOS_MOST = 20;

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const fold = (s: string): string => s.normalize("NFC").toLocaleLowerCase();
/** The words alone, so that a full stop or a capital does not make another step of it. */
const bare = (s: string): string => fold(s).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const ENDS = /^(?:$|[\s.,!?;:)\]'’*_~])/;

/** The open to-dos of the meeting's shared notes. None without such a note, or with a Notes that does not say. */
export async function findSharedTodos(client: NotesClient, key: string): Promise<SharedTodo[]> {
  try {
    const list = rec(await client.actions())?.actions;
    if (!Array.isArray(list) || !list.some((a) => rec(a)?.id === TEAM_NOTES)) return [];
    const out = rec(await client.invoke(TEAM_NOTES, { key, todos: true }));
    if (out?.team !== true || !Array.isArray(out.todos)) return [];
    return out.todos.slice(0, TODOS_MOST).flatMap((t: unknown) => {
      const r = rec(t), text = typeof r?.text === "string" ? oneLine(r.text) : "";
      return text ? [{ text, ...(typeof r?.due === "string" && dayFromKey(r.due) !== null ? { due: r.due } : {}) }] : [];
    });
  } catch { return []; }
}

/** The first teammate `text` names, and the words without the name. A name that fits two people is nobody's. */
export function givenTo(text: string, people: readonly Person[]): { text: string; who: Person | null } {
  for (const m of text.matchAll(/(^|[\s([*_~])@(?=\p{L})/gu)) {
    const at = m.index + (m[1] ?? "").length, rest = text.slice(at + 1), said = fold(rest);
    const whole = people.filter((p) => p.name && said.startsWith(fold(p.name)) && ENDS.test(said.slice(fold(p.name).length)));
    const longest = Math.max(0, ...whole.map((p) => p.name.length)), first = /^[\p{L}\p{M}\p{N}_-]+/u.exec(rest)?.[0] ?? "";
    const fits = longest ? whole.filter((p) => p.name.length === longest) : people.filter((p) => first && fold(p.name).split(" ")[0] === fold(first));
    const [who] = fits;
    if (!who || fits.length > 1) continue;
    const left = oneLine(`${text.slice(0, at)}${rest.slice(longest || first.length)}`).replace(/^[\s:,;–—-]+/, "").replace(/\s+([.,!?;:)\]])/g, "$1").replace(/[\s:,;–—-]+$/, "");
    return { text: left || oneLine(text), who };
  }
  return { text: oneLine(text), who: null };
}

/** What is not among the meeting's next steps yet, as steps. `has`: the words of those it lists, steps carried over from earlier times too. */
export function stepsFrom(todos: readonly SharedTodo[], o: { people: readonly Person[]; me: Person; has: readonly string[]; room: number }): StepDraft[] {
  const seen = new Set(o.has.map(bare)), out: StepDraft[] = [];
  for (const t of todos) {
    const { text, who } = givenTo(t.text, o.people), words = cut(text, LINE_MAX), key = bare(words);
    if (!key || seen.has(key) || out.length >= o.room) continue;
    seen.add(key);
    out.push({ text: words, who: who ? { id: who.id, name: who.name } : o.me, due: t.due ?? "" });
  }
  return out;
}

/** The words of the button. */
export const addSharedSaid = (steps: readonly StepDraft[]): string => (steps.length === 1 ? `Add “${cut(steps[0]?.text ?? "", 40)}” from the shared notes` : `Add ${steps.length} to-dos from the shared notes`);
/** Each of them and whose it will be, for the tip and a screen reader. */
export const addSharedTip = (steps: readonly StepDraft[], me: string): string => steps.map((s) => `${s.text} (${s.who.id === me ? "you" : s.who.name})`).join("; ");
