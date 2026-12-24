// What the Activity page's two text filters ask the portal for, and what they match on the page. The portal knows only
// its own terms: `action` is a recorded name or the first part of one ("member.remove", "member"), `target` a kind of
// thing or a piece of its record id. It finds nothing for "Ana", "ana@acme.test" or "removed", which are the words the
// page shows, so those are looked for in the events already loaded. Pure, unit-tested in auditFilter.test.ts.
import { auditWords, isAuditNoun } from "./adminWords";

/** The recorded name to ask the portal for, or undefined when the text is plain words to look for here. `linked` is the filter a link opened the page with: always the portal's own term. */
export function serverAction(text: string, linked?: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (t === linked?.trim()) return t;
  const low = t.toLowerCase();
  return isAuditNoun(low) || /^[a-z_]+(\.[a-z_]+)+$/.test(low) ? low : undefined;
}

/** The kind of thing or the record id to ask the portal for, or undefined when the text is a name or an email to look for here. */
export function serverTarget(text: string, linked?: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (t === linked?.trim()) return t;
  const low = t.toLowerCase();
  return isAuditNoun(low) || /^[a-z]+(_[a-z]+)*_[0-9a-f]{6,}$/.test(low) ? low : undefined;
}

/** True when every word typed is in what the page says for an action ("Removed a member") or in its recorded name. */
export function matchesAction(action: string, text: string): boolean {
  const hay = `${auditWords(action)} ${action}`.toLowerCase();
  return text.trim().toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
