// Ready-made apps that are a tool or a game rather than a list of things: each is a page of its own (pages/<id>.html) in the format a
// model writes, with the plan kept with it. composeApp writes the others from a spec (spec.ts). Read only when one is used or pictured.
// Pure: no DOM, no Preact.
import type { AppHeader } from "../app/format";
import { applyStyle } from "../app/look";
import { deriveCaps } from "../app/permissions";
import { styleOf } from "../app/planread";
import { sanitize } from "../app/sanitize";

export interface ReadyPage {
  id: string;
  name: string;
  /** What it is, in one sentence of at most 120 characters. */
  description: string;
  /** A symbol of the kit or of the app symbols (core/appIcon.ts). */
  icon: string;
  /** The page, with its own styles and script and without the style line, which `plan` has. */
  html: string;
  /** The plan kept with the app, as planOf writes one: APP, FOR, VIEWS, STYLE, FEATURES, RULES, DONE WHEN. */
  plan: string;
}

export function composePage(p: ReadyPage): { html: string; header: AppHeader } {
  const html = sanitize(applyStyle(p.html, styleOf(p.plan))).html;
  return { html, header: { name: p.name, description: p.description, icon: p.icon, permissions: deriveCaps(html, [], []).caps } };
}
