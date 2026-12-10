// Half-remembered, the sketch (labs.recall; docs/design/mini-vision/command.html#recall): "Sketch where it was" in the
// clue form (frame/RecallClue.tsx). A miniature screen of three columns and a dock: place the question mark where the
// thing stood and the apps you remember around it, then say what it was, roughly when and who (you, the Agent or the app
// that sent it). The list under it is the
// things from the layout record that fit (state/recallSketch.ts `sketchRecall`), each saying which clues it fit and which
// it missed. Every clue starts as a maybe; S, or pressing it in the How sure row, makes it sure, and a sure clue leaves
// out things that miss it. "Not it" hides a result for this sketch; when nothing is left, one press loosens the clue
// that brings the most back, with Put it back.
//
// Nothing is opened or changed until the person presses a result: then that one view opens beside the pane you are in
// (command `recall:thing:<id>/<n>`, the same undoable path as "Open again"), or, with "Open here" or Shift+Return, in that
// pane's place (`recall:thing:<id>/<n>@here`, Undo brings the pane back). Keyboard first: one tab stop for the
// screen (arrows move between cells, Space or Return places, Delete clears, S marks sure), the chip rows as in the clue
// form, and the results (arrows, Return opens, Delete says Not it).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Kbd } from "@mini/kit";
import { RECALL_WHEN_CHIPS, recallChoices, recallWhen, type RecallEntry } from "../state/layoutRecall";
import { recallAppName, recallRecord } from "../state/layoutRecallStore";
import { paneLabel, viewsOf } from "../state/recallMatch";
import {
  SKETCH_CELLS, SKETCH_DOCK, SKETCH_KINDS, cellWords, clearCell, emptySketch, placeNear, placeThing, setKind, setSketchLevel, setWhen, setWho, sketchClueName,
  sketchFromQuery, sketchHasClue, sketchKey, sketchKeys, sketchLevel, sketchLine, sketchRecall, weakestSketchClue, whenChip,
  type Sketch, type SketchCell, type SketchHit, type SketchKind,
} from "../state/recallSketch";
import { whoChoices, whoLabel } from "../state/recallWho";
import { ChipGroup } from "./RecallClue";
import { RECALL_HERE } from "./recallCommands";

/** The most things listed at once. */
export const SKETCH_ROWS = 6;
/** The brush that places the thing itself. */
const THING = "thing";

/** A small map of the layout a result stood in, the thing marked: the sketch, as it really was. */
function ResultMap({ entry, index }: { entry: RecallEntry; index: number }) {
  const views = viewsOf(entry);
  const cols = views.length - (entry.dock ? 1 : 0);
  const cell = (i: number) => <span key={i} class="rsk-mini-cell" data-thing={i === index ? "true" : undefined}>{i === index ? "?" : paneLabel(entry, i, recallAppName)}</span>;
  return (
    <span class="rsk-mini" aria-hidden="true">
      <span class="rsk-mini-cols">{views.slice(0, cols).map((_, i) => cell(i))}</span>
      {entry.dock && <span class="rsk-mini-dock">{cell(cols)}</span>}
    </span>
  );
}

export function RecallSketch({ seed, onOpen }: { seed: string; onOpen: (ref: string) => void }) {
  const now = useMemo(() => Date.now(), []);
  const record = useMemo(() => recallRecord(now), [now]);
  const choices = useMemo(() => recallChoices(record, recallAppName), [record]);
  // Who: Me, then the Agent and the apps that sent or handed over something kept in the record (state/recallWho.ts).
  const senderName = (id: string) => choices.apps.find((a) => a.id === id)?.name ?? recallAppName(id, "");
  const who = useMemo(() => whoChoices(record.entries).map((id) => ({ id, label: whoLabel(id, senderName), name: senderName(id) })), [record]);
  const [sketch, setSketch] = useState<Sketch>(() => sketchFromQuery(seed, choices.apps, now, who) ?? emptySketch);
  // What a press on the screen puts there: the thing, or an app (the first one seen, once the thing is placed).
  const [brush, setBrush] = useState<string>(THING);
  const [at, setAt] = useState<SketchCell>(0);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState(0);
  const [note, setNote] = useState("");
  const [loosened, setLoosened] = useState<{ before: Sketch; after: Sketch; name: string } | null>(null);
  const screen = useRef<HTMLFieldSetElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const appName = (id: string) => choices.apps.find((a) => a.id === id)?.name ?? id;
  const results = useMemo(() => sketchRecall(record, sketch, now, { limit: SKETCH_ROWS, appName: recallAppName, hidden }), [record, sketch, now, hidden]);
  const cur = results[Math.min(active, results.length - 1)];
  const anyClue = sketchHasClue(sketch);
  useEffect(() => { setActive(0); }, [sketch]);

  const brushName = brush === THING ? "the thing" : appName(brush);
  const press = (cell: SketchCell) => {
    setAt(cell);
    if (brush === THING) { setSketch((s) => placeThing(s, cell)); setNote(`The thing is ${cellWords(cell)}.`); return; }
    if (cell === sketch.thing) { setNote("The thing is there. Move it first, or put the app in another place."); return; }
    const was = sketch.near.find((n) => n.cell === cell)?.appId === brush;
    setSketch((s) => placeNear(s, cell, brush));
    setNote(was ? `Took ${appName(brush)} off.` : `${appName(brush)} is ${cellWords(cell)}.`);
  };
  const flipNear = (cell: SketchCell) => {
    const key = sketchKey.near(cell);
    if (!sketch.near.some((n) => n.cell === cell)) return;
    setSketch((s) => setSketchLevel(s, key, sketchLevel(s, key) === "sure" ? "maybe" : "sure"));
  };
  const focusCell = (c: SketchCell) => { setAt(c); screen.current?.querySelector<HTMLElement>(`[data-cell="${c}"]`)?.focus(); };
  const onScreenKey = (e: KeyboardEvent) => {
    // The cell the key was pressed on (focus also tracks it, but a key always acts where it lands).
    const on = Number((e.target as HTMLElement | null)?.closest?.("[data-cell]")?.getAttribute("data-cell") ?? at) as SketchCell;
    const move: Partial<Record<string, SketchCell>> = on === SKETCH_DOCK
      ? { ArrowUp: 1, ArrowLeft: 2, ArrowRight: 0 }
      : { ArrowLeft: ((on + 2) % 3) as SketchCell, ArrowRight: ((on + 1) % 3) as SketchCell, ArrowDown: SKETCH_DOCK };
    const to = move[e.key];
    if (to !== undefined) { e.preventDefault(); focusCell(to); return; }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); setSketch((s) => clearCell(s, on)); return; }
    if ((e.key === "s" || e.key === "S") && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); flipNear(on); }
  };

  const flip = (key: string) => setSketch((s) => setSketchLevel(s, key, sketchLevel(s, key) === "sure" ? "maybe" : "sure"));
  const pickKind = (id: string) => setSketch((s) => setKind(s, s.kind === id ? undefined : (id as SketchKind)));
  const pickWho = (id: string) => setSketch((s) => setWho(s, s.who === id ? undefined : id));
  const pickWhen = (id: string) => setSketch((s) => {
    if (s.when && (s.when.chip ?? `typed`) === id) return setWhen(s, undefined);
    const chip = RECALL_WHEN_CHIPS.find((w) => w.id === id);
    return chip ? setWhen(s, whenChip(chip.id, chip.label, now)) : s;
  });
  // A time read from typed words ("tuesday afternoon") shows as its own chip in the Roughly when row.
  const typedWhen = sketch.when && !sketch.when.chip ? [{ id: "typed", label: sketch.when.label.charAt(0).toUpperCase() + sketch.when.label.slice(1) }] : [];
  const keys = sketchKeys(sketch);
  const sureCount = keys.filter((k) => sketchLevel(sketch, k) === "sure").length;
  const clueName = (k: string) => sketchClueName(sketch, k, appName);

  const notIt = (h: SketchHit) => {
    setHidden((x) => new Set([...x, h.key]));
    setNote("Not it, noted. It is hidden for this sketch.");
    list.current?.focus({ preventScroll: true });
  };
  const loosen = useMemo(() => (!results.length && anyClue && record.entries.length ? weakestSketchClue(record, sketch, now, { appName: recallAppName, hidden }) : null),
    [results.length, anyClue, record, sketch, now, hidden]);
  const loosenName = loosen ? clueName(loosen.key) : "";
  const doLoosen = () => {
    if (!loosen) return;
    setLoosened({ before: sketch, after: loosen.sketch, name: loosenName });
    setSketch(loosen.sketch);
    setNote(loosen.to === "maybe" ? `Made “${loosenName}” a maybe.` : `Took “${loosenName}” off.`);
    list.current?.focus({ preventScroll: true });
  };
  const canPutBack = !!loosened && loosened.after === sketch;
  const putBack = () => {
    if (!loosened) return;
    setSketch(loosened.before);
    setNote(`Put “${loosened.name}” back.`);
    setLoosened(null);
    list.current?.focus({ preventScroll: true });
  };

  // Return (or a press on the row) opens it beside the pane you are in; Shift+Return or "Open here" in that pane's place.
  const open = (h: SketchHit, here = false) => onOpen(`${h.entry.id}/${h.index}${here ? RECALL_HERE : ""}`);
  const onListKey = (e: KeyboardEvent) => {
    if (!results.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(results.length - 1); }
    else if (e.key === "Enter" && cur) { e.preventDefault(); open(cur, e.shiftKey); }
    else if ((e.key === "Delete" || e.key === "Backspace") && cur) { e.preventDefault(); notIt(cur); }
  };

  const things = (n: number) => `${n} thing${n === 1 ? "" : "s"}`;
  const count = !record.entries.length ? "No layout history yet."
    : !anyClue ? "Put an app beside the question mark, or say what it was."
    : !results.length ? (sureCount ? "Nothing fits what you are sure of." : "Nothing left to show.")
    : sureCount ? `${things(results.length)} with what you are sure of, best fit first.`
    : `${things(results.length)}, best fit first. Maybe clues only change the order.`;

  const cellView = (c: SketchCell) => {
    const n = sketch.near.find((x) => x.cell === c);
    const isThing = sketch.thing === c;
    const kind = SKETCH_KINDS.find((k) => k.id === sketch.kind)?.label;
    const level = n ? sketchLevel(sketch, sketchKey.near(c)) : undefined;
    const what = isThing ? `the thing${kind ? `, ${kind.toLowerCase()}` : ""}` : n ? `${appName(n.appId)}, ${level}` : "empty";
    const hint = isThing ? "" : brush === THING ? ". Press to move the thing here" : n?.appId === brush ? `. Press to take ${brushName} off` : `. Press to put ${brushName} here`;
    return (
      <button key={c} type="button" class="rsk-cell" data-cell={c} data-thing={isThing ? "true" : undefined} data-level={level} tabIndex={c === at ? 0 : -1}
        aria-label={`${cellWords(c).replace(/^./, (x) => x.toUpperCase())}: ${what}${hint}`} onFocus={() => setAt(c)} onClick={() => press(c)}>
        {isThing ? <><b class="rsk-q">?</b><small>{kind ?? "The thing"}</small></> : n ? <><span>{appName(n.appId)}</span><small class="rcl-level">{level}</small></> : <small class="muted">Empty</small>}
      </button>
    );
  };

  return (
    <>
      <div class="rcl-clues">
        <ChipGroup id="rsk-brush" label="Place" chips={[{ id: THING, label: "? The thing" }, ...choices.apps.map((a) => ({ id: a.id, label: a.name }))]} picked={[brush]} onPick={setBrush} />
        <div class="rcl-row">
          <div class="rcl-label" id="rsk-screen-label">Where it was</div>
          <fieldset class="rsk-screen" ref={screen} aria-labelledby="rsk-screen-label" onKeyDown={onScreenKey as never}>
            <div class="rsk-cols">{SKETCH_CELLS.filter((c) => c !== SKETCH_DOCK).map(cellView)}</div>
            <div class="rsk-dock">{cellView(SKETCH_DOCK)}</div>
          </fieldset>
        </div>
        <ChipGroup id="rsk-kind" label="What it was" chips={SKETCH_KINDS.map((k) => ({ id: k.id, label: k.label }))} picked={sketch.kind ? [sketch.kind] : []} onPick={pickKind}
          onLevel={() => flip(sketchKey.kind)} levelOf={() => sketchLevel(sketch, sketchKey.kind)} />
        <ChipGroup id="rsk-when" label="Roughly when" chips={[...typedWhen, ...RECALL_WHEN_CHIPS]} picked={sketch.when ? [sketch.when.chip ?? "typed"] : []} onPick={pickWhen}
          onLevel={() => flip(sketchKey.when)} levelOf={() => sketchLevel(sketch, sketchKey.when)} />
        <ChipGroup id="rsk-who" label="Who" chips={who} picked={sketch.who ? [sketch.who] : []} onPick={pickWho}
          onLevel={() => flip(sketchKey.who)} levelOf={() => sketchLevel(sketch, sketchKey.who)} />
        {keys.length > 0 && <ChipGroup id="rsk-sure" label="How sure"
          chips={keys.map((k) => ({ id: k, label: clueName(k), level: sketchLevel(sketch, k), aria: `Sure about ${clueName(k)}` }))}
          picked={keys.filter((k) => sketchLevel(sketch, k) === "sure")} onPick={flip} />}
        {keys.length > 0 && <div class="rcl-row"><span /><div class="rcl-sure-note muted">Sure leaves out things that miss it. Maybe only changes the order.</div></div>}
      </div>
      <div class="rcl-count muted" role="status" aria-live="polite">{count}{note ? ` ${note}` : ""}</div>
      {loosened && canPutBack && (
        <div class="rcl-loosened">
          <Button size="sm" kind="ghost" onClick={putBack} label={`Put “${loosened.name}” back`}>Put it back</Button>
        </div>
      )}
      <div class="rcl-list" ref={list} role="listbox" aria-label="Things that fit the sketch" tabIndex={0} onKeyDown={onListKey as never}
        aria-activedescendant={cur ? `rsk-opt-${cur.entry.id}-${cur.index}` : undefined}>
        {results.map((h, i) => {
          const selected = i === Math.min(active, results.length - 1);
          const pc = Math.round(Math.min(1, h.score) * 100);
          return (
            // The list uses aria-activedescendant: focus stays on the listbox, whose onListKey moves and opens with the keys, so
            // an option is neither focusable nor given its own key handler (the WAI-ARIA listbox pattern).
            // biome-ignore lint/a11y/useFocusableInteractive: option in an aria-activedescendant listbox, focus stays on the list
            // biome-ignore lint/a11y/useKeyWithClickEvents: the listbox handles Arrow keys and Return for the active option
            <div key={h.key} id={`rsk-opt-${h.entry.id}-${h.index}`} class="rcl-opt" role="option" aria-selected={selected}
              onMouseMove={() => { if (!selected) setActive(i); }} onClick={() => open(h)}>
              {selected && <ResultMap entry={h.entry} index={h.index} />}
              <div class="rcl-opt-main">
                <span class="a">Open again: {h.label}</span>
                <span class="b">{[recallWhen(h.at, now), h.entry.room ? `Room ${h.entry.room}` : "", h.entry.workspaceName ?? ""].filter(Boolean).join(" · ")}</span>
                <span class="why">{sketchLine(h)}</span>
              </div>
              <span class="rcl-fit" role="img" aria-label={`${pc} percent fit`}><i style={{ width: `${pc}%` }} /></span>
              <span class="rcl-acts">
                <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); open(h, true); }} aria-label={`Open here, in place of the pane you are in: ${h.label}`}>Open here</button>
                <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); notIt(h); }} aria-label={`Not it: ${h.label}`}>Not it</button>
                {selected && <Kbd>↵</Kbd>}
              </span>
            </div>
          );
        })}
        {!results.length && loosen && (
          <div class="rcl-empty rcl-loosen">
            <span class="muted">{`Nothing left. Loosen “${loosenName}”?`}</span>
            <Button size="sm" onClick={doLoosen}>{loosen.to === "maybe" ? "Make it a maybe" : "Take it off"}</Button>
          </div>
        )}
        {!results.length && !loosen && anyClue && (
          <div class="rcl-empty muted">{sureCount ? "Mark a clue maybe, or move an app. The text search is one Escape away." : "Move an app or take a clue off. The text search is one Escape away."}</div>
        )}
      </div>
      <div class="rcl-foot">
        <span><Kbd>←→↓</Kbd> screen</span><span><Kbd>space</Kbd> place</span><span><Kbd>⌫</Kbd> clear</span><span><Kbd>S</Kbd> sure or maybe</span>
        <span><Kbd>↑↓</Kbd> things</span><span><Kbd>↵</Kbd> open beside</span><span><Kbd>⇧↵</Kbd> open here</span><span style={{ flex: 1 }} /><span><Kbd>esc</Kbd> back to search</span>
      </div>
    </>
  );
}
