// The index of discussions is kept short (docs/design/collaboration-framework.md, "The index is kept short"): when it nears what the
// Portal holds, the oldest settled lines leave it. Loaded and run only when somebody has just put a new line in, or could not. Which
// lines leave is sdk/types/discussionTidy.ts.
import type { CollabScope } from "@mini/types";
import { NONE_OFF, OFF_ID, linesToTake, offOp, parseOff, takeOps } from "@mini/types/discussionTidy";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { activeTeamScope, loadIndex } from "./itemDiscussions";
import { company } from "./teamSize";

const TRIES = 4;
const under = new Map<string, Promise<boolean>>();

/** `full`: the Portal has just refused a line, so something has to go. Whether anything left. One at a time in a window. */
export function tidyIndex(scope: CollabScope, session: string, full: boolean): Promise<boolean> {
  const was = under.get(scope.key);
  if (was) return was;
  const run = tidy(scope, session, full).catch(() => false).finally(() => under.delete(scope.key));
  under.set(scope.key, run);
  return run;
}

async function tidy(scope: CollabScope, session: string, full: boolean): Promise<boolean> {
  if (!scope.capabilities.canWrite) return false;
  const doc = await readCoreRoom(scope, "items"), me = scope.self?.id;
  if (!doc) return false;
  // Never for somebody alone: a teammate wrote here, or is known to be in the place in front.
  if (!doc.entries.some((e) => e.by && e.by !== me) && !(activeTeamScope.peek()?.key === scope.key && company.peek())) return false;
  const lines = linesToTake(doc.entries, full), note = doc.entries.find((e) => e.id === OFF_ID);
  if (!lines.length) return false;
  let off = note ? parseOff(note) : NONE_OFF;
  // In one request, so that a full room has space for the note.
  const r = await writeCoreRoom(scope, "items", session, [offOp(off, lines), ...takeOps(lines)]);
  const left = lines.filter((_, i) => r?.applied.some((a) => a.i === i + 1));
  // Somebody else was tidying: what left here goes on top of their note.
  let refused = r?.rejected.find((x) => x.i === 0);
  for (let i = 0; refused && left.length && i < TRIES; i++) {
    const now = refused.current as { value?: unknown; seq?: unknown; tomb?: unknown } | undefined;
    off = now && now.tomb !== true && typeof now.seq === "number" ? parseOff({ value: now.value, seq: now.seq }) : NONE_OFF;
    refused = (await writeCoreRoom(scope, "items", session, [offOp(off, left)]))?.rejected[0];
  }
  void loadIndex(scope);
  return left.length > 0;
}
