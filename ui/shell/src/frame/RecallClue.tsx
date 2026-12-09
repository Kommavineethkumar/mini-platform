// Half-remembered, second step: the clue form (labs.recall; docs/design/mini-vision/command.html#recall, mock screen 71).
// Opened in place of the palette's list from the "Layouts I had…" row, or with Tab on a "Bring back this layout" row. A few
// chips say what the person remembers: which apps were open (from the apps seen in the record), roughly when (today,
// yesterday, this week, earlier) and which room. The list narrows live with fuzzy ranking (state/layoutRecall.ts
// `rankRecall`), each result saying which clues fit. "Not it" hides a result from this search and is remembered on this
// device, so that layout ranks lower next time. Keyboard first: arrows move within a chip group and the results, Space
// picks a chip, Return brings a layout back, Delete or Backspace says "Not it", Escape goes back to the search.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Kbd } from "@mini/kit";
import { RECALL_WHEN_CHIPS, cluesFromQuery, rankRecall, recallApps, recallChoices, recallWhen, type RecallClues, type RecallWhenChip } from "../state/layoutRecall";
import { noteNotIt, notItMarks, recallAppName, recallRecord } from "../state/layoutRecallStore";
import { shapeLabel } from "../state/savedLayouts";
import "./recallClue.css";

/** The most results listed at once. */
export const CLUE_ROWS = 8;

interface Chip { id: string; label: string }

/** One row of chips: a single tab stop, arrows move between chips, Space or Return picks. */
function ChipGroup({ label, chips, picked, onPick, id }: { label: string; chips: readonly Chip[]; picked: readonly string[]; onPick: (id: string) => void; id: string }) {
  const [at, setAt] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const focusAt = (i: number) => { setAt(i); ref.current?.querySelectorAll<HTMLElement>("button")[i]?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const n = chips.length;
    if (!n) return;
    const next = e.key === "ArrowRight" ? (at + 1) % n : e.key === "ArrowLeft" ? (at - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (next >= 0) { e.preventDefault(); focusAt(next); }
  };
  return (
    <div class="rcl-row">
      <div class="rcl-label" id={`${id}-label`}>{label}</div>
      <div class="rcl-chips" role="group" aria-labelledby={`${id}-label`} ref={ref} onKeyDown={onKey as never} data-group={id}>
        {chips.map((c, i) => (
          <button key={c.id} type="button" class="rcl-chip" aria-pressed={picked.includes(c.id)} tabIndex={i === Math.min(at, chips.length - 1) ? 0 : -1}
            onFocus={() => setAt(i)} onClick={() => { setAt(i); onPick(c.id); }}>{c.label}</button>
        ))}
      </div>
    </div>
  );
}

export function RecallClue({ seed, onBack, onPick }: { seed: string; onBack: () => void; onPick: (id: string) => void }) {
  const now = useMemo(() => Date.now(), []);
  const record = useMemo(() => recallRecord(now), [now]);
  const choices = useMemo(() => recallChoices(record, recallAppName), [record]);
  // Marks from earlier searches, read once: a "Not it" now hides the layout here and ranks it lower next time.
  const marks = useMemo(() => notItMarks(now), [now]);
  const [clues, setClues] = useState<RecallClues>(() => cluesFromQuery(seed, record, now, recallAppName));
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState(0);
  const [note, setNote] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const results = useMemo(() => rankRecall(record, clues, now, { limit: CLUE_ROWS, appName: recallAppName, hidden, notIt: marks }), [record, clues, now, hidden, marks]);
  const cur = results[Math.min(active, results.length - 1)];
  const anyClue = clues.apps.length > 0 || !!clues.when || !!clues.room;

  // Escape goes back to the search, before the palette's own Escape (a document listener) would close it.
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || !root.current?.isConnected) return;
      e.stopPropagation(); e.preventDefault(); back.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // Start on the first chip (or the results when there is nothing to pick).
  useEffect(() => { (root.current?.querySelector<HTMLElement>('.rcl-chip[tabindex="0"]') ?? list.current)?.focus({ preventScroll: true }); }, []);
  useEffect(() => { setActive(0); }, [clues]);

  const toggleApp = (id: string) => setClues((c) => ({ ...c, apps: c.apps.includes(id) ? c.apps.filter((a) => a !== id) : [...c.apps, id] }));
  const pickWhen = (id: string) => setClues((c) => { const { when: _w, ...rest } = c; return c.when === id ? rest : { ...rest, when: id as RecallWhenChip }; });
  const pickRoom = (id: string) => setClues((c) => { const { room: _r, ...rest } = c; return c.room === id ? rest : { ...rest, room: id }; });

  const notIt = (sig: string) => {
    noteNotIt(sig);
    setHidden((h) => new Set([...h, sig]));
    setNote("Not it, noted. It is hidden here and will rank lower next time.");
    list.current?.focus({ preventScroll: true });
  };
  const onListKey = (e: KeyboardEvent) => {
    if (!results.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(results.length - 1); }
    else if (e.key === "Enter" && cur) { e.preventDefault(); onPick(cur.entry.id); }
    else if ((e.key === "Delete" || e.key === "Backspace") && cur) { e.preventDefault(); notIt(cur.entry.sig); }
  };
  useEffect(() => { if (cur) document.getElementById(`rcl-opt-${cur.entry.id}`)?.scrollIntoView?.({ block: "nearest" }); }, [cur?.entry.id]);

  const count = !record.entries.length ? "No layout history yet."
    : !results.length ? "Nothing fits those clues."
    : anyClue ? `${results.length} layout${results.length === 1 ? "" : "s"} fit${results.length === 1 ? "s" : ""}, best first.` : `Your ${results.length} most recent layout${results.length === 1 ? "" : "s"}.`;

  return (
    <div class="rcl" ref={root} role="region" aria-label="Layouts I had: narrow it down">
      <div class="rcl-head">
        <Button size="sm" kind="ghost" icon="left" onClick={onBack}>Search</Button>
        <div class="rcl-title">
          <b>Layouts I had</b>
          <span class="muted">Pick what you remember. One clue is enough.</span>
        </div>
      </div>
      <div class="rcl-clues">
        {choices.apps.length > 0 && <ChipGroup id="rcl-apps" label="Apps that were open" chips={choices.apps.map((a) => ({ id: a.id, label: a.name }))} picked={clues.apps} onPick={toggleApp} />}
        <ChipGroup id="rcl-when" label="Roughly when" chips={RECALL_WHEN_CHIPS} picked={clues.when ? [clues.when] : []} onPick={pickWhen} />
        {choices.rooms.length > 0 && <ChipGroup id="rcl-room" label="Room" chips={choices.rooms.map((r) => ({ id: r, label: r }))} picked={clues.room ? [clues.room] : []} onPick={pickRoom} />}
      </div>
      <div class="rcl-count muted" role="status" aria-live="polite">{count}{note ? ` ${note}` : ""}</div>
      <div class="rcl-list" ref={list} role="listbox" aria-label="Layouts that fit" tabIndex={0} onKeyDown={onListKey as never}
        aria-activedescendant={cur ? `rcl-opt-${cur.entry.id}` : undefined}>
        {results.map((r, i) => {
          const e = r.entry;
          const selected = i === Math.min(active, results.length - 1);
          const pc = Math.round(r.fit * 100);
          const why = anyClue
            ? `${r.fits.length ? `Fits: ${r.fits.join(", ")}.` : ""}${r.misses.length ? ` Not: ${r.misses.join(", ")}.` : ""}${r.notIt ? " You said Not it before." : ""}`.trim()
            : r.notIt ? "You said Not it before." : "";
          return (
            <div key={e.sig} id={`rcl-opt-${e.id}`} class="rcl-opt" role="option" aria-selected={selected} onMouseMove={() => { if (!selected) setActive(i); }}
              onClick={() => onPick(e.id)}>
              <div class="rcl-opt-main">
                <span class="a">{recallApps(e, recallAppName)}</span>
                <span class="b">{[recallWhen(e.at, now), shapeLabel(e), e.room ? `Room ${e.room}` : "", e.workspaceName ?? ""].filter(Boolean).join(" · ")}</span>
                {why && <span class="why">{why}</span>}
              </div>
              {anyClue && <span class="rcl-fit" role="img" aria-label={`${pc} percent fit`}><i style={{ width: `${pc}%` }} /></span>}
              <span class="rcl-acts">
                <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); notIt(e.sig); }} aria-label={`Not it: ${recallApps(e, recallAppName)}`}>Not it</button>
                {selected && <Kbd>↵</Kbd>}
              </span>
            </div>
          );
        })}
        {!results.length && (
          <div class="rcl-empty muted">
            {!record.entries.length
              ? "Mini records a layout once it has stood for a few seconds. Come back after you have worked for a while."
              : "Remove a clue, or pick a nearby time. The text search is one Escape away."}
          </div>
        )}
      </div>
      <div class="rcl-foot">
        <span><Kbd>←→</Kbd> chips</span><span><Kbd>space</Kbd> pick</span><span><Kbd>⇥</Kbd> next</span><span><Kbd>↑↓</Kbd> layouts</span>
        <span><Kbd>↵</Kbd> bring back</span><span><Kbd>⌫</Kbd> not it</span><span style={{ flex: 1 }} /><span><Kbd>esc</Kbd> back to search</span>
      </div>
    </div>
  );
}

/** In the palette's detail panel for a "Layouts I had" row: the way into the clue form. */
export function RecallNarrowHint({ onNarrow }: { onNarrow: () => void }) {
  return (
    <div class="rcl-hint">
      <div class="muted">Not sure? Narrow it down by the apps that were open, roughly when, and the room. Press <Kbd>⇥</Kbd>.</div>
      <div><Button size="sm" icon="search" onClick={onNarrow}>Narrow it down…</Button></div>
    </div>
  );
}
