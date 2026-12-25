// Where the thing an app just made opens: a task, a note or an event, as its action answered it. Used by the notice after a send
// (frame/palette/sentMade.ts) and after a typed sentence made something (frame/palette/quickAddMade.ts). Pure.
import * as MINI from "@mini/types/appIds";

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const id = (v: unknown): string => (typeof v === "string" && v.length <= 256 ? v : "");

/** The view params that open it in `appId`, or null when the answer names nothing that app can open by itself. */
export function madeParams(appId: string, output: unknown): Record<string, unknown> | null {
  const out = rec(output);
  switch (appId) {
    case MINI.teamboard: { const task = id(rec(out.task).id); return task ? { task, taskId: task } : null; }
    case MINI.notes: { const note = id(out.id) || id(rec(out.note).id); return note ? { noteId: note } : null; }
    // Schedule says when it starts in local time, and opens an event by its id and that day (apps/schedule/src/openAt.ts).
    case MINI.schedule: { const event = id(out.id), day = /^\d{4}-\d{2}-\d{2}(?=T|$)/.exec(id(out.start))?.[0]; return event && day ? { eventId: event, day } : null; }
    default: return null;
  }
}
