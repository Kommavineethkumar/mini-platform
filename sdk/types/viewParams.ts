// Hand-offs to a view that is already open (CONTRACT § 5, `view.params`). When a second open targets a view that is running, the
// shell does not reload it: it sends shell → app `command view.params` on the `command` carrier. `args.params` is the full params
// value (the Agent reads it there); when the params are an object its own fields are also spread into `args`, so apps that read
// `args.recipeId` directly work too. A pop-out hand-off adds `handoffId` (and `redelivered` when an earlier document already got it);
// the app answers `commandResult {output: {applied}}` once its listener has applied them.
//
// Shared by the shell (which builds it) and apps (which narrow a `command` to it), so neither side re-derives the shape.

/** The command name on the `command` carrier. */
export const VIEW_PARAMS = "view.params";

/** `args` of `command view.params`. */
export type ViewParamsArgs = Record<string, unknown> & {
  /** The full params of the open, whatever their shape. */
  params: unknown;
  /** A pop-out hand-off's id; the app answers `{applied}` for it. */
  handoffId?: string;
  /** An earlier document already received this hand-off (skip one-time effects). */
  redelivered?: true;
};

/** Shell → app: the view got new params. */
export interface ViewParamsCommand {
  mini: 1;
  type: "command";
  name: typeof VIEW_PARAMS;
  args: ViewParamsArgs;
  id?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Build the message body (without `mini`) for `params`. Pure, so both sides test it the same way. */
export function viewParamsCommand(params: unknown): { type: "command"; name: typeof VIEW_PARAMS; args: ViewParamsArgs } {
  return { type: "command", name: VIEW_PARAMS, args: isObj(params) ? { ...params, params } : { params } };
}

/** Whether a bridge message is `command view.params` with well-formed args. */
export function isViewParamsCommand(m: unknown): m is ViewParamsCommand {
  return isObj(m) && m.mini === 1 && m.type === "command" && m.name === VIEW_PARAMS && isObj(m.args) && "params" in m.args;
}
