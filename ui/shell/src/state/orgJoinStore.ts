// The live side of state/orgJoin.ts: what the host last reported for each workspace's template (from `catalog.changed`),
// and which workspaces' results were already shown on this device. Reads events the host already sends; sends nothing.
import { signal } from "@preact/signals";
import { eventTaps } from "./store";
import { OFFERED_KEY, parseTemplateEvent, readOffered, sameWorkspace, withOffered, type TemplateResult } from "./orgJoin";

/** workspace → the template's last result there, this session. */
export const templateResults = signal<Record<string, TemplateResult>>({});
/** The workspace whose suggested apps are open in a dialog (outside first run), or null. */
export const joinAppsFor = signal<string | null>(null);

eventTaps.add((ev) => {
  const r = parseTemplateEvent(ev, Date.now());
  if (r) templateResults.value = { ...templateResults.value, [r.workspace]: r };
});

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (): string[] => { try { return readOffered(ls?.getItem(OFFERED_KEY) ?? null); } catch { return []; } };

export const wasOffered = (workspace: string): boolean => read().some((w) => sameWorkspace(w, workspace));
export function markOffered(workspace: string) {
  try { ls?.setItem(OFFERED_KEY, JSON.stringify(withOffered(read(), workspace))); } catch { /* private mode or full: shown again next time */ }
}
