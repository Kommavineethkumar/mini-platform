// Labs, Ask from where it asked, round forty-one: the agent's no on its own tab is left behind (core/agentNo.ts). agentPrompts.ts
// calls `agentRefusal` before it sends the agent's no to the engine, while the request still waits, because what was pressed as the
// request arrived (askEarly.ts) is only kept while it waits; the returned function notes the no once the engine took it. It only
// notes: the answer itself, and what the agent may answer, are unchanged.
import { askWhereOn, noteAgentNo } from "./askWhere";
import { askFromOf, type AskAnchor } from "./core/askAnchor";
import { embeddedAsker, permissionKey, type PermissionPrompt } from "./core/prompts";
import { earlyAnchorOf } from "./askEarly";
import { tabs } from "./state";

/** How long the note waits for what was pressed as the request arrived, when that look has not finished yet. */
export const AGENT_NO_LOOK_MS = 1500;

/**
 * Before the agent's no goes to the engine: returns what to call once it went. Nothing is noted with the switch off, on a private
 * tab, or when the tab is not the agent's own (the person's own tabs' prompts are theirs, and the agent can't answer them).
 */
export function agentRefusal(p: PermissionPrompt, tab: { id: string; url: string; agent?: boolean; private?: boolean }, runName?: unknown): () => void {
  if (!askWhereOn.peek() || !tab.agent || tab.private) return () => {};
  const early = earlyAnchorOf(p.requestId);
  const framed = embeddedAsker(p, tab.url);
  const key = permissionKey(p);
  const url = tab.url;
  return () => {
    // A page that changed meanwhile is not the one the agent said no on: nothing is noted for it.
    const note = (a: AskAnchor | null) => tabs.peek().tabs.find((t) => t.id === tab.id)?.url === url && noteAgentNo({ id: tab.id, url, private: !!tab.private }, p.origin, key, typeof runName === "string" ? runName : "", Date.now(), askFromOf(a, framed?.frame ?? null, true));
    if (!early) { note(null); return; }
    let done = false;
    const once = (a: AskAnchor | null) => { if (!done) { done = true; note(a); } };
    const t = setTimeout(() => once(null), AGENT_NO_LOOK_MS);
    early.then((a) => { clearTimeout(t); once(a); }, () => { clearTimeout(t); once(null); });
  };
}
