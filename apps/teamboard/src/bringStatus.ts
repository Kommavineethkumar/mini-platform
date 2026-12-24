// What a list or a status of another tool means here: work to do, under way, finished, or called off. Guessed from its name, and
// the person can change it. Pure.
import { columnKey } from "@mini/bring/csv";
import type { Column } from "./core";

/** `off`: called off, a duplicate, not going to happen. */
export type Kind = "todo" | "doing" | "done" | "off";

const keys = (words: string): ReadonlySet<string> => new Set(words.split("|").map(columnKey));
// The common words in English, and what Trello and Jira write in Spanish, French, German, Portuguese and Italian.
export const DONE_WORDS = keys("done|complete|completed|finished|closed|resolved|shipped|released|deployed|merged|live|launched|published|delivered|accepted|hecho|terminado|completado|terminé|terminée|fait|fini|fertig|erledigt|abgeschlossen|concluído|concluido|feito|fatto|completato");
const DOING_WORDS = keys("doing|in progress|inprogress|progress|started|active|wip|working|working on it|working on|ongoing|current|in development|development|developing|in review|review|reviewing|code review|testing|in testing|qa|verify|verification|blocked|waiting|waiting on others|waitingonothers|waiting for others|on hold|paused|stuck|en progreso|en curso|haciendo|en cours|in arbeit|in bearbeitung|em andamento|fazendo|in corso|staging");
const TODO_WORDS = keys("to do|todo|to-do|backlog|open|opened|new|next|up next|next up|later|inbox|planned|planning|ready|ready for development|selected for development|not started|notstarted|needsaction|triage|icebox|queue|queued|unstarted|upcoming|pending|someday|deferred|reopened|this week|next week|today|tomorrow|por hacer|pendiente|à faire|a faire|zu erledigen|zu tun|offen|a fazer|da fare");
const OFF_WORDS = keys("cancelled|canceled|won't do|wont do|won't fix|wontfix|rejected|declined|abandoned|duplicate|obsolete|not doing|closed, not planned|archived|archive");
/** The words that say a state even beside others: "Done this week". "Live" or "Review" there may be a subject ("Live music"). */
const STRONG = keys("done|completed|finished|shipped|in progress|doing|wip|blocked|on hold|in review|waiting for|waiting on|cancelled|canceled|archived|erledigt|en cours|en progreso|in arbeit|em andamento");
const GROUPS: readonly (readonly [Kind, ReadonlySet<string>])[] = [["off", OFF_WORDS], ["done", DONE_WORDS], ["doing", DOING_WORDS], ["todo", TODO_WORDS]];

/** What a name says, or null when it says nothing about the state of a task ("Kitchen", "Ideas for June"). */
export function guessKind(name: string): Kind | null {
  const whole = columnKey(name).replace(/^\d+/, "");
  if (!whole) return null;
  for (const [kind, words] of GROUPS) if (words.has(whole)) return kind;
  // "Done this week", "🚀 In progress (max 3)": the state is one word or two of the name.
  const parts = name.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  if (parts.length > 6 || /^(not|to be|almost|half|nearly)\b/.test(parts.join(" "))) return null;
  const said = parts.flatMap((p, i) => [p, `${parts[i - 1] ?? ""} ${p}`]).map(columnKey).filter((k) => STRONG.has(k));
  for (const [kind, words] of GROUPS) if (said.some((k) => words.has(k))) return kind;
  if (said.length) return "doing"; // "Waiting for the bank"
  return null;
}

export interface Places {
  columns: readonly Column[];
  /** The column that says a task is finished. */
  doneColumn: string | undefined;
  /** This board has a person look at a task before it is done, so none may start there. */
  reviewed: boolean;
}
/** Where a task goes when it is to be left out. */
export const NOWHERE = "";

/** The column for a list or a status. `sure`: its name said so, so nobody needs to look at it. */
export function guessPlace(name: string, kind: Kind | null | undefined, p: Places): { to: string; sure: boolean } {
  const open = p.columns.filter((c) => c.id !== p.doneColumn), first = open[0]?.id ?? p.columns[0]?.id ?? NOWHERE;
  const done = p.reviewed ? NOWHERE : p.doneColumn ?? first;
  const same = p.columns.find((c) => columnKey(c.name) === columnKey(name) && columnKey(name) !== "");
  if (same) return { to: same.id === p.doneColumn ? done : same.id, sure: true };
  const what = kind ?? guessKind(name);
  if (what === "off") return { to: NOWHERE, sure: true };
  if (what === "done") return { to: done, sure: true };
  if (what === "doing") return { to: open.find((c) => guessKind(c.name) === "doing")?.id ?? open[1]?.id ?? first, sure: true };
  return { to: first, sure: what === "todo" || !name };
}
