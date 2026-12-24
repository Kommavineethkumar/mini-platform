// How the app talks to the page side of Page checks (agent.js): one short expression per call, and the whole script again only when
// the document in the tab does not have it yet (a new page). Loaded with the feature, never at boot.
import source from "./agent.js?raw";
import type { PageOp, PageReply } from "../core/wire";

/** From its first bracket to its last: an engine may wrap what it evaluates, so nothing goes before or after the expression. */
export const AGENT_SOURCE: string = source.slice(source.indexOf("\n(() => {") + 1).trimEnd();

/** `op` with `args`, answered `{missing: true}` by a document that has no agent. `args` go in as JSON, never as code. */
export const callScript = (op: PageOp, args: unknown = {}): string =>
  `(function(){var a=window.__miniPageCheck;return a?a.run(${JSON.stringify(op)},${JSON.stringify(args ?? {}).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")}):{missing:true}})()`;

export type Eval = (script: string) => Promise<unknown>;

/** Ask the page. A page that cannot answer (no document yet, a dialog open, an engine without scripts) rejects with its own error. */
export async function askPage<T>(run: Eval, op: PageOp, args: unknown = {}): Promise<PageReply<T>> {
  const script = callScript(op, args);
  let r = (await run(script)) as (PageReply<T> & { missing?: boolean }) | null;
  if (!r || r.missing) {
    await run(AGENT_SOURCE);
    r = (await run(script)) as (PageReply<T> & { missing?: boolean }) | null;
  }
  if (!r || r.missing || typeof r !== "object") throw new Error("The page did not answer.");
  if (typeof r.error === "string") throw new Error(r.error);
  return r;
}
