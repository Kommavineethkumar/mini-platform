// Labs, Ask from where it asked (browse.html#ask-where), round thirteen: the pulse on a background tab. A permission card that is
// waiting in a tab the person is not looking at is published on that tab's sidebar row through two fields the sidebar already has
// (CONTRACT § 3.4): `state.badge` "asking" says a card waits there, and `subtitle` starts with the sentence that names the site
// ("news.example is asking to use your camera"). The shell draws the calm mark from them, on the row and on the pane header when
// the tab is in a pane that is not focused, and only while the tab is not the one in front. Nothing here answers a request.
// Pure: the views (askPulse.ts, sidebar.ts) feed it.
import { originParts, permissionsPhrase, type PermissionPrompt, type Prompt } from "./prompts";

/** The `state.badge` text that marks a tab whose page waits for the person's answer to a permission request. */
export const ASKING_BADGE = "asking";

/**
 * The person's own question on a tab: the first permission request on it that is theirs to answer. A request on a tab an agent
 * drives is the agent's to answer or hand over, so it counts only once the run handed it to the person (`waiting`).
 */
export function personAsk(q: readonly Prompt[], tabId: string): PermissionPrompt | null {
  for (const p of q) if (p.tabId === tabId && p.kind === "permission" && (!p.agent || p.waiting)) return p;
  return null;
}

/**
 * The sentence for the row and the pane header: the asking site (its registrable domain) and what it asks for, in the card's
 * words. A private tab's site never leaves the Browser, so its sentence names only what is asked.
 */
export function askingLine(p: Pick<PermissionPrompt, "origin" | "permission" | "includes">, privateTab: boolean): string {
  const what = permissionsPhrase(p);
  return privateTab ? `Asking to ${what}` : `${originParts(p.origin).site} is asking to ${what}`;
}

/** Tab id to its sentence, for every tab with a card waiting for the person. */
export function askingByTab(q: readonly Prompt[], tabs: readonly { id: string; private?: boolean }[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (q.length === 0) return out;
  for (const t of tabs) {
    const p = personAsk(q, t.id);
    if (p) out[t.id] = askingLine(p, !!t.private);
  }
  return out;
}

/**
 * Round forty-six: the Browser's own tab strip (ui/TabStrip.tsx), shown when Mini's sidebar is not showing the tabs, carries the
 * same calm mark on a tab whose card waits, so a background tab that asks is seen there too. The sentence for one chip, or null:
 * never for the tab in front of this view, whose card is already in view. Shown only: a press on the chip only brings the tab
 * (and its card) to the front, and nothing here answers a request.
 */
export function stripAsking(lines: Readonly<Record<string, string>>, tabId: string, inFront: boolean): string | null {
  if (inFront) return null;
  return Object.prototype.hasOwnProperty.call(lines, tabId) ? lines[tabId]! : null;
}
