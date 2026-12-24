// Who may reach the person while they focus (inFocus.ts, `reach`): one quiet line under "Let others see when I'm focusing", before and
// during a block, and the list to choose from. Nobody is on it until the person puts them there.
import { Checkbox, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { actionIds } from "./focusTasks";
import { cleanName, people, REACH_MAX, type Mate } from "./inFocus";

const PEOPLE = "teamboard.project.people.v1";
/** The team as Board lists it; nobody without Board, or when it cannot say. Asked only when the list is opened. */
async function askBoard(): Promise<Mate[]> {
  try {
    if (!actionIds(await mini.cap("actions.invoke", "list", {}))?.has(PEOPLE)) return [];
    const list = (await mini.call<{ people?: unknown }>(PEOPLE, {}))?.people;
    return Array.isArray(list) ? list.flatMap((p: { id?: unknown; name?: unknown } | null) => (typeof p?.id === "string" && p.id && typeof p.name === "string" && p.name.trim() ? [{ id: p.id, name: p.name }] : [])) : [];
  } catch { return []; }
}
/** Each person once, by name. What the first list calls them counts. */
export function everybody(me: string | undefined, ...lists: (readonly Mate[])[]): Mate[] {
  const all = new Map<string, Mate>();
  for (const m of lists.flat()) if (m.id !== me && !all.has(m.id)) all.set(m.id, { id: m.id, name: cleanName(m.name) });
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function ReachView({ me, chosen, met, place, onChoose }: {
  me: string | undefined; chosen: readonly Mate[];
  /** Teammates Focus has seen here: in focus, in a note, in a plan. */ met: readonly Mate[];
  place: string; onChoose: (who: Mate, on: boolean) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false), [board, setBoard] = useState<Mate[]>();
  // Whoever was on the list when it opened stays on it, so taking someone off can be undone in place.
  const [had, setHad] = useState<readonly Mate[]>([]);
  const list = useRef<HTMLFieldSetElement>(null), opener = useRef<HTMLSpanElement>(null), was = useRef(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void askBoard().then((l) => { if (live) setBoard(l); });
    return () => { live = false; };
  }, [open]);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    if (open) list.current?.querySelector<HTMLElement>("input:not(:disabled), button")?.focus(); else opener.current?.querySelector("button")?.focus();
  }, [open]);
  const close = () => setOpen(false);
  if (!open) return <p class="reach-line">{chosen.length
    ? <>{people({ me: false, names: chosen.map((m) => cleanName(m.name)) }).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text))} can reach you during a block.</>
    : "Nobody can reach you here during a block."} <span ref={opener}><LinkButton size="inline" tone="muted" expanded={false} label={chosen.length ? "Change who can reach you during a block" : "Choose who can reach you during a block"} onClick={() => { setHad(chosen); setOpen(true); }}>{chosen.length ? "Change" : "Choose who can"}</LinkButton></span></p>;

  const all = everybody(me, board ?? [], met, chosen, had), full = chosen.length >= REACH_MAX;
  return <fieldset ref={list} class="note-box reach-box" aria-label="Who can reach you during a block" aria-describedby={`${id}-d`}
    onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}>
    <p id={`${id}-d`} class="note-line">When someone you choose leaves a note and says it can’t wait, it comes up in Focus at once. They see that you chose them, and others in <bdi>{place}</bdi> could find out.</p>
    {all.length > 0 && <div class="reach-list">
      {all.map((m) => { const on = chosen.some((c) => c.id === m.id); return <Checkbox key={m.id} size="sm" checked={on} disabled={!on && full} label={<bdi>{m.name}</bdi>} onChange={(v) => onChoose(m, v)} />; })}
    </div>}
    {!board ? <p role="status" class="note-line">Looking up who is here…</p> : !all.length && <p class="note-line">Focus does not know anyone here yet. People show up once they focus here, or once they are on Board.</p>}
    {full && <p role="status" class="note-line">{REACH_MAX} people is the most. Take someone off to choose another.</p>}
    <div class="note-acts"><LinkButton tone="muted" onClick={close}>Done</LinkButton></div>
  </fieldset>;
}
