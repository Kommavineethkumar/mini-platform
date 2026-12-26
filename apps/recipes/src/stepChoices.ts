// What a recipe can do, for a person choosing its next step in the editor: each action by what it does in plain words, its
// app, and the other words somebody may look for it by; what usually comes next after the steps there are ("write them in a new
// note"); and what a step just chosen starts with, so that it works before anything is filled in.
//
// Choosing a step here is all it takes: ids, JSON and {{templates}} are written by this file and shown only under the step's
// technical details. Pure: no DOM, nothing stored, nothing called.
import { AGENT_APP, APP_ID, BOT_TRIGGER, TEXT_JOIN, TEXT_LINES, TEXT_LIST, type SideEffect, appInfo } from "./core";
import { QUESTION } from "./question";
import { keyWords } from "./readable";
import { type StepWhen, eachThing, findsBefore, listsBefore, wholePath } from "./stepEach";
import { valueWords } from "./stepWords";

/** An action as the host lists it. */
export interface ListedChoice { id: string; appId: string; appName?: string; title: string; description?: string; sideEffect: SideEffect; input?: unknown; output?: unknown }
export interface NewStep { action: string; label: string; input: Record<string, unknown>; each?: string; when?: StepWhen; ask?: boolean }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const propsOf = (schema: unknown): Record<string, unknown> => (isRecord(schema) && isRecord(schema.properties) ? schema.properties : {});
const NOTIFY = "platform.notify.v1", NOTE_NEW = "notes.create.v1", NOTE_ADD = "notes.append.v1";

/**
 * The actions shown at once, and what each is looked for by besides its own words. A name is only here when the app's own title
 * does not say it plainly. Everything else an app can do is behind "Show all" and in the search.
 */
const FRONT: Readonly<Record<string, { say?: string; also: string }>> = {
  "notes.create.v1": { say: "Write a new note", also: "create make save put page document text" },
  "notes.append.v1": { say: "Add to a note I have", also: "append write put log journal diary line existing" },
  "notes.todos.open.v1": { say: "Find my open to-dos", also: "tasks unfinished unticked checklist left to do list todo" },
  "notes.todos.ticked.v1": { say: "Find the to-dos I finished", also: "tasks done ticked completed checked checklist list todo accomplished" },
  "notes.todos.dated.v1": { say: "Find to-dos with a date", also: "tasks due deadline late list todo" },
  "notes.list.v1": { say: "List my notes", also: "find all recent" },
  "notes.search.v1": { say: "Search my notes", also: "find look for" },
  "notes.unchanged.v1": { say: "Find notes I haven’t changed for a while", also: "old forgotten stale list" },
  "files.list.v1": { say: "List the files in a folder", also: "documents directory" },
  "files.search.v1": { say: "Search my files", also: "find documents look for" },
  "files.read.v1": { say: "Read a file", also: "open text document" },
  "files.write.v1": { say: "Write a file", also: "save create document text export" },
  "files.large.v1": { say: "Find big or old files", also: "space clean storage list" },
  "files.copy.v1": { say: "Copy a file or folder", also: "backup duplicate" },
  "files.move.v1": { say: "Move a file or folder", also: "tidy sort" },
  "browser.open.v1": { say: "Open a web page", also: "website link address tab site" },
  "browser.read.v1": { say: "Read the page that is open", also: "website text article" },
  "browser.search.v1": { say: "Search the web", also: "google look up internet" },
  "browser.tabs.export.v1": { say: "List my open tabs", also: "pages websites save links" },
  "browser.bookmarks.list.v1": { say: "List my bookmarks", also: "saved pages websites links favourites favorites" },
  "browser.history.search.v1": { say: "Look through my browsing history", also: "pages visited read websites" },
  "articles.recipes.unread.v1": { say: "List what I have left to read", also: "articles saved pages read later reading list unread" },
  "articles.recipes.highlights.v1": { say: "List what I highlighted lately", also: "articles marked passages quotes notes reading" },
  "schedule.events.list.v1": { say: "Look at my schedule", also: "calendar meetings events appointments agenda diary list" },
  "schedule.event.create.v1": { say: "Add an event to my schedule", also: "calendar meeting appointment plan" },
  "teamboard.report.v1": { say: "Look at how the Board is going", also: "tasks done late overdue report team progress update list" },
  "teamboard.tasks.list.v1": { say: "List the Board’s tasks", also: "team work project" },
  "teamboard.task.create.v1": { say: "Add a task to the Board", also: "team work project create new" },
  "focus.session.start.v1": { say: "Start a focus block", also: "timer pomodoro concentrate" },
  "focus.session.digest.v1": { say: "Add up my focus time", also: "timer hours sessions report" },
  "habits.today.v1": { say: "See today’s habits", also: "routine streak list" },
  "habits.list.v1": { say: "List my habits", also: "streak week" },
  "chores.list.v1": { say: "List the chores", also: "housework cleaning home due" },
  "chores.done.v1": { also: "housework finished" },
  "bills.upcoming.v1": { say: "See the bills coming up", also: "payments due subscriptions money list" },
  "spending.month.v1": { say: "Add up a month’s spending", also: "money costs budget expenses" },
  "spending.add.v1": { also: "money cost expense buy" },
  "cookbook.week.get.v1": { say: "See the week’s dinners", also: "meals food plan menu" },
  "cookbook.shopping.list.v1": { also: "groceries food buy" },
  "cookbook.shopping.add.v1": { also: "groceries food buy" },
  "keepintouch.coming.v1": { say: "See the birthdays coming up", also: "people dates friends family list" },
  "belongings.coming.v1": { say: "See which guarantees and loans end soon", also: "warranty lent things list" },
  "trips.next.v1": { also: "travel holiday vacation packing" },
  "platform.notify.v1": { say: "Tell me with a message", also: "notify notification alert show pop up remind ping let me know" },
  "platform.reminder.set.v1": { also: "alarm remember later tell me" },
  "platform.activity.recent.v1": { say: "See what happened in Mini lately", also: "history log" },
  "platform.git.log.v1": { say: "List my latest commits", also: "code git changes" },
  "platform.web.fetch.v1": { say: "Get what a web address answers", also: "download api http request" },
  "platform.model.ask.v1": { say: "Ask an AI model", also: "summarise summarize rewrite translate write chat gpt" },
  "recipes.activity.v1": { say: "Sum up what I did on a day", also: "summary standup activity yesterday" },
  [TEXT_LIST]: { say: "Write a list as text", also: "lines bullets format sort filter pick table" },
  [TEXT_LINES]: { say: "Go through text line by line", also: "split list" },
  [TEXT_JOIN]: { say: "Put several texts together", also: "combine merge headings report" },
  [QUESTION]: { say: "Ask me a question", also: "choose pick answer decide wait yes no confirm input" },
  [BOT_TRIGGER]: { say: "Start a Bot", also: "trigger agent assistant ai" },
};
/** Moves what is on screen, draws a widget or answers another part of Mini: no use as a step, and only found when everything is shown. */
const INNER = /\.(?:widget|launcher|kept|home|remind|open|undo|import|export|deleted|restore|revisions|prefs|presets|team|sync|tick|alarm|agent_storage|prompt|snooze|checks|suggest|icons|store|about|day|live)(?:\.|$)/;

export interface Choice { id: string; appId: string; app: string; icon: string; say: string; /** What it does to things, in words. */ does: string; front: boolean; /** Its own words and the others it is known by. */ known: string; /** Those, and the app's description. */ find: string }

const DOES: Readonly<Record<SideEffect, string>> = { none: "Only reads", local: "Changes something in Mini", external: "Sends something outside Mini", destructive: "Deletes or replaces something" };

/** What a step that does this is called: "Find the to-dos I finished". */
export const sayOf = (a: Pick<ListedChoice, "id" | "title">): string => FRONT[a.id]?.say ?? a.title;

/** Everything a step can do here, the plain ones first within each app. */
export function choicesOf(actions: readonly ListedChoice[]): Choice[] {
  const all = actions.map((a): Choice => {
    const front = FRONT[a.id], app = a.appId === APP_ID ? "Text and lists" : a.appId === "dev.mini.platform" ? appInfo(a.appId).name : a.appName ?? appInfo(a.appId).name;
    const known = plain([sayOf(a), a.title, front?.also ?? "", app].join(" "));
    return {
      id: a.id, appId: a.appId, app, icon: appInfo(a.appId).icon, say: sayOf(a), does: DOES[a.sideEffect] ?? "", front: !!front, known,
      find: INNER.test(a.id) ? known : `${known} ${plain(a.description ?? "")}`,
    };
  });
  const order = Object.keys(FRONT), rank = (c: Choice) => (c.front ? order.indexOf(c.id) : INNER.test(c.id) ? 2000 : 1000);
  return all.sort((a, b) => rank(a) - rank(b));
}

/** The same list for "do something with each one": what only finds more things, whatever the thing is, waits with the rest. */
export const forEachOne = (choices: readonly Choice[], actions: readonly ListedChoice[]): Choice[] => choices.map((c) => {
  const a = actions.find((x) => x.id === c.id), needs = isRecord(a?.input) && Array.isArray(a.input.required) && a.input.required.length > 0;
  return c.front && a?.sideEffect === "none" && !needs ? { ...c, front: false } : c;
});

const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[\u2018\u2019']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Said out of habit; never what is looked for. */
const HABIT = new Set("a an the my me i it its them to of in on for and from with into every all some please want can".split(" "));
/** "finished" and "finish", "files" and "file". */
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ies|ing|ed|es|s)$/, "") : w);

/** The steps that fit what is typed, best first: one that says it, then one that is known by it. Every word has to fit. */
export function searchChoices(all: readonly Choice[], q: string): Choice[] {
  const typed = plain(q.replace(/\bto-?\s?dos?\b/gi, "todo")).split(" ").filter(Boolean);
  const words = typed.filter((w) => !HABIT.has(w));
  const terms = (words.length ? words : typed).map(stem);
  if (!terms.length) return [];
  const has = (text: string, t: string) => ` ${text.replace(/\bto dos?\b/g, "todo")}`.includes(` ${t}`);
  return all.map((c, i) => ({ c, i, score: terms.every((t) => has(c.find, t)) ? terms.filter((t) => has(plain(c.say), t)).length * 2 + (terms.every((t) => has(c.known, t)) ? (c.front ? 4 : 2) : 0) : -1 }))
    .filter((x) => x.score >= 0).sort((a, b) => b.score - a.score || a.i - b.i).map((x) => x.c);
}

export interface ChoiceGroup { app: string; icon: string; choices: Choice[]; /** How many more it has. */ more: number }
/** The steps by app: the plain ones, or with `all` every one. */
export function grouped(choices: readonly Choice[], all: boolean): ChoiceGroup[] {
  const by = new Map<string, Choice[]>();
  for (const c of choices) by.set(c.app, [...(by.get(c.app) ?? []), c]);
  return [...by].map(([app, list]) => {
    const front = all ? list : list.filter((c) => c.front);
    const shown = front.length ? front : list.filter((c) => !INNER.test(c.id)).slice(0, 4);
    return { app, icon: list[0]?.icon ?? "box", choices: shown, more: list.length - shown.length };
  }).filter((g) => g.choices.length);
}

// ---------------------------------------------------------------- what is in a list

/** Fields of the things in lists whose apps don't say what they hold. */
const KNOWN_ITEMS: Readonly<Record<string, readonly string[]>> = { "files.list.v1": ["name", "path"], "files.search.v1": ["name", "path"] };
const SAYS_IT = ["title", "name", "text", "summary", "label"];
type Before = readonly { action: string; each?: string }[];

/** The plain fields of one thing in a list a step before found: "text", "note". */
export function itemFields(list: string, steps: Before, output: (action: string) => unknown): string[] {
  const [, at, , key] = (wholePath(list) ?? "").split(".");
  const step = steps[Number(at)];
  if (!step || !key) return [];
  const items = propsOf(output(step.action))[key];
  const fields = Object.entries(propsOf(isRecord(items) ? items.items : undefined)).filter(([k, p]) => /^\w+$/.test(k) && isRecord(p) && ["string", "number", "integer"].includes(String(p.type))).map(([k]) => k);
  const all = fields.length ? fields : [...(KNOWN_ITEMS[step.action] ?? [])];
  const rank = (k: string) => (SAYS_IT.includes(k) ? SAYS_IT.indexOf(k) : keyWords(k).some((w) => w === "id") ? 99 : 50);
  return all.sort((a, b) => rank(a) - rank(b));
}

/** How a line about each thing reads when nobody has said: its words, and the note it is in. */
export function lineFor(list: string, steps: Before, output: (action: string) => unknown): string | undefined {
  const fields = itemFields(list, steps, output), main = fields.find((f) => SAYS_IT.includes(f));
  if (!main) return undefined;
  const note = ["note", "noteTitle"].find((f) => fields.includes(f));
  return `- {{item.${main}}}${note ? ` (in {{item.${note}}})` : ""}`;
}

// ---------------------------------------------------------------- a step just chosen

const MOMENT = /\bmilliseconds\b|\bunix ms\b|\bms time\b/i;
/** Does this field take a moment as a number nobody would type? */
export const isMoment = (p: unknown): boolean => isRecord(p) && (p.type === "number" || p.type === "integer") && typeof p.description === "string" && MOMENT.test(p.description);

const TEXT_FIELD = /^(?:text|content|markdown|body)$/;
/** The newest text a step before gave, as a template. */
function textBefore(steps: Before, output: (action: string) => unknown): string | undefined {
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (!s || s.each) continue;
    const key = ["text", "markdown"].find((k) => { const p = propsOf(output(s.action))[k]; return isRecord(p) && p.type === "string"; });
    if (key) return `{{steps.${i}.output.${key}}}`;
  }
  return undefined;
}

/** What a step starts with, so that it does something sensible at once: what must be given and can be told from the steps before it. */
export function startInput(a: ListedChoice, steps: Before, output: (action: string) => unknown, each?: string): Record<string, unknown> {
  if (a.id === QUESTION) return { question: "", kind: "words" };
  const props = propsOf(a.input), required = isRecord(a.input) && Array.isArray(a.input.required) ? a.input.required.map(String) : [];
  const lists = listsBefore(steps, steps.length, output), last = lists[lists.length - 1];
  const inEach = each ? itemFields(each, steps, output) : [];
  const out: Record<string, unknown> = {};
  for (const key of required) {
    const p = props[key], type = isRecord(p) ? p.type : undefined;
    if (isMoment(p)) out[key] = /^(?:to|until|before|end)/i.test(key) ? "{{nowMs}}" : "{{weekAgoMs}}";
    else if (key === "items" && type === undefined && last) out[key] = last.value;
    else if (type === "string" && /^(?:from|to)$/.test(key)) out[key] = key === "from" ? "{{weekAgo}}" : "{{today}}";
    else if (type === "string" && inEach.length) {
      const same = inEach.includes(key) ? key : /^(?:text|title|name|query)$/.test(key) ? inEach.find((f) => SAYS_IT.includes(f)) : undefined;
      if (same) out[key] = `{{item.${same}}}`;
    } else if (type === "string" && TEXT_FIELD.test(key)) { const t = textBefore(steps, output); if (t) out[key] = t; }
  }
  if (a.id === TEXT_LIST && typeof out.items === "string") { const line = lineFor(out.items, steps, output); if (line) out.line = line; }
  return out;
}

// ---------------------------------------------------------------- what usually comes next

export interface Next { key: string; say: string; /** The steps it adds. */ steps?: NewStep[]; /** Choose what to do with each thing in this list. */ each?: string }

/** "to-dos", "files", "open tabs": the things in a list. */
export const thingsOf = (key: string) => (key === "todos" ? "to-dos" : valueWords(key).toLowerCase());
const start = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Up to three things that usually follow the steps there are, ready to add. None after a step that says it all. */
export function nextAfter(steps: readonly { action: string; each?: string; when?: StepWhen }[], actions: readonly ListedChoice[]): Next[] {
  const of = (id: string) => actions.find((a) => a.id === id);
  const output = (id: string) => of(id)?.output;
  const at = steps.length - 1, last = steps[at], did = last && of(last.action);
  if (!last || !did || last.action === NOTIFY || last.action === BOT_TRIGGER) return [];
  if (did.sideEffect !== "none") {
    if (!of(NOTIFY)) return [];
    const text = last.action === NOTE_NEW || last.action === NOTE_ADD ? "Your note is ready." : `Done: ${sayOf(did)}.`;
    return [{ key: "done", say: "Tell me when it is done", steps: [{ action: NOTIFY, label: "Tell me it is done", input: { text }, ...(last.when ? { when: last.when } : {}) }] }];
  }
  const list = listsBefore(steps, steps.length, output).find((l) => l.step === at);
  const text = ["text", "markdown"].find((k) => { const p = propsOf(output(last.action))[k]; return isRecord(p) && p.type === "string"; });
  if (!list && (!text || last.each)) return [];
  // Without words of its own, the list is written as text first.
  const made: NewStep[] = text && !last.each || !list ? [] : [{ action: TEXT_LIST, label: "Write them as a list", input: { items: list.value, line: lineFor(list.value, steps, output) ?? "- {{item}}" } }];
  const words = `{{steps.${at + made.length}.output.${made.length ? "text" : text}}}`;
  // From a list that was found, or from the text itself: a week with nothing leaves no empty note.
  const when: StepWhen = { value: findsBefore(steps, steps.length, output).find((f) => f.step === at)?.value ?? words, is: "some" };
  const things = list && !last.each ? thingsOf(list.key) : "", them = list ? "them" : "it";
  const out: Next[] = [];
  if (of(NOTE_NEW)) out.push({ key: "note", say: `Write ${them} in a new note`, steps: [...made, { action: NOTE_NEW, label: `Write ${them} in a new note`, input: { text: `${things ? start(things) : "Notes"}, {{today}}\n\n${words}` }, when }] });
  if (of(NOTE_ADD)) out.push({ key: "add", say: `Add ${them} to a note I have`, steps: [...made, { action: NOTE_ADD, label: `Add ${them} to a note`, input: { title: things ? start(things) : "My notes", heading: "{{today}}", text: words }, when }] });
  if (list && !last.each) out.push({ key: "each", say: `Do something with each ${eachThing(list.value)}`, each: list.value });
  return out;
}

/** The actions a step can never be: Recipes' own that a run does not do itself, and the rest of the Agent's. */
export const canBeStep = (a: Pick<ListedChoice, "id" | "appId">, own: readonly { id: string }[]): boolean =>
  own.some((o) => o.id === a.id) || a.id === BOT_TRIGGER || (a.appId !== APP_ID && a.appId !== AGENT_APP);
