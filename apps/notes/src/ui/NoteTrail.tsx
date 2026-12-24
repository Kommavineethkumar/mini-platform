// One quiet row under a note for where it came from and where it went: "From [Renew passport · Board]" and "5 tasks on Board, 2
// done". The tasks open in a small menu with the state of each, so a look at the note answers it without a trip to Board; what is
// finished there can be ticked here. Neither is there for a note with nothing to say.
import { mini } from "@mini/sdk";
import { Button, Chip, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { onBoardWords } from "../board/model";
import { useOnBoard } from "../board/useOnBoard";
import { noteName, plainWords, type Todo } from "../todos/model";
import { readWays, type Way } from "../wayBack";

const SHOWN = 8, WIDTH = 300, BOARD = "dev.mini.teamboard";
const openTask = (task?: string) => void mini.ui.openView({ app: BOARD, view: "main", ...(task ? { params: { task } } : {}) });

export function NoteTrail({ noteId, draft, fixed, again, flush, tick }: {
  noteId: string; draft: string; /** The note cannot be changed here now. */ fixed: boolean;
  /** Changes when something of the note was sent just now. */
  again: unknown; flush: () => Promise<boolean>; tick: (todo: Todo, done: boolean) => Promise<string | null>;
}) {
  const [ways, setWays] = useState<Way[]>([]);
  useEffect(() => { let live = true; setWays([]); void readWays(noteId).then((w) => { if (live) setWays(w); }); return () => { live = false; }; }, [noteId]);
  const now = useOnBoard(noteId, draft, again);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [ticked, setTicked] = useState<Todo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(noteId); live.current = noteId;
  useEffect(() => { setAt(null); setTicked(null); }, [noteId]);
  if (!ways.length && !now) return null;

  /** One after another through the note's own save. What could not be ticked says why. */
  const change = async (list: Todo[], done: boolean) => {
    if (busy || !list.length) return;
    setBusy(true);
    const went: Todo[] = [];
    let why = await flush() ? null : "What you typed could not be saved first, so nothing was ticked.";
    for (const t of why ? [] : list) {
      if (live.current !== noteId) break;
      const no = await tick(t, done);
      if (no) why = no; else went.push(t);
    }
    if (live.current !== noteId) return;
    setBusy(false); setTicked(done && went.length ? went : null);
    if (why) void mini.ui.toastError(why);
  };
  const finished = now && !fixed ? now.finished.map((l): Todo => ({ key: `${noteId}:${l.line}:${l.text}`, noteId, note: noteName(draft), line: l.line, text: l.text, shown: plainWords(l.text), due: null })) : [];
  const rows = now?.tasks.slice(0, SHOWN) ?? [], more = (now?.tasks.length ?? 0) - rows.length;
  return (
    <nav class="backlinks trail" aria-label="Where this note came from and went" data-mini-region="editor/trail" data-mini-region-label="Where this note came from and went">
      {ways.length > 0 && <>
        <span class="backlinks-label"><Icon name="link" size={11} /> From</span>
        {ways.map((w) => <Chip key={`${w.app} ${w.view} ${JSON.stringify(w.params)}`} class="backlink" title={`Open in ${w.name}`} onClick={() => { mini.ui.openView({ app: w.app, view: w.view, params: w.params }); }}>{w.title ? `${w.title} · ${w.name}` : w.name}</Chip>)}
      </>}
      {now && <Chip class="backlink trail-board" icon="kanban" haspopup="menu" expanded={!!at} onClick={(e: MouseEvent) => {
        const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: b.left, y: b.top - 6 });
      }}>{onBoardWords(now)}</Chip>}
      {finished.length > 0 && <Button size="sm" kind="ghost" busy={busy} onClick={() => void change(finished, true)}>{finished.length === 1 ? "Tick it here" : `Tick ${finished.length} here`}</Button>}
      <span role="status" class="trail-said">{ticked && !finished.length && <>{ticked.length === 1 ? "Ticked here" : `Ticked ${ticked.length} here`} <Button size="sm" kind="ghost" busy={busy} onClick={() => void change(ticked, false)}>Undo</Button></>}</span>
      {now && at && <Popover x={at.x} y={at.y} up width={WIDTH} label="Tasks from this note" onClose={() => setAt(null)}>
        {rows.map((t) => <MenuItem key={t.id} icon={t.done ? "check" : "kanban"} sub={t.done ? "Done" : t.column} onClick={() => { setAt(null); openTask(t.id); }}>{t.title}</MenuItem>)}
        <MenuSep />
        <MenuItem icon="popout" sub={more > 0 ? `${more} more` : undefined} onClick={() => { setAt(null); openTask(); }}>Open Board</MenuItem>
      </Popover>}
    </nav>
  );
}
