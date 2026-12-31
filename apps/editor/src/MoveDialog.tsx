// The Move to folder dialog: the folders there are, narrowed by typing, or a new one by its name, and why a move did not work.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { fuzzy } from "./fuzzy";
import { basename, dirname } from "./paths";
import { foldersFor, TOP } from "./rename";

const SHOWN = 6;

export function MoveDialog({ path, folders, onMove, onClose }: {
  path: string;
  /** Every folder known here, "" (the workspace's own) left out. */
  folders: readonly string[];
  /** Answers why it did not work, or null once it is done. `make`: the folder is not there yet. */
  onMove: (folder: string, make: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState(""), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const flight = useRef(false), live = useRef(true), box = useRef<HTMLDivElement>(null);
  const field = () => box.current?.querySelector("input");
  useEffect(() => { field()?.focus(); return () => { live.current = false; }; }, []);
  const all = foldersFor(path, folders), to = typed.trim().replace(/(?!^)\/+$/, "");
  const there = all.includes(to), fit = to && !there ? all.flatMap((f) => { const m = fuzzy(to, f); return m ? [m] : []; }).sort((a, b) => b.score - a.score).map((m) => m.path) : there ? [] : all;
  const go = async (make: boolean) => {
    if (flight.current || !to) return;
    flight.current = true;
    setBusy(true); setError(null);
    const why = await onMove(to === TOP ? "" : to, make);
    flight.current = false;
    if (!live.current) return;
    setBusy(false);
    if (why) { setError(why); field()?.focus(); }
  };
  const choose = (folder: string) => { setTyped(folder); setError(null); field()?.focus(); };
  const close = () => { if (!flight.current) onClose(); };
  return (
    <Dialog title={`Move ${basename(path)}`} sub={dirname(path) ? `from ${dirname(path)}/` : "from the workspace folder"} width={420} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || !to} onClick={() => void go(!there)}>{busy ? "Moving…" : to && !there ? "Make the folder and move" : "Move"}</Button></>}>
      {/* Enter takes the folder that fits best first, so half a name never makes a new folder. */}
      <div ref={box}><Field label="To folder" value={typed} disabled={busy} placeholder="Type to find one, or name a new one" onInput={(next) => { setTyped(next); setError(null); }} onEnter={() => { if (there) void go(false); else if (to && fit[0] !== undefined) choose(fit[0]); }} /></div>
      {fit.length > 0 && <div class="move-to" role="group" aria-label="Folders">{fit.slice(0, SHOWN).map((f) => <Button key={f} size="sm" kind="ghost" icon="folder" disabled={busy} onClick={() => choose(f)}>{f === TOP ? "The workspace folder" : f}</Button>)}</div>}
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}
