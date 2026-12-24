// Labs: "Show it live" (app setting `labsLiveCards`, off by default). An answer about the person's tasks or spending is a typed copy
// that is old a minute later. When its steps called an action of an app that has a widget for that very thing, the person can put the
// widget itself under the answer (ui/LiveCards.tsx). This is the pure part: which widget an answer is about, and what is kept.
//
// What is kept is only which widget stands under which answer. What the widget shows is read for the screen, drawn and forgotten: it is
// never in the chat's record, a run or anything a model is sent, and the model is not told that the card is there.
import type { ActionInfo, Run, Step } from "./types";

export const LIVE_CARDS_SETTING = "labsLiveCards";
export const liveCardsOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[LIVE_CARDS_SETTING] === true;

const AGENT = "dev.mini.agent";
/** Cards one answer may get, and one chat may keep. */
export const LIVE_PER_ANSWER = 2;
export const LIVE_PER_CHAT = 24;

/** The parts of a widget (`mini.widgets.list()`) that the choice needs. */
export interface LiveWidget { appId: string; id: string; action?: string; privacy?: string }
/** One card: which widget, under which run's answer. Never its data. */
export interface LiveCardRef { run: string; app: string; widget: string; input?: Record<string, unknown> }

type Rule = readonly [app: string, action: RegExp, widget: string, asked?: RegExp];
const DUE = /\b(due|overdue|late|deadlines?|this week|next week|coming up)\b/i;

/**
 * What each app's action is about, as one of its widgets. `action` is matched against the id without the app's own first word and
 * version ("tasks.list"). Only actions that ask for, or change, the very thing the widget shows: reading one note is not the list of
 * notes. The first rule that fits counts; `asked` also looks at the person's own question.
 */
export const LIVE_RULES: readonly Rule[] = [
  ["dev.mini.teamboard", /^today\./, "today"],
  ["dev.mini.teamboard", /^(tasks\.list|work\.tasks|report)$/, "due-soon", DUE],
  ["dev.mini.teamboard", /^(tasks\.list|work\.tasks|task\.(create|update))$/, "my-open"],
  ["dev.mini.notes", /^(todos\.(dated|open|ticked)|todo\.(add|set|reword|remove))$/, "todos"],
  ["dev.mini.schedule", /^(events\.list|day|meetings\.next|live\.upcoming|event\.(create|type))$/, "next"],
  ["dev.mini.cookbook", /^shopping\./, "shopping"],
  ["dev.mini.cookbook", /^week\.(get|plan|change|remove)$/, "tonight"],
  ["dev.mini.platform", /^reminder\.(list|set|remove)$/, "reminders"],
  ["dev.mini.platform", /^clock\.(add|remove)$/, "clock"],
  ["dev.mini.recipes", /^(routines\.list|routine\.(create|pause|resume|skip|list))$/, "next-routines"],
  ["dev.mini.capital", /^hour\.(list|plan|close|done|reopen)$/, "next-hour"],
  ["dev.mini.capital", /^analytics\.weekly$/, "weekly-leverage"],
  ["dev.mini.habits", /^(today|list|tick|skip|add)$/, "today"],
  ["dev.mini.chores", /^(list|add|addmany|done|putoff)$/, "due"],
  ["dev.mini.bills", /^(upcoming|list|add|paid)$/, "upcoming"],
  ["dev.mini.spending", /^(month|overview|add|limit\.set)$/, "month"],
  ["dev.mini.sharedcosts", /^(balances|owed|mine|summary|groups\.list|cost\.add|payment\.add)$/, "balances"],
  ["dev.mini.trips", /^(next|list)$/, "next"],
  ["dev.mini.focus", /^session\.(start|status|pause|resume|extend)$/, "active"],
  ["dev.mini.flashcards", /^(due|decks\.list)$/, "due"],
  ["dev.mini.keepintouch", /^(coming|home|talked)$/, "coming"],
  ["dev.mini.belongings", /^coming$/, "coming"],
  ["dev.mini.articles", /^(posts\.list|recipes\.unread)$/, "new"],
  ["dev.mini.reader", /^library\.list$/, "continue"],
  ["dev.mini.browser", /^tabs\.list$/, "tabs"],
  ["dev.mini.files", /^checkpoint\.(list|create)$/, "checkpoints"],
  ["dev.mini.editor", /^files\.recent$/, "recent"],
  ["dev.mini.terminal", /^sessions$/, "sessions"],
  ["dev.mini.testing", /^(collections|results)$/, "tests"],
  ["dev.mini.sysmon", /^(snapshot|report|check)$/, "summary"],
];

const bare = (action: string): string => action.replace(/^[^.]+\./, "").replace(/\.v\d+$/, "");
const did = (s: Step): s is Step & { action: string } => s.kind === "tool" && s.status === "ok" && typeof s.action === "string" && !s.virtual;

/**
 * The widgets this answer is about, the first thing it looked at first; none for most answers. Only what is installed here now counts
 * (`actions`, `widgets`), only a step that worked, never one of the Agent's own widgets and never one marked secret.
 */
export function liveWidgetsFor(run: Pick<Run, "status" | "steps">, actions: readonly Pick<ActionInfo, "id" | "appId">[], widgets: readonly LiveWidget[], question = ""): LiveWidget[] {
  if (run.status !== "done") return [];
  const out: LiveWidget[] = [];
  for (const s of run.steps) {
    if (!did(s)) continue;
    const app = actions.find((a) => a.id === s.action)?.appId;
    if (!app || app === AGENT) continue;
    const name = bare(s.action);
    const rule = LIVE_RULES.find(([a, on, , asked]) => a === app && on.test(name) && (!asked || asked.test(question)));
    // Any other app: only when the step was the widget's own action.
    const w = widgets.find((x) => x.appId === app && x.privacy !== "secret" && (rule ? x.id === rule[2] : x.action === s.action));
    if (w && !out.includes(w)) out.push(w);
    if (out.length === LIVE_PER_ANSWER) break;
  }
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const name = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;

/** The cards kept for a chat, as storage gives them: anything else in there is dropped, so nothing but references is ever kept on. */
export function readLiveCards(v: unknown): LiveCardRef[] {
  return (Array.isArray(v) ? v : []).filter((x) => isObj(x) && name(x.run) && name(x.app) && name(x.widget)).slice(-LIVE_PER_CHAT)
    .map((x) => ({ run: x.run, app: x.app, widget: x.widget, ...(isObj(x.input) && Object.keys(x.input).length ? { input: x.input } : {}) }));
}
export const sameCard = (a: LiveCardRef, b: LiveCardRef): boolean => a.run === b.run && a.app === b.app && a.widget === b.widget;
/** With `add` under their answers, each once; the oldest go when a chat has too many. */
export const withCards = (cards: readonly LiveCardRef[], add: readonly LiveCardRef[]): LiveCardRef[] =>
  readLiveCards([...cards, ...add.filter((a) => !cards.some((c) => sameCard(a, c)))]);
export const withoutCard = (cards: readonly LiveCardRef[], gone: LiveCardRef): LiveCardRef[] => cards.filter((c) => !sameCard(c, gone));
