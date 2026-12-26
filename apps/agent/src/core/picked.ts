// What the person picked with "@" from another app: a Board task, a Schedule event, an app in Builder. Its chip carries the thing's
// words as data, and its id goes on the `<context>` tag, as a note's does, so the tools that work on it can be given the right one.
import { parseSource, sourceKey, type SourceRef } from "@mini/sdk";
import type { ContextAttachment } from "./types";

export type PickedKind = "task" | "event" | "app" | "session";
export type PickedSource = Extract<SourceRef, { kind: PickedKind }>;

const PREFIX = "pick:";
const isPicked = (from: SourceRef | null | undefined): from is PickedSource => from?.kind === "task" || from?.kind === "event" || from?.kind === "app" || from?.kind === "session";

/** The chip identity of a picked thing, the same however it was found, so one thing is on a message once. */
export const pickedRefId = (from: PickedSource): string => `${PREFIX}${sourceKey(from)}`;
export const isPickedRef = (refId: string | undefined): boolean => !!refId?.startsWith(PREFIX);

/** What the `<context>` tag says beside the label: ` task-id="…"`, or an event's id with the day it is on. Empty for any other chip. */
export function pickedAttrs(a: Pick<ContextAttachment, "refId" | "from">): string {
  const from = a.from, clean = (v: string) => v.replace(/["<>\s]/g, "");
  return isPickedRef(a.refId) && isPicked(from) ? ` ${from.kind}-id="${clean(from.id)}"${from.kind === "event" ? ` event-day="${clean(from.day)}"` : ""}` : "";
}

/** The chip's identity and source again, from what `pickedAttrs` wrote: for a message that is taken back and sent anew. */
export function pickedAgain(kind: string, id: string, day: string | undefined, title: string): Pick<ContextAttachment, "refId" | "from" | "untrusted"> {
  const from = parseSource({ kind, id, day, title });
  return isPicked(from) ? { refId: pickedRefId(from), from, untrusted: true } : {};
}
