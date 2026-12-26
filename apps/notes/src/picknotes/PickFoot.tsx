// Pick several notes (Labs): what sits under the notes list. While notes are picked, what can be done with them; while a job
// runs, how far it is; once it ends, one line about it with one Undo.
import { useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, Popover, ProgressLine, RollingTally } from "@mini/kit";
import { leftWords, progressWords, resultWords, type JobResult } from "./job";
import type { Running } from "./useJob";
import { SESSION_ICON, SESSION_MANY_LABEL, SESSION_ONE_LABEL } from "../sessionAbout";

const MENU_WIDTH = 248;

export function PickBar({ count, note, busy, pinned, shared, onPin, onTag, onJoin, onSave, onTrash, onSession, onAll, onClear, recipe }: {
  count: number; note: string; busy: boolean;
  /** Every picked note is pinned, so the button unpins them. */
  pinned: boolean;
  /** Notes of a shared space: they can be saved as files, and nothing else. */
  shared: boolean;
  onPin: () => void; onTag: (from: HTMLElement) => void; onJoin: () => void; onSave: () => void; onTrash: () => void;
  /** A live session about the picked notes; absent without Creative. */
  onSession?: (() => void) | undefined;
  onAll: () => void; onClear: () => void;
  /** "Run a recipe on these…", while Recipes is here. */
  recipe?: { label: string; run: () => void };
}) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const more = useRef<HTMLElement | null>(null);
  const choose = (act: () => void) => { setMenu(undefined); more.current?.focus({ preventScroll: true }); act(); };
  return <fieldset class="pick-bar" aria-label="Picked notes" data-mini-region="note-list/picked" data-mini-region-label="Picked notes"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClear(); } }}>
    <div class="pick-head">
      <strong class="pick-grow"><RollingTally value={`${count} picked`} /></strong>
      <IconButton icon="more" label="More for picked notes" haspopup="menu" expanded={!!menu} onClick={(e) => {
        more.current = e.currentTarget as HTMLElement;
        const at = more.current.getBoundingClientRect();
        setMenu(menu ? undefined : { x: Math.max(0, at.right - MENU_WIDTH), y: at.top - 4 });
      }} />
      <IconButton icon="x" label="Let go of picked notes" onClick={onClear} />
      {menu && <Popover up x={menu.x} y={menu.y} width={MENU_WIDTH} label="Picked notes" onClose={() => { setMenu(undefined); more.current?.focus({ preventScroll: true }); }}>
        {!shared && <MenuItem icon="download" onClick={() => choose(onSave)}>{count === 1 ? "Save as a Markdown file" : "Save as Markdown files"}</MenuItem>}
        {recipe && <MenuItem icon="wand" onClick={() => choose(recipe.run)}>{recipe.label}</MenuItem>}
        {!shared && onSession && <MenuItem icon={SESSION_ICON} onClick={() => choose(onSession)}>{count === 1 ? SESSION_ONE_LABEL : SESSION_MANY_LABEL}</MenuItem>}
        <MenuItem icon="list" onClick={() => choose(onAll)}>Pick all shown</MenuItem>
      </Popover>}
    </div>
    {note && <p class="pick-note">{note}</p>}
    {shared ? <>
      <p class="pick-note">These notes are shared with others. Here, picked notes can only be saved as files.</p>
      <div class="pick-acts"><Button size="sm" icon="download" onClick={onSave}>{count === 1 ? "Save as a Markdown file" : "Save as Markdown files"}</Button></div>
    </> : <div class="pick-acts">
      <Button size="sm" disabled={busy} haspopup="dialog" onClick={(e) => onTag(e.currentTarget as HTMLElement)}>Tag…</Button>
      {count > 1 && <Button size="sm" disabled={busy} haspopup="dialog" onClick={onJoin}>Join…</Button>}
      <Button size="sm" disabled={busy} onClick={onPin}>{pinned ? "Unpin" : "Pin"}</Button>
      <Button size="sm" disabled={busy} onClick={onTrash}>Move to Trash</Button>
    </div>}
  </fieldset>;
}

export function JobProgress({ job, onStop }: { job: Running; onStop: () => void }) {
  const words = progressWords(job.kind, job.undo, job.finished, job.total);
  return <div class="pick-bar" data-mini-region="note-list/job" data-mini-region-label="Progress">
    <div class="pick-head">
      <span class="pick-grow">{job.stopping ? "Stopping after this note…" : `${words}…`}</span>
      <Button size="sm" disabled={job.stopping} onClick={onStop}>Stop</Button>
    </div>
    <ProgressLine value={job.total ? job.finished / job.total : 0} label={words} color="var(--ink2)" />
  </div>;
}

export function JobLine({ job, busy, onUndo, onOpen, onDismiss }: { job: JobResult; busy: boolean; onUndo: () => void; onOpen?: () => void; onDismiss: () => void }) {
  const left = job.left.length > 0, undo = !job.undo && job.done.length > 0;
  return <div class="pick-bar" data-mini-region="note-list/job-result" data-mini-region-label="What happened">
    <div class="pick-head pick-result">
      <Icon name={left ? "warn" : "check"} size={14} />
      <span class="pick-grow" dir="auto">{resultWords(job)}</span>
      <IconButton icon="x" label="Dismiss" onClick={onDismiss} />
    </div>
    {left && <details class="pick-left" open={job.left.length < 3}>
      <summary>{leftWords(job)}</summary>
      <ul>{job.left.map((n) => <li key={n.id}><strong dir="auto">{n.title}</strong> <span>{n.why}</span></li>)}</ul>
    </details>}
    {(undo || onOpen) && <div class="pick-after">
      {undo && <Button size="sm" disabled={busy} onClick={onUndo}>Undo</Button>}
      {onOpen && <Button size="sm" onClick={onOpen}>Open the new note</Button>}
    </div>}
  </div>;
}
