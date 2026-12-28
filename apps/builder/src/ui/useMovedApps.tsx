// Start, under Your apps: the apps that went to another workspace from here (core/carryMove.ts). One quiet line, and nothing where there
// are none. Each can come back with its chat and versions, also when the one over there is gone.
import { Button } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { bringBack, type MovedApp, movedApps } from "../core/carryMove";
import type { KvLike } from "../core/persist";

export function useMovedApps(kv: KvLike | undefined, listed: unknown, onChange: () => void): ComponentChildren {
  const [gone, setGone] = useState<MovedApp[]>([]);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  // Read again with the list itself: a move or its Undo changes both.
  useEffect(() => {
    let on = true;
    if (kv) movedApps(kv).then((list) => { if (on) setGone(list); }, () => {});
    return () => { on = false; };
  }, [kv, listed]);
  if (!kv || (!gone.length && !said)) return null;
  const back = async (app: string) => {
    setBusy(true); setSaid("");
    try { setSaid(`${await bringBack(kv, app)} is back here. The one in the other workspace stays there.`); setGone((g) => g.filter((x) => x.app !== app)); onChange(); }
    catch (e) { setSaid(e instanceof Error ? e.message : "The app could not be brought back here."); }
    setBusy(false);
  };
  return (
    <div class="bd-moved muted small">
      {gone.length > 0 && <p>{gone.length === 1 ? "1 app was moved to another workspace." : `${gone.length} apps were moved to another workspace.`} <Button kind="ghost" size="sm" expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Button></p>}
      {open && gone.length > 0 && <ul>{gone.map((a) => <li key={a.app}><span>{a.name.trim() || "Untitled app"}</span><Button size="sm" disabled={busy} label={`Bring ${a.name.trim() || "Untitled app"} back`} onClick={() => { void back(a.app); }}>Bring back</Button></li>)}</ul>}
      <p role="status">{said}</p>
    </div>
  );
}
