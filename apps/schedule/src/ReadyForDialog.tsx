// Which meeting something is for (readyFor.ts): one field over the meetings ahead, the next one first, so the usual answer is one
// press. Arrow keys move, Enter chooses. Nothing is written into the event: it goes on the person's own list beside it (bring.ts).
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, ListRow } from "@mini/kit";
import { thingIcon, thingWhere } from "./bring";
import { KIND_ICON, type Occurrence, type Stored } from "./model";
import { readyChoices, readyWhen, type ReadyThing } from "./readyFor";

export interface ReadyForProps {
  thing: ReadyThing;
  events: readonly Stored[];
  now: number;
  hour12: boolean;
  /** Whether the person is on it and did not say no: those are offered before anything is typed. */
  mine: (o: Occurrence) => boolean;
  /** Keeps it. Throws, in plain words, when it can't. */
  onPick: (o: Occurrence) => Promise<void>;
  onBack: () => void;
}

export function ReadyForDialog({ thing, events, now, hour12, mine, onPick, onBack }: ReadyForProps) {
  const id = useId(), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), live = useRef(true);
  const [q, setQ] = useState(""), [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  useLayoutEffect(() => { live.current = true; input.current?.focus(); return () => { live.current = false; }; }, []);
  const rows = readyChoices(events, now, mine, q), on = Math.min(at, rows.length - 1);
  useLayoutEffect(() => { list.current?.querySelector("[data-active]")?.scrollIntoView?.({ block: "nearest" }); }, [on]);
  const take = async (o: Occurrence | undefined) => {
    if (!o || busy) return;
    setBusy(true);
    setProblem(null);
    try { await onPick(o); }
    catch (e) { if (live.current) setProblem(e instanceof Error ? e.message : String(e)); }
    finally { if (live.current) setBusy(false); }
  };
  return (
    <Dialog title="Have it ready for a meeting" width={460} onClose={() => { if (!busy) onBack(); }}
      footer={<Button kind="ghost" icon="left" disabled={busy} onClick={onBack}>Back to the new event</Button>}>
      <div class="ready-for">
        <div class="ready-thing">
          <span class="bring-mark"><Icon name={thingIcon(thing.what)} size={14} /></span>
          <span class="ready-name"><bdi>{thing.title}</bdi><span class="bring-said">{thingWhere(thing.what)}</span></span>
        </div>
        <input ref={input} class="inp" type="text" role="combobox" autocomplete="off" autocapitalize="off" spellcheck={false} maxLength={200}
          aria-label="Find a meeting" aria-expanded={rows.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={rows[on] ? `${id}-${on}` : undefined}
          placeholder="Find a meeting" value={q}
          onInput={(e) => { setQ(e.currentTarget.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (rows.length) setAt((on + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length); }
            else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) void take(rows[on]); }
          }} />
        <div ref={list} class="ready-list" id={`${id}-list`} role="listbox" aria-label={q.trim() ? "Found" : "Your next meetings"}>
          {rows.map((o, i) => (
            <ListRow key={`${o.private} ${o.id}`} id={`${id}-${i}`} role="option" active={i === on} selected={i === on} title={<bdi>{o.value.title}</bdi>} tip={o.value.title}
              sub={`${readyWhen(o, now, hour12)}${o.private ? " · Only me" : ""}`} lead={<span class="bring-mark"><Icon name={KIND_ICON[o.value.kind]} size={14} /></span>}
              onMouseMove={() => { if (i !== on) setAt(i); }} onClick={() => void take(o)} />
          ))}
        </div>
        {rows.length === 0 && <p class="bring-said" role="status">{q.trim() ? "No meeting in the next four weeks matches that." : "You have no meetings in the next four weeks."}</p>}
        <p class="bring-said">Only you see it, in the event under Have ready.</p>
        {problem && <ErrorNote error={problem} />}
      </div>
    </Dialog>
  );
}
