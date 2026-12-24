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
