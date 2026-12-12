// Labs, Ask from where it asked, round thirty-one: the mark a lasting answer leaves on the button that asked, when it settled a
// request without a card (pages.ts `autoAnswer`). The address already says "Allowed as before" for a moment (round twenty-three);
// now the control the person just pressed keeps a small chip saying what was allowed, or what was not allowed, as before. The
// script and its rules are in core/askBeforeMark.ts.
//
// When: only on the person's own tabs (never private or agent tabs, where lasting answers never apply), only for the page's own
// origin, only with the switch on. Where: the control the engine's page layer says was pressed, else the page-script guess, as the
// card does. How long: until the tab navigates or closes, the control leaves the page, the site's lasting answer for any permission
// it shows changes (Ask again, Forget this site, the other answer given), or the switch goes off. It only shows: the request was
// already answered by the person's own earlier answer, and nothing here answers, widens or keeps anything.
import { effect, untracked } from "@preact/signals";
import { askWhereOn } from "./askWhere";
import { ASK_ANCHOR_FRESH_MS, clearMarkScript, engineAnswered, readAnchor } from "./core/askAnchor";
import { beforeMarkDrawn, beforeMarkHolds, beforeMarkId, beforeMarkPerms, beforeMarkScript } from "./core/askBeforeMark";
import { permissionSiteKey, sitePerms } from "./live";
import type { AnchorArgs } from "./webview";

type Run = (script: string) => Promise<unknown>;
type Engine = (a: AnchorArgs) => Promise<unknown>;
type Decision = "allow" | "deny";

/** The tab a request was settled on: what the mark needs of it. */
export interface BeforeTab { id: string; url: string; private?: boolean; agent?: boolean; profile?: string }

interface BeforeMark { id: string; tabId: string; url: string; siteKey: string; perms: string[]; decision: Decision; run: Run }

/** The most settled-as-before marks one tab keeps at once; the oldest goes first. */
export const BEFORE_MARKS_PER_TAB = 4;

const marks = new Map<string, BeforeMark>();
let watching = false;

const quiet = (p: Promise<unknown> | undefined) => { void p?.catch(() => {}); };
const originOf = (url: string) => { try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; } };

function drop(m: BeforeMark) {
  marks.delete(m.id);
  quiet(m.run(clearMarkScript(m.id)));
}

function sweep() {
  const on = askWhereOn.peek();
  const answers = sitePerms.peek();
  for (const m of [...marks.values()]) if (!on || !beforeMarkHolds(m, answers[m.siteKey])) drop(m);
}

function watch() {
  if (watching) return;
  watching = true;
  effect(() => { void askWhereOn.value; void sitePerms.value; untracked(sweep); });
}

/**
 * A lasting answer just settled this request on this tab without a card: leave the mark on the control that asked. `perms` are the
 * request's permissions; `how.engine` asks the engine's page layer (pages.ts `anchorIn`), `how.run` runs the page script (`evalIn`).
 * Resolves true when a mark was drawn. Never throws.
 */
export async function markAsBefore(tab: BeforeTab, origin: string, perms: readonly string[], decision: Decision, requestId: string, how: { run: Run; engine?: Engine }): Promise<boolean> {
  if (!askWhereOn.peek() || tab.private || tab.agent) return false;
  const page = originOf(tab.url);
  if (!page || page !== origin) return false;
  const siteKey = permissionSiteKey(origin, tab.profile);
  const shown = beforeMarkPerms(perms, decision, sitePerms.peek()[siteKey]);
  if (shown.length === 0) return false;
  // The engine's own answer first, where it has one: the control actually pressed, from trusted presses. When it answered and
  // found no control (nothing pressed, or a frame), there is nothing to mark: the guess is only for an engine with no answer.
  let at: { x: number; y: number; w: number; h: number } | undefined;
  let name: string | undefined;
  if (how.engine) {
    try {
      const raw = await how.engine({ origin, pressedWithin: ASK_ANCHOR_FRESH_MS, draw: false });
      if (engineAnswered(raw)) {
        const a = readAnchor(raw);
        if (a?.kind !== "element") return false;
        at = a.box;
        name = a.name;
      }
    } catch { /* an engine without the op: the page-script guess */ }
  }
  if (!askWhereOn.peek()) return false;
  const id = beforeMarkId(requestId);
  let raw: unknown;
  try { raw = await how.run(beforeMarkScript({ requestId, origin, perms: shown, decision, ...(at ? { at, ...(name ? { name } : {}) } : {}) })); } catch { return false; }
  if (!beforeMarkDrawn(raw)) return false;
  // One mark per permission set on a tab: a press asking again replaces the earlier one, and a tab keeps only the newest few.
  const key = shown.join("+");
  for (const m of [...marks.values()]) if (m.tabId === tab.id && m.perms.join("+") === key) drop(m);
  const mine = [...marks.values()].filter((m) => m.tabId === tab.id);
  for (const m of mine.slice(0, Math.max(0, mine.length - (BEFORE_MARKS_PER_TAB - 1)))) drop(m);
  marks.set(id, { id, tabId: tab.id, url: tab.url, siteKey, perms: shown, decision, run: how.run });
  if (!watching) watch();
  // The switch or the answer may have changed while the page drew it.
  sweep();
  return marks.has(id);
}

/** The tabs changed (pages.ts): a mark goes when its tab closes or navigates. */
export function endBeforeMarks(tabs: readonly { id: string; url: string }[]): void {
  if (marks.size === 0) return;
  const byId = new Map(tabs.map((t) => [t.id, t.url]));
  for (const m of [...marks.values()]) if (byId.get(m.tabId) !== m.url) drop(m);
}

/** The settled-as-before marks still on their pages (tests). */
export const beforeMarks = () => [...marks.values()].map((m) => ({ id: m.id, tabId: m.tabId, perms: [...m.perms], decision: m.decision }));
/** Tests: start over. */
export function resetBeforeMarksForTests(): void { marks.clear(); }
