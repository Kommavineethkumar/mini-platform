// "From Board: Renew the passport": the way back to what a note was made of in another app (wayBack.ts), in the bar under it. Nothing
// for a note that was written here; behind one line when several things were added to the note.
import { mini } from "@mini/sdk";
import { Button, MenuItem, Popover } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { readWays, type Way } from "../wayBack";

const LIST_WIDTH = 300;
const words = (w: Way): string => (w.title ? `From ${w.name}: ${w.title}` : `From ${w.name}`);

export function CameFrom({ noteId }: { noteId: string }) {
  const [said, setSaid] = useState<{ noteId: string; ways: Way[] } | null>(null);
  const [list, setList] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => { let live = true; setList(null); void readWays(noteId).then((ways) => { if (live) setSaid({ noteId, ways }); }); return () => { live = false; }; }, [noteId]);
  const ways = said?.noteId === noteId ? said.ways : [], one = ways.length === 1 ? ways[0] : undefined;
  if (!ways.length) return null;
  const open = (w: Way) => { setList(null); try { mini.ui.openView({ app: w.app, view: w.view, params: w.params }); } catch { mini.ui.toastError(`${w.name} could not be opened. Try again.`); } };
  if (one) return <Button class="on-tasks" kind="ghost" size="sm" icon="link" title={`${words(one)}. Open it there.`} onClick={() => open(one)}><span class="on-words">{words(one)}</span></Button>;
  const toggle = () => { const r = box.current?.getBoundingClientRect(); setList(list || !r ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - LIST_WIDTH - 8)), y: r.top - 4 }); };
  return (
    <span ref={box} class="on-tasks">
      <Button kind="ghost" size="sm" icon="link" title="Where parts of this note came from" haspopup="menu" expanded={!!list} onClick={toggle}><span>From {ways.length} places</span></Button>
      {list && <Popover up x={list.x} y={list.y} width={LIST_WIDTH} label="Where parts of this note came from" onClose={() => setList(null)}>
        {ways.map((w) => <MenuItem key={`${w.app} ${JSON.stringify(w.params)}`} icon="link" sub={w.name} onClick={() => open(w)}>{w.title || w.name}</MenuItem>)}
      </Popover>}
    </span>
  );
}
