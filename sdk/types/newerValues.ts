// A settings form sends the Portal `base`, the values it showed for what it changes. When a teammate has changed one of them since, the
// Portal saves nothing and answers 409 with what is there now (docs/PORTAL_API.md § Two people in one form). A Portal from before that
// ignores `base` and saves.

/** What a teammate put in the fields that a save was refused for, by field. Null for any other failure. */
export function newerValues(e: unknown): Record<string, unknown> | null {
  const d = (e as { detail?: { reason?: unknown; field?: unknown; current?: unknown; conflicts?: unknown } } | null | undefined)?.detail;
  if (d?.reason !== "field_conflict" || typeof d.field !== "string") return null;
  const all = d.conflicts;
  return all && typeof all === "object" && !Array.isArray(all) && Object.hasOwn(all, d.field) ? all as Record<string, unknown> : { [d.field]: d.current ?? null };
}
