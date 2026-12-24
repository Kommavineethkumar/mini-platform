// View params that ask for something once. The command bar and the home page open the Agent with the person's words and it
// sends them as it starts; an app can hand it words to send the same way (`send: true`, apps/agent/src/core/launch.ts). Kept in
// the layout after that, they would be sent again by the next start that reads the layout: Mini restarted, the frame
// reloaded, the view brought back from "Pick up where you left off". So they are dropped once the view has them, and what
// says where the view is (its chat) stays. Pure.

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const WORDS = ["prompt", "prefill", "text"] as const;

/** These params make the view send words as it takes them. */
export const sendsOnce = (params: unknown): boolean =>
  isObj(params) && (params.send === true || params.source === "palette") && WORDS.some((k) => typeof params[k] === "string");

/** What is left to keep of `params` once the view has them: all of them, unless they send. Undefined when nothing is. */
export function keptParams(params: unknown): unknown {
  if (!isObj(params) || !sendsOnce(params)) return params;
  const { prompt: _p, prefill: _f, text: _t, send: _s, source: _o, attachments: _a, page: _g, ...rest } = params;
  return Object.keys(rest).length ? rest : undefined;
}
