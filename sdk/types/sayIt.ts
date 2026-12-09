// Say it, see it (Labs, labs.sayit; docs/design/mini-vision/command.html#chips): the part the shell and Voice share. While the
// shell's command bar takes a spoken command, it tells Voice so (`voice.sayit {on:true}`): Voice then keeps the words it heard in its
// published session (`voice.session` `heard`) and does not hand them to the Agent; the shell shows what it understood and nothing runs
// until the person confirms there. `{on:false}` (the bar closed) puts Voice back to sending words to the Agent as always; Voice also
// forgets it when its session closes. No imports, so the shell, Voice and the tests share one definition.

/** Shell → Voice command: the bar takes the words of the turns that follow (`SayItMessage`). */
export const SAYIT_COMMAND = "voice.sayit";

export interface SayItMessage { on: boolean }

/** The `voice.sayit` arguments, checked. Null for anything that is not `{on: boolean}`. */
export function parseSayIt(args: unknown): SayItMessage | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const on = (args as { on?: unknown }).on;
  return typeof on === "boolean" ? { on } : null;
}
