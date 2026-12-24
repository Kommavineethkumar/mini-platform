// Home's Launches shelf (Labs, launchCard.ts): the launch cards of this workspace, newest first, each leaning a little like
// a card pinned up. A card someone else posted since you last looked lands on the shelf with a small "New" mark; a card
// that credits you says so. Open goes to the session; whoever posted a card can take it down (with Undo).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, useCollabRoom } from "@mini/kit";
import { LAUNCHES_ROOM, newSince, shelfOf, validLaunch, type Launch } from "./launchCard";
import { LaunchView } from "./LaunchView";
import type { Opening } from "./model";
import { explain, ME, useRoom } from "./rooms";
import "./launch.css";
import { onDevice } from "./kept";

/** How many cards the shelf shows before "Show all". */
export const SHELF_SHOWN = 4;
const SEEN_KEY = "mini.creative.launchesSeen.";

function readSeen(scope: string): number | null {
  try { const v = Number(onDevice.getItem(SEEN_KEY + scope)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}
function writeSeen(scope: string, at: number): void {
  try { onDevice.setItem(SEEN_KEY + scope, String(at)); } catch { /* a frame without storage: every visit is a first one */ }
}

export function LaunchShelf({ onOpen }: { onOpen: (o: Opening) => void }) {
  const { room } = useRoom<Launch>(LAUNCHES_ROOM, validLaunch);
  const rs = useCollabRoom<Launch, unknown>(room);
  const me = room?.scope.self?.id ?? ME.id;
  const shelf = useMemo(() => shelfOf(rs.entries), [rs.entries]);
  const [all, setAll] = useState(false);
  const [down, setDown] = useState<{ launch: Launch & { id: string } } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // What was new is worked out once per workspace, from the last visit, then the visit is remembered.
  const scope = room?.scope.key ?? null;
  const since = useRef<{ scope: string | null; at: number | null }>({ scope: null, at: null });
  if (scope && since.current.scope !== scope) since.current = { scope, at: readSeen(scope) };
  useEffect(() => { if (scope && rs.status !== "loading") writeSeen(scope, Date.now()); }, [scope, rs.status, shelf.length]);
  const fresh = useMemo(() => newSince(shelf, since.current.at, me), [shelf, me, scope]);

  // A shelf whose last card was just taken down stays for its Undo.
  if (!room || (shelf.length === 0 && !down && !problem)) return null;
  const shown = all ? shelf : shelf.slice(0, SHELF_SHOWN);

  const takeDown = (l: Launch & { id: string }) => {
    setProblem(null);
    room.remove(l.id).then(() => setDown({ launch: l }), (e: unknown) => setProblem(`The card could not be taken down: ${explain(e)}`));
  };
  const putBack = () => {
    const l = down?.launch;
    setDown(null);
    if (!l) return;
    const { id, ...value } = l;
    room.update(id, value).catch((e: unknown) => setProblem(`The card could not be put back: ${explain(e)}`));
  };

  return (
    <section class="launch-shelf" aria-labelledby="creative-launches-head">
      <h2 id="creative-launches-head">Launches<span class="section-count" aria-hidden="true">{shelf.length}</span></h2>
      {(down || problem) && (
        <p class={`launch-shelf-note${problem ? " bad" : ""}`} role="status">
          {problem ?? "Card taken down."}
          {down && !problem && <Button size="sm" kind="ghost" onClick={putBack}>Undo</Button>}
        </p>
      )}
      {shown.length > 0 && <ul class="launch-row">
        {shown.map((l) => (
          <li key={l.id} class={`launch-slot${fresh.has(l.session) ? " landing" : ""}`}>
            <LaunchView l={l} me={me} lean mark={fresh.has(l.session) ? "New" : undefined} />
            <div class="launch-actions">
              <Button size="sm" icon="right" onClick={() => onOpen({ session: l.session, title: l.title, kind: l.kind })}>Open session</Button>
              {l.by.id === me && !rs.readOnly && <Button size="sm" kind="ghost" onClick={() => takeDown(l)}>Take down</Button>}
            </div>
          </li>
        ))}
      </ul>}
      {shelf.length > SHELF_SHOWN && <Button kind="ghost" size="sm" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${shelf.length}`}</Button>}
    </section>
  );
}
