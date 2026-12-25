// A change of one entry that is made now or not at all: one that waited on this device would be called saved, and be lost if a teammate
// changed the entry first. A person's own board is on this device, so there a change never waits.
import type { CollabRoom } from "@mini/sdk";

export async function atOnce<T>(r: CollabRoom<T, never>, op: { op: "set"; id: string; value: T; ifSeq: number } | { op: "del"; id: string; ifSeq: number }, same: () => boolean): Promise<void> {
  if (r.scope.kind === "personal") return op.op === "set" ? void await r.update(op.id, op.value, { ifSeq: op.ifSeq }) : r.remove(op.id, { ifSeq: op.ifSeq });
  if (!r.writeNow) throw new Error("This Mini cannot change it here.");
  await r.writeNow(op, same);
}
