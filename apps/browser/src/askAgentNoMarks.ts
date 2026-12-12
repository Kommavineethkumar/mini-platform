// Labs, Ask from where it asked, round forty-three: the agent's no leaves a struck chip on the button itself.
//
// Round forty-one left the agent's no behind in the address and in site information (askAgentNo.ts, core/agentNo.ts), but the
// button that asked showed nothing, so "Join with camera" that did nothing still had no reason on the page itself, which is where
// the person looks (browse.html#ask-where: "left behind as a small mark, on the button and in the address"). Round thirty-one's
// chip, grey with each glyph struck through (core/askBeforeMark.ts), was only for the person's own tabs. Now the same chip is left on
// the control the agent used, found as the request arrived (askEarly.ts), when the request came from the page's own origin.
//
// It lives exactly as long as the agent's no it shows: it goes when the tab's page changes or closes, when the person answers the
// same request on that tab, or when the switch goes off (each takes the no off the list in askWhere.ts, and the chip follows).
// It only shows: it ignores the pointer, answers nothing, is never consulted, never stored, never on a private tab.
import { effect, untracked } from "@preact/signals";
import { agentNoes, askWhereOn } from "./askWhere";
import type { AskAnchor } from "./core/askAnchor";
import { clearMarkScript, permissionsOfKey } from "./core/askAnchor";
import { beforeMarkDrawn, beforeMarkId, beforeMarkScript } from "./core/askBeforeMark";

type Run = (script: string) => Promise<unknown>;

/** The tab the agent said no on: what the chip needs of it. */
export interface NoTab { id: string; url: string; private?: boolean; agent?: boolean }

interface NoMark { id: string; tabId: string; url: string; origin: string; permission: string; run: Run }

/** The most agent-no chips one tab keeps at once; the oldest goes first. */
export const AGENT_NO_MARKS_PER_TAB = 4;

/** The id a chip is kept under on the page: never the same as a settled-as-before mark's. */
export const agentNoMarkRequest = (requestId: string): string => `agent-no:${requestId}`;

const marks = new Map<string, NoMark>();
let watching = false;

const quiet = (p: Promise<unknown> | undefined) => { void p?.catch(() => {}); };
const pageOrigin = (url: string) => { try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; } };

function drop(m: NoMark) {
  marks.delete(m.id);
  quiet(m.run(clearMarkScript(m.id)));
}

/** A chip stays only while the switch is on and its no is still on the list, for the same page. */
function sweep() {
  const on = askWhereOn.peek();
  const noes = agentNoes.peek();
  for (const m of [...marks.values()]) {
    const holds = on && noes.some((x) => x.tabId === m.tabId && x.url === m.url && x.origin === m.origin && x.permission === m.permission);
    if (!holds) drop(m);
  }
}

function watch() {
  if (watching) return;
  watching = true;
  effect(() => { void askWhereOn.value; void agentNoes.value; untracked(sweep); });
}

/**
 * The agent's no was just noted (askAgentNo.ts): leave the struck chip on the control the agent used, at the box found as the
 * request arrived. Only for a control (never an embedded frame, never with no anchor), the page's own origin, an agent's tab that is
 * not private, and the switch on. `permission` is the request's permission key ("camera+microphone"). Resolves true when drawn.
 * Never throws.
 */
export async function markAgentNo(tab: NoTab, origin: string, permission: string, anchor: AskAnchor | null, requestId: string, run: Run): Promise<boolean> {
  if (!askWhereOn.peek() || !tab.agent || tab.private) return false;
  if (anchor?.kind !== "element") return false;
  const page = pageOrigin(tab.url);
  if (!page || page !== origin) return false;
  const perms = permissionsOfKey(permission);
  if (perms.length === 0) return false;
  const req = agentNoMarkRequest(requestId);
  const id = beforeMarkId(req);
  let raw: unknown;
  try { raw = await run(beforeMarkScript({ requestId: req, origin, perms, decision: "deny", at: anchor.box, name: anchor.name })); } catch { return false; }
  if (!beforeMarkDrawn(raw)) return false;
  // One chip per permission set on a tab: the agent saying no again replaces the earlier one, and a tab keeps only the newest few.
  for (const m of [...marks.values()]) if (m.tabId === tab.id && m.permission === permission && m.id !== id) drop(m);
  const mine = [...marks.values()].filter((m) => m.tabId === tab.id && m.id !== id);
  for (const m of mine.slice(0, Math.max(0, mine.length - (AGENT_NO_MARKS_PER_TAB - 1)))) drop(m);
  marks.set(id, { id, tabId: tab.id, url: tab.url, origin, permission, run });
  if (!watching) watch();
  // The no may have gone (the page changed, the person answered, the switch went off) while the page drew it.
  sweep();
  return marks.has(id);
}

/** The agent-no chips still on their pages (tests). */
export const agentNoMarks = () => [...marks.values()].map((m) => ({ id: m.id, tabId: m.tabId, origin: m.origin, permission: m.permission }));
/** Tests: start over. */
export function resetAgentNoMarksForTests(): void { marks.clear(); }
