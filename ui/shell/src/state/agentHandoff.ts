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

const AGENT = "dev.mini.agent";
const REMOTE = "dev.mini.remote";
/** An intent as a view is handed it (CONTRACT 3.8). */
const SENT: ReadonlySet<string> = new Set(["intent", "data", "from"]);
/** What `parseLaunch` reads, and `skills` (opens the Skills sheet). Everything else says where the view is, and stays. */
const ONCE: ReadonlySet<string> = new Set(["prefill", "prompt", "text", "page", "attachments", "send", "source", "mode", "recipe", "crossing", "from", "fresh", "intent", "data", "skills"]);

/**
 * A tab another app asked for in the Terminal, with a command at its prompt: once it is open, starting the pane again must not
 * open another (the Terminal keeps its own tabs). The changes the Editor was asked to show are the same: a list from yesterday must
 * not open over the person's files again. One found in something saved is dropped: nobody is asking for it now.
 */
const ONCE_INTENTS: ReadonlySet<string> = new Set(["open.terminal", "show.changes"]);
const withoutIntent = (params: Record<string, unknown>): Record<string, unknown> | undefined => {
  const { intent: _intent, data: _data, from: _from, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
};
const usedOnce = (params: Record<string, unknown>): boolean => typeof params.intent === "string" && ONCE_INTENTS.has(params.intent);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A view's params once its frame has them. The same object when there was no hand-off in it. */
export function withoutHandoff(appId: string, params: unknown): unknown {
  if (isRecord(params) && usedOnce(params)) return withoutIntent(params);
  const once = appId === AGENT ? ONCE : appId === REMOTE ? SENT : null;
  if (!once || !isRecord(params) || !Object.keys(params).some((k) => once.has(k))) return params;
  const rest = Object.fromEntries(Object.entries(params).filter(([k]) => !once.has(k)));
  return Object.keys(rest).length ? rest : undefined;
}

/** A view's params as they come back from something saved: a question in them waits in the message box. */
export function restingParams(appId: string, params: unknown): unknown {
  if (!isRecord(params)) return params;
  // A pane showing an app of another workspace (D103) keeps that app's params inside its own.
  if (appId === "core") return typeof params.app === "string" && isRecord(params.params) ? { ...params, params: restingParams(params.app, params.params) } : params;
  if (usedOnce(params)) return withoutIntent(params);
  if (appId === REMOTE) return withoutHandoff(appId, params);
  if (appId !== AGENT || !(params.send === true || params.source === "palette")) return params;
  const { send: _send, source, ...rest } = params;
  // The Agent sends whatever the search bar hands it, so that name is not kept either.
  return source === undefined || source === "palette" ? rest : { ...rest, source };
}
