// A finished change and what the person did while it ran (docs/design/builder-no-code.md). A turn starts from the draft as it was
// when it was sent, and may take minutes. Meanwhile the person can name the app, keep a note or publish it. Pure.
import { withVersionsOf } from "./bothSides";
import type { AppDraft, Draft } from "./types";

/** Names given to versions while the turn ran (History) stand on the versions as the turn left them. */
function withNames(next: AppDraft, base: AppDraft | undefined, now: AppDraft | undefined): AppDraft {
  if (!now || now === base) return next;
  const names = new Map([...(now.past ?? []), ...now.turns].map((t) => [t.id, t.called]));
  const named = <T extends { id: string; called?: string }>(t: T): T => {
    if (!names.has(t.id) || names.get(t.id) === t.called) return t;
    const { called: _was, ...rest } = t, called = names.get(t.id);
    return { ...rest, ...(called ? { called } : {}) } as T;
  };
  return { ...next, turns: next.turns.map(named), ...(next.past ? { past: next.past.map(named) } : {}) };
}

/**
 * The draft after a turn: what the turn changed, on top of the draft as it is now. A name or an icon the person chose meanwhile
 * wins over the one the turn gave, and a version that came in meanwhile, from another view of Builder, goes to History. Null when another project is open now, so the turn is not that project's.
 */
export function afterTurn(base: Draft, next: Draft, now: Draft | null): Draft | null {
  if (!now || now === base) return next;
  if (now.projectId !== base.projectId) return null;
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== base[k as keyof Draft]));
  return { ...now, ...changed, ...(next.app ? { app: withVersionsOf(withNames(next.app, base.app, now.app), now.app, base.app) } : {}), ...(now.name !== base.name ? { name: now.name } : {}), ...(now.icon !== base.icon ? { icon: now.icon } : {}) };
}
