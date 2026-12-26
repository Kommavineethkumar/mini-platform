// A finished change and what the person did while it ran (docs/design/builder-no-code.md). A turn starts from the draft as it was
// when it was sent, and may take minutes. Meanwhile the person can name the app, keep a note or publish it. Pure.
import type { Draft } from "./types";

/**
 * The draft after a turn: what the turn changed, on top of the draft as it is now. A name or an icon the person chose meanwhile
 * wins over the one the turn gave. Null when another project is open now, so the turn is not that project's.
 */
export function afterTurn(base: Draft, next: Draft, now: Draft | null): Draft | null {
  if (!now || now === base) return next;
  if (now.projectId !== base.projectId) return null;
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== base[k as keyof Draft]));
  return { ...now, ...changed, ...(now.name !== base.name ? { name: now.name } : {}), ...(now.icon !== base.icon ? { icon: now.icon } : {}) };
}
