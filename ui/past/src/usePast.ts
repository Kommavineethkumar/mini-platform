// The past of what a shared room holds (past.ts), for as long as that room is the one on screen.
import { mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { onFrameHidden } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { PAST_LIMITS, createPast, pastProblem, pastRoomName, type Past, type PastValue } from "./past";

type AnyRoom = Pick<CollabRoom<never, never>, "scope" | "origin" | "name">;

/**
 * `room`: the team's room the items are in, or null. A room on this device alone, and a personal copy, have no past: null then.
 * What is returned is the same object until the room is another; the view that calls this is drawn again as the past changes.
 */
export function usePast<T>(room: AnyRoom | null, { valid, same, name }: { valid: (id: string, value: unknown) => string | null; same: (a: T, b: T) => boolean; /** Another name than `<room>-past`. */ name?: string }): Past<T> | null {
  const team = room && !room.origin && room.scope.kind !== "personal" && room.scope.self ? room : null;
  const [, draw] = useState(0);
  const past = useMemo(() => {
    const collab = (mini as { collab?: MiniCollab }).collab;
    if (!team || !collab) return null;
    const { scope } = team;
    return createPast<T>({
      self: { id: scope.self?.id ?? "", name: scope.self?.name ?? "" }, same,
      room: async () => {
        const r = await collab.room<PastValue<T>, unknown>(name ?? pastRoomName(team.name), { validate: pastProblem(valid), presenceMs: 0, maxEntryBytes: PAST_LIMITS.entryBytes });
        // Mini moved to another place meanwhile: what was edited here never goes along.
        if (r.scope.key !== scope.key) { r.close(); throw new Error("another place"); }
        return r;
      },
    });
  }, [team]);
  useEffect(() => {
    if (!past) return;
    const offs = [past.subscribe(() => draw((n) => n + 1)), onFrameHidden((hidden) => { if (hidden) void past.settle(); })];
    const leave = () => void past.settle();
    window.addEventListener("pagehide", leave);
    return () => { for (const off of offs) off(); window.removeEventListener("pagehide", leave); past.close(); };
  }, [past]);
  return past;
}
