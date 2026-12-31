// A hand-off to the Agent, or something sent to the person's phone through Remote, is used once.
//
// Asking from the search bar, a recipe, the Dashboard or "Ask the Agent beside it" opens the Agent with the question in its
// view params (`apps/agent/src/core/launch.ts`, `parseLaunch`). A pane keeps its params: they are saved with the layout and
// given to its frame again whenever that frame starts again (a restart, a reload, an app update, a room, a window of its
// own). So the same question was asked again every time, and a page or a session's output was attached again.
//
// - Once the pane's frame has the hand-off, the pane keeps only what says where it is (`withoutHandoff`): the chat, the run,
//   the bot. The Agent keeps an unsent message itself, so nothing the person has not sent is lost by this.
// - A hand-off found in something saved (closed before the frame started, or saved by an older Mini) is a draft for the
//   person to read and send: it is never sent by itself (`restingParams`).
//
// "Send to my phone" (Remote's `share.url` and `share.text`) goes to the phone as Remote's view gets it, so it is the same: the
// pane lets go of it once the frame has it, and nothing found in something saved is ever sent (what was sent is held by
// state/toPhoneStore.ts, not by the pane).

import * as MINI from "@mini/types/appIds";

const AGENT = MINI.agent;
/** What `parseLaunch` reads, `skills` (opens the Skills sheet), and `ideas` and `idea` (what the Agent can do, or one thing of it). Everything else says where the view is, and stays. */
const ONCE: ReadonlySet<string> = new Set(["prefill", "prompt", "text", "page", "attachments", "send", "source", "mode", "recipe", "crossing", "from", "fresh", "intent", "data", "skills", "ideas", "idea", "startWith"]);

/**
 * A tab another app asked for in the Terminal, with a command at its prompt: once it is open, starting the pane again must not
 * open another (the Terminal keeps its own tabs), and nor may a table handed to Tables, which keeps it itself. The changes, the places and the search the Editor was asked to show are the same: a list from yesterday must
 * not open over the person's files again, and a commit message used once must not go in the box again. Links another app had the Browser open together are the same: the Browser keeps its tabs. So is a link to put on a task: whichever app takes it asks which task, once. One found in
 * something saved is dropped: nobody is asking for it now, and a link may name a file or a chat that has no place in a saved layout.
 * Nor does Builder ask again what should change in an app after the suggestion was sent, nor offer again a thing to make an app from:
 * a table comes with its rows, which have no place in a saved layout. Nor does Bills open its form again with what a page said once, nor Trips. Nor does Countdowns with a day that was added, nor Belongings with something that was bought.
 */
const ONCE_INTENTS: ReadonlySet<string> = new Set(["open.terminal", "show.changes", "open.places", "find.text", "commit.message", "open.table", "task.link", "open.links", "builder.suggest", "make.app", "create.bill", "create.countdown", "create.belonging", "pick.booking"]);
/**
 * Someone's details, or a contacts file, sent to People: its Add box and its import hold them from there. Kept with the pane, an old
 * signature would open the Add box again at every start, and the words would stay in the saved layout.
 */
const PEOPLE = MINI.people, PEOPLE_ONCE: ReadonlySet<string> = new Set(["share.text", "share.file"]);
const REMOTE = MINI.remote, REMOTE_ONCE: ReadonlySet<string> = new Set(["share.text", "share.url"]);
/**
 * What an app of Mini's own puts away itself the moment it gets it: the Browser has the link in a tab, Text tools has the words in its box and
 * keeps them, the others put it in a form or a list. Kept with the pane, the last link opened again at every start of Mini, a form came back
 * after it was filled in, and in Text tools the old words went over what the person had written since. An app of somebody else's may show what
 * it was sent and keep no copy, so it goes on getting it.
 */
const SENT_ONCE: Readonly<Record<string, readonly string[]>> = {
  [MINI.articles]: ["share.url"],
  [MINI.browser]: ["open.url"],
  [MINI.cookbook]: ["share.text", "share.url"],
  [MINI.countdowns]: ["share.text"],
  [MINI.editor]: ["share.text"],
  [MINI.flashcards]: ["share.text"],
  [MINI.invoices]: ["share.text"],
  [MINI.qrcodes]: ["share.text", "share.url"],
  [MINI.texttools]: ["share.text"],
  [MINI.watchread]: ["share.text", "share.url"],
};
/**
 * The project a new app is for, sent to Builder with what the project is for (state/builderHook.ts `startInBuilder`). Builder holds it from
 * there. The projects stay on this device, so none of it is kept with the pane, and a start later opens the last app and not a new one.
 */
const BUILDER = MINI.builder;
const withoutProject = (params: Record<string, unknown>): Record<string, unknown> | undefined => {
  const { forProject: _project, start: _start, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
};
/** A picture sent to a board or a session is on it, or offered, from the first delivery; kept with the pane it would weigh down the saved layout. */
const PICTURE_ONCE: ReadonlySet<string> = new Set([MINI.canvas, MINI.creative]);
/** A session to begin, put in Creative's form from the launcher's "New" rows: once it is there, another start must not fill the form again. */
const CREATIVE = MINI.creative;
const withoutBegin = (params: Record<string, unknown>): Record<string, unknown> | undefined => {
  const { begin: _begin, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
};
const withoutIntent = (params: Record<string, unknown>): Record<string, unknown> | undefined => {
  const { intent: _intent, data: _data, from: _from, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
};
const usedOnce = (appId: string, params: Record<string, unknown>): boolean => typeof params.intent === "string" && (ONCE_INTENTS.has(params.intent) || (PICTURE_ONCE.has(appId) && params.intent === "share.file") || (appId === PEOPLE && PEOPLE_ONCE.has(params.intent)) || (appId === REMOTE && REMOTE_ONCE.has(params.intent)) || (Object.hasOwn(SENT_ONCE, appId) && SENT_ONCE[appId]?.includes(params.intent) === true));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * "Start something" (`startWith`, docs/CONTRACT.md) is asked for once, of any app. Kept with the pane, every start of Mini would
 * begin over what the person has done since: a blank note, the first step again. One with a `title` stays: it means the thing of that
 * name, which is there after a restart too ("Notes from my reading").
 */
const starts = (params: Record<string, unknown>): boolean => typeof params.startWith === "string" && typeof params.title !== "string";
const withoutStart = (params: Record<string, unknown>): Record<string, unknown> | undefined => {
  const { startWith: _startWith, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
};

/** A view's params once its frame has them. The same object when there was no hand-off in it. */
export function withoutHandoff(appId: string, params: unknown): unknown {
  if (isRecord(params) && starts(params)) return withoutStart(params);
  if (appId === BUILDER && isRecord(params) && "forProject" in params) return withoutProject(params);
  if (isRecord(params) && usedOnce(appId, params)) return withoutIntent(params);
  if (appId === CREATIVE && isRecord(params) && "begin" in params) return withoutBegin(params);
  if (appId !== AGENT || !isRecord(params) || !Object.keys(params).some((k) => ONCE.has(k))) return params;
  const rest = Object.fromEntries(Object.entries(params).filter(([k]) => !ONCE.has(k)));
  return Object.keys(rest).length ? rest : undefined;
}

/** Something was handed over in these params, and is lost if the frame never gets them. Everything else only says where to be. */
export const isHandoff = (appId: string, params: unknown): boolean => isRecord(params) && (typeof params.intent === "string" || withoutHandoff(appId, params) !== params);

/** A view's params as they come back from something saved: a question in them waits in the message box. */
export function restingParams(appId: string, params: unknown): unknown {
  if (!isRecord(params)) return params;
  // A pane showing an app of another workspace (D103) keeps that app's params inside its own.
  if (appId === "core") return typeof params.app === "string" && isRecord(params.params) ? { ...params, params: restingParams(params.app, params.params) } : params;
  if (starts(params)) return withoutStart(params);
  if (usedOnce(appId, params)) return withoutIntent(params);
  if (appId === BUILDER && "forProject" in params) return withoutProject(params);
  if (appId === CREATIVE && "begin" in params) return withoutBegin(params);
  if (appId !== AGENT || !(params.send === true || params.source === "palette")) return params;
  const { send: _send, source, ...rest } = params;
  // The Agent sends whatever the search bar hands it, so that name is not kept either.
  return source === undefined || source === "palette" ? rest : { ...rest, source };
}
