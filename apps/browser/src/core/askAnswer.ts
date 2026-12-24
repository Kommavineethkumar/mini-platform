// The words of the permission bar (ui/Prompts.tsx PermissionBarClassic): who asks for what, how long an answer lasts, and what was
// answered. Words only: which answers exist and what is kept is decided in the bar. Pure, so it is tested without a window.
import { type PermissionPrompt, embeddedAsker, originLabel, permissionsPhrase } from "./prompts";

type Asked = Pick<PermissionPrompt, "origin" | "permission" | "includes" | "top">;

/** The page a request from a part of another site is shown in ("news.example"), or null when the page's own site asks. */
export const askedInside = (p: Asked, pageUrl?: string): string | null => embeddedAsker(p, pageUrl)?.page ?? null;

/** The whole question in one line, for the bar's name: who asks, where it is embedded, and everything a yes covers. */
export function askTitle(p: Asked, pageUrl?: string): string {
  const inside = askedInside(p, pageUrl);
  return `${originLabel(p.origin)}${inside ? `, a part of this page on ${inside},` : ""} wants to ${permissionsPhrase(p)}`;
}

/** What the bar is about to keep: for the agent's task (`run`), for the site, or nothing past this request. */
export interface Lasting { run: boolean; remember: boolean }

const ONCE = "This time only. The site can ask again.";
const kept = (p: Asked, pageUrl?: string) =>
  `Kept until you change it in Site information${askedInside(p, pageUrl) ? ` on ${originLabel(p.origin)}` : ""}.`;

/** How long the answer about to be given lasts. For an agent's task only a yes is kept, and only for that task. */
export const lastsLine = (p: Asked, how: Lasting, pageUrl?: string): string =>
  how.run ? "A yes is for this task only." : how.remember ? kept(p, pageUrl) : ONCE;

/** What was answered, said once the page has the answer: "Blocked: maps.example can't know your location. This time only. …" */
export function answeredLine(p: Asked, allow: boolean, how: Lasting, pageUrl?: string): string {
  const said = `${allow ? "Allowed" : "Blocked"}: ${originLabel(p.origin)} ${allow ? "can" : "can’t"} ${permissionsPhrase(p)}.`;
  return `${said} ${how.run && allow ? "For this task only." : !how.run && how.remember ? kept(p, pageUrl) : ONCE}`;
}
