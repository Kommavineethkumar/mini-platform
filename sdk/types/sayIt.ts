// Say it, see it (Labs, labs.sayit; docs/design/mini-vision/command.html#chips): the part the shell and Voice share. While the
// shell's command bar takes a spoken command, it tells Voice so (`voice.sayit {on:true}`): Voice then keeps the words it heard in its
// published session (`voice.session` `heard`) and does not hand them to the Agent; the shell shows what it understood and nothing runs
// until the person confirms there. `{on:false}` (the bar closed) puts Voice back to sending words to the Agent as always; Voice also
// forgets it when its session closes. No imports, so the shell, Voice and the tests share one definition.

/** Shell → Voice command: the bar takes the words of the turns that follow (`SayItMessage`). */
export const SAYIT_COMMAND = "voice.sayit";

/**
 * The same hand-over is how the menu bar window talks (ui/shell/src/state/glanceTalk.ts): it takes the words and puts them in its own chat.
 * `recorded`: only a recogniser that reads a recording will do, because the microphone is not in this window; Voice then says that it has
 * to be set up rather than listen with the browser's own.
 */
export interface SayItMessage { on: boolean; recorded?: true }

/** Shell → Voice command: say these words aloud (`{text}`), as much of a long answer as is good to listen to. */
export const SAY_COMMAND = "voice.say";
/** Listen now, whatever Voice's own "When you start" says; already listening, nothing changes. */
export const LISTEN_COMMAND = "voice.listen";
/** What was said so far is the whole of it. */
export const SEND_COMMAND = "voice.send";
/** Try again what went wrong last. */
export const RETRY_COMMAND = "voice.retry";

/** The `voice.sayit` arguments, checked. Null for anything that is not `{on: boolean}`. */
export function parseSayIt(args: unknown): SayItMessage | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const on = (args as { on?: unknown }).on;
  return typeof on === "boolean" ? { on, ...(on && (args as { recorded?: unknown }).recorded === true ? { recorded: true as const } : {}) } : null;
}
