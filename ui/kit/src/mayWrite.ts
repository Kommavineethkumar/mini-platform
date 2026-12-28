// Whether the person in front may add to what the team has in this place, asked before something is offered that would only be
// refused: "Make a task" to a guest of the organisation, or to somebody whose access is view only. The Portal still decides.

/** What this needs of an app's `mini`. The kit never imports @mini/sdk. */
export interface PlaceHost {
  readonly collab?: { teamScope?(): { role?: string; guest?: boolean; capabilities: { canWrite: boolean } } | undefined } | undefined;
}

/**
 * True in a workspace of one's own, and wherever Mini cannot tell. An app's personal copy makes no difference: another app's action
 * goes to the team's place all the same.
 */
export function mayWriteHere(host: PlaceHost): boolean {
  try { return host.collab?.teamScope?.()?.capabilities.canWrite !== false; } catch { return true; /* not hosted yet */ }
}

/**
 * Whether the person in front may give the team a page or a read-only copy ("Share snapshot", "Publish to your organisation…").
 * Somebody whose access here is view only may; a guest of the organisation may not, whatever their role in the place is called. True wherever Mini cannot tell.
 */
export function mayShareHere(host: PlaceHost): boolean {
  try { const at = host.collab?.teamScope?.(); return at?.role !== "guest" && !at?.guest; } catch { return true; /* not hosted yet */ }
}
