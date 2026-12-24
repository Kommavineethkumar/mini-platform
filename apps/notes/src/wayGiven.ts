// The way back that comes with a note another app makes at once (the intent `create.note`, CONTRACT § 3.8 `back`), as the worker keeps
// it beside the note for "From Files: Price list.pdf" (wayBack.ts reads it, strictly). Pure: wayBack.ts itself needs the view's SDK.
import { appLabel } from "./capture/capture";
import type { Way } from "./wayBack";

const MOST_BYTES = 4096;

/** Null for a person, for an agent and for anything in its run: only an app's own hand-off says how to open the thing again. */
export function wayGiven(back: unknown, actor: unknown, task: unknown, title: string): { v: 1; list: [Way] } | null {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined, b = back as { view?: unknown; params?: unknown } | null | undefined;
  if (a?.kind !== "app" || typeof a.appId !== "string" || (typeof task === "string" && task)) return null;
  if (typeof b?.view !== "string" || typeof b.params !== "object" || b.params === null || Array.isArray(b.params)) return null;
  const way: Way = { app: a.appId, name: appLabel({ fromApp: a.appId }) || "another app", title: title.slice(0, 160), view: b.view, params: b.params as Way["params"] };
  return new TextEncoder().encode(JSON.stringify([way.view, way.params])).length <= MOST_BYTES ? { v: 1, list: [way] } : null;
}
