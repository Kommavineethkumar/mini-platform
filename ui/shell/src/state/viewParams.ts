// Hand-offs to a view that is already open (CONTRACT § 5, `view.params`). Pure, so it is unit-tested.

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The `command` that tells a running view about the params of a second open. `args.params` is the full value (the Agent reads
 * it there); when the params are an object its own fields are also spread into `args`, so apps that read `args.recipeId`
 * directly work too.
 */
export function viewParamsCommand(params: unknown): { type: "command"; name: "view.params"; args: Record<string, unknown> } {
  return { type: "command", name: "view.params", args: isObj(params) ? { ...params, params } : { params } };
}
