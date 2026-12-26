// What was typed in an action's form when it was closed by a press beside it, Escape, or a tab that changed: it is back the next time
// the same action is opened from this Remote. In memory only. Cancel, and an action that ran, take it away.
import type { FormValues } from "../model";
import type { SheetRequest } from "./state";

const kept = new WeakMap<object, Map<string, FormValues>>();
const nameOf = (r: Pick<SheetRequest, "appId" | "actionId" | "preset">) => JSON.stringify([r.appId, r.actionId, r.preset ?? null]);

/** `source`: the Remote it was typed in. */
export const draftOf = (source: object, r: SheetRequest): FormValues | undefined => kept.get(source)?.get(nameOf(r));
export function keepDraft(source: object, r: SheetRequest, values: FormValues | null): void {
  const all = kept.get(source) ?? new Map<string, FormValues>();
  kept.set(source, all);
  if (values) all.set(nameOf(r), values); else all.delete(nameOf(r));
}
