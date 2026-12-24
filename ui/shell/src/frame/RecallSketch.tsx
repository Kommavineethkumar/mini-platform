// Half-remembered, the sketch (labs.recall; docs/design/mini-vision/command.html#recall): "Sketch where it was" in the
// clue form (frame/RecallClue.tsx). A miniature screen of three columns and a dock: place the question mark where the
// thing stood and the apps you remember around it, then say what it was, roughly when and who (you, the Agent or the app
// that sent it), and any words remembered from its name ("Words in its name": its kept title, only with "Keep titles too"
// on, its file name or its site). "Or a kept thing" places one thing the record kept instead of a whole app: a title (only with "Keep
// titles too" on), a file or a site ("the table next to the Atlas notes"). The list under it is the
// things from the layout record that fit (state/recallSketch.ts `sketchRecall`), each saying which clues it fit and which
// it missed. Every clue starts as a maybe; S, or pressing it in the How sure row, makes it sure, and a sure clue leaves
// out things that miss it. "Not it" hides a result for this sketch and, while things are still left, offers to loosen
// the sure clue that would add the most new things (make it a maybe, or take one word out of a sure name); when nothing
// is left, one press loosens the clue that brings the most back. Either way only on the person's press, with Put it back. A name of several words loses one word first ("Take “q4” out of the
// name?"), the rest kept as sure as it was.
//
// Nothing is opened or changed until the person presses a result: then that one view opens beside the pane you are in
// (command `recall:thing:<id>/<n>`, the same undoable path as "Open again"), or, with "Open here" or Shift+Return, in that
// pane's place (`recall:thing:<id>/<n>@here`, Undo brings the pane back). Keyboard first: one tab stop for the
// screen (arrows move between cells, Space or Return places, Delete clears, S marks sure), the chip rows as in the clue
// form, and the results (arrows, Return opens, Delete says Not it).
//
// Round fifty-three, Forget this thing: "Forget" on a result (or Shift+Delete) takes that one thing (its kept file, site,
// note or title) out of every layout kept on this device that held it (`forgetRecalledThing`); the layouts stay, with only
// the app in its place. Only on the person's press. The line under the clues says what went, and Undo puts it back while
// the sketch stays open; what was taken is held in memory only. Nothing is opened, fetched or sent.
//
// Round sixty-five, Not it remembered (state/recallThingNotIt.ts): Not it here also keeps a mark on this device, by the
// thing's fingerprint, so the thing ranks lower in later sketches and typed searches ("You said Not it before." on its
// line), never left out. Forget layout history clears the marks; forgetting the thing drops its mark, and Undo puts it back.
//
// Take back (state/recallTakeBack.ts): Undo right after a Not it shows the thing again with its mark as it was; a thing said
// Not it in an earlier search has Take back (or T), which takes the mark off this device, with Undo while the sketch is open.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Kbd, formatShortcut } from "@mini/kit";
import { RECALL_WHEN_CHIPS, recallChoices, recallWhen, type RecallEntry } from "../state/layoutRecall";
import { forgetRecalledThing, keepRecallTitles, noteThingNotIt, recallAppName, recallRecord, setThingNotItMark, thingNotItMark, thingNotItMarks, unforgetRecalledThing, type ForgottenThing } from "../state/layoutRecallStore";
import { forgotThingLine, keepsThing } from "../state/recallForgetThing";
import { paneLabel, viewsOf } from "../state/recallMatch";
import {
  SKETCH_CELLS, SKETCH_DOCK, SKETCH_KINDS, cellWords, clearCell, emptySketch, keptNameFits, namePhrase, nameWords, placeChoiceId, placeNear, placeThing, setKind, setName, setSketchLevel, setWhen, setWho,
  notItLoosening, seedSketch, sketchClueName, sketchHasClue, sketchKey, sketchKeys, sketchLevel, sketchLine, sketchPlaces, sketchRecall, weakestSketchClue, whenChip,
  type Sketch, type SketchCell, type SketchHit, type SketchKind, type SketchLoosening, type SketchPlaceChoice,
} from "../state/recallSketch";
import { TAKE_BACK, isTakeBackKey, takeBackLabel, takenBackLine, undoLabel, undoLine, type NotItChange } from "../state/recallTakeBack";
import { SKETCH_THING_NOT_IT_SAID, THING_NOT_IT_BEFORE } from "../state/recallThingNotIt";
import { whoChoices, whoLabel } from "../state/recallWho";
import { sketchWhy, withWhy } from "../state/recallWhy";
import { ChipGroup } from "./RecallClue";
import { RECALL_HERE } from "./recallCommands";

/** The most things listed at once. */
export const SKETCH_ROWS = 6;
/** The brush that places the thing itself. */
const THING = "thing";
/** Brushes that place one kept thing start with this, then `placeChoiceId`. */
const KEPT = "kept:";
/** The most kept things offered to place. */
export const SKETCH_PLACES = 6;
/** A clue's name in quotes, unless it already holds a quoted title ("“Atlas notes”, in the middle"). */
const q = (name: string) => (name.includes("“") ? name : `“${name}”`);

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

/**
 * `hidden`: things said Not it on the palette's typed "Open again" rows in this search (by `SketchHit.key`); they stay
 * hidden here. `notItSaid`: that Not it was said under these very words, so the sketch opens with its offer to loosen, as
 * if Not it had been said here.
 */
export function RecallSketch({ seed, onOpen, onForget, hidden: hiddenBefore, notItSaid = false }: { seed: string; onOpen: (ref: string) => void; /** The record changed (a Forget or its Undo). */ onForget?: () => void; hidden?: ReadonlySet<string>; notItSaid?: boolean }) {
  const now = useMemo(() => Date.now(), []);
  // Read again after a Forget or its Undo.
  const [record, setRecord] = useState(() => recallRecord(now));
  // The last Forget, held here only, so Undo can put it back while the sketch is open.
  const [forgot, setForgot] = useState<{ f: ForgottenThing; label: string } | null>(null);
  const choices = useMemo(() => recallChoices(record, recallAppName), [record]);
  // Who: Me, then the Agent and the apps that sent or handed over something kept in the record (state/recallWho.ts).
  const senderName = (id: string) => choices.apps.find((a) => a.id === id)?.name ?? recallAppName(id, "");
  const who = useMemo(() => whoChoices(record.entries).map((id) => ({ id, label: whoLabel(id, senderName), name: senderName(id) })), [record]);
  // Kept things that stood beside another pane: any of them can be typed; the most often kept are offered as chips.
  const allPlaces = useMemo(() => sketchPlaces(record, recallAppName, Number.POSITIVE_INFINITY), [record]);
  // Words that could be part of a kept name (title, file name or site): only those are read from the typed search.
  const nameFits = useMemo(() => keptNameFits(record), [record]);
  const titlesKept = useMemo(() => keepRecallTitles(), []);
  const [sketch, setSketch] = useState<Sketch>(() => seedSketch(record, seed, now, recallAppName, { apps: choices.apps, senders: who, places: allPlaces, nameFits }) ?? emptySketch);
  // What is typed in "Words in its name". It follows the sketch when a loosening or Put it back changes the words.
  const [nameText, setNameText] = useState(() => sketch.name?.join(" ") ?? "");
  useEffect(() => {
    const held = sketch.name ?? [];
    const typed = nameWords(nameText);
    if (held.length !== typed.length || held.some((w, i) => w !== typed[i])) setNameText(held.join(" "));
  }, [sketch.name]);
  const typeName = (text: string) => { setNameText(text); setSketch((s) => setName(s, nameWords(text))); };
  // The chips: the most often kept, plus any kept thing already in the sketch (typed, or placed before).
  const places = useMemo(() => {
    const top = allPlaces.slice(0, SKETCH_PLACES);
    const extra = sketch.near.filter((n) => n.place && !top.some((p) => p.appId === n.appId && p.place.key === n.place?.key))
      .map((n) => allPlaces.find((p) => p.appId === n.appId && p.place.key === n.place?.key)).filter((p): p is SketchPlaceChoice => !!p);
    return [...top, ...extra];
  }, [allPlaces, sketch.near]);
  const placeOf = (brushId: string) => (brushId.startsWith(KEPT) ? places.find((p) => placeChoiceId(p.appId, p.place) === brushId.slice(KEPT.length)) : undefined);
  // What a press on the screen puts there: the thing, or an app (the first one seen, once the thing is placed).
  const [brush, setBrush] = useState<string>(THING);
  const [at, setAt] = useState<SketchCell>(0);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(hiddenBefore ?? []));
  const [active, setActive] = useState(0);
  const [note, setNote] = useState(() => (hidden.size ? "Things you said Not it to in the search stay hidden here." : ""));
  const [loosened, setLoosened] = useState<{ before: Sketch; after: Sketch; name: string } | null>(null);
  // The sketch a "Not it" was said on: its offer to loosen a sure clue stands while the sketch is the same.
  const [notItOn, setNotItOn] = useState<Sketch | null>(() => (notItSaid && hidden.size ? sketch : null));
  const screen = useRef<HTMLFieldSetElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const appName = (id: string) => choices.apps.find((a) => a.id === id)?.name ?? id;
  // Not it said on things in earlier searches: they rank lower here. Read again after a Forget or its Undo.
  // `markRev` reads them again after a Not it, a Take back or its Undo (state/recallTakeBack.ts).
  const [markRev, setMarkRev] = useState(0);
  const marks = useMemo(() => thingNotItMarks(now), [now, record, markRev]);
  // The last Not it or Take back pressed here, so Undo can set the mark back while the sketch is open.
  const [change, setChange] = useState<NotItChange | null>(null);
  const results = useMemo(() => sketchRecall(record, sketch, now, { limit: SKETCH_ROWS, appName: recallAppName, hidden, notIt: marks }), [record, sketch, now, hidden, marks]);
  const cur = results[Math.min(active, results.length - 1)];
  const anyClue = sketchHasClue(sketch);
  useEffect(() => { setActive(0); }, [sketch]);

  const kept = placeOf(brush);
  const brushName = brush === THING ? "the thing" : kept ? kept.place.label : appName(brush);
  const press = (cell: SketchCell) => {
    setAt(cell);
    if (brush === THING) { setSketch((s) => placeThing(s, cell)); setNote(`The thing is ${cellWords(cell)}.`); return; }
    if (cell === sketch.thing) { setNote(`The thing is there. Move it first, or put ${kept ? brushName : "the app"} in another place.`); return; }
    const here = sketch.near.find((n) => n.cell === cell);
    const appId = kept ? kept.appId : brush;
    const was = here?.appId === appId && here.place?.key === kept?.place.key;
    setSketch((s) => placeNear(s, cell, appId, kept?.place));
    setNote(was ? `Took ${brushName} off.` : `${brushName} is ${cellWords(cell)}.`);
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
    const before = thingNotItMark(h.key, now);
    noteThingNotIt(h.key);
    setHidden((x) => new Set([...x, h.key]));
    setNotItOn(sketch);
    setChange({ key: h.key, name: h.label, said: "noted", ...(before ? { before } : {}) });
    setMarkRev((n) => n + 1);
    setNote(SKETCH_THING_NOT_IT_SAID);
    list.current?.focus({ preventScroll: true });
  };
  // Take back a Not it said in an earlier search: the mark comes off this device and the thing ranks as before.
  const takeBack = (h: SketchHit) => {
    const before = thingNotItMark(h.key, now);
    if (!before) return;
    setThingNotItMark(h.key, undefined, now);
    setChange({ key: h.key, name: h.label, said: "taken back", before });
    setMarkRev((n) => n + 1);
    setNote(takenBackLine(h.label));
    list.current?.focus({ preventScroll: true });
  };
  // Undo the last Not it (it shows again, its mark as it was) or the last Take back (the mark is back).
  const undoChange = () => {
    if (!change) return;
    setThingNotItMark(change.key, change.before, now);
    if (change.said === "noted") {
      setHidden((x) => new Set([...x].filter((k) => k !== change.key)));
      setNotItOn(null);
    }
    setNote(undoLine(change));
    setChange(null);
    setMarkRev((n) => n + 1);
    list.current?.focus({ preventScroll: true });
  };
  const loosen = useMemo(() => (!results.length && anyClue && record.entries.length ? weakestSketchClue(record, sketch, now, { appName: recallAppName, hidden }) : null),
    [results.length, anyClue, record, sketch, now, hidden]);
  // After "Not it", with things still left: the sure clue whose loosening adds the most new things (only offered).
  const notItOffer = useMemo(() => (notItOn === sketch && results.length && record.entries.length ? notItLoosening(record, sketch, now, { appName: recallAppName, hidden }) : null),
    [notItOn, results.length, record, sketch, now, hidden]);
  // One word out of a name of several is named by that word alone ("q4"); any other loosening by its clue.
  const looseName = (l: SketchLoosening | null) => (l ? (l.to === "word" && l.word ? l.word : clueName(l.key)) : "");
  const loosenName = looseName(loosen);
  const doLoosen = (l: SketchLoosening | null = loosen) => {
    if (!l) return;
    const name = looseName(l);
    setNotItOn(null);
    setLoosened({ before: sketch, after: l.sketch, name });
    setSketch(l.sketch);
    const widened = l.to === "app" ? sketch.near.find((n) => sketchKey.near(n.cell) === l.key) : undefined;
    const left = l.sketch.name ?? [];
    setNote(l.to === "word" ? `Took ${q(name)} out of the name. ${namePhrase(left)} stays ${sketchLevel(l.sketch, sketchKey.name) === "sure" ? "sure" : "a maybe"}.`
      : l.to === "maybe" ? `Made ${q(name)} a maybe.` : widened ? `Widened ${q(widened.place?.label ?? name)} to any ${appName(widened.appId)}.` : `Took ${q(name)} off.`);
    list.current?.focus({ preventScroll: true });
  };
  const canPutBack = !!loosened && loosened.after === sketch;
  const putBack = () => {
    if (!loosened) return;
    setSketch(loosened.before);
    setNotItOn(null);
    setNote(`Put ${q(loosened.name)} back.`);
    setLoosened(null);
    list.current?.focus({ preventScroll: true });
  };

  const forget = (h: SketchHit) => {
    const f = forgetRecalledThing(h.entry.id, h.index);
    if (!f) { setNote(`${h.label} is no longer in your layout history.`); return; }
    setChange(null);
    setRecord(recallRecord(now));
    setForgot({ f, label: h.label });
    setNote(forgotThingLine(h.label, recallAppName(h.view.appId, h.view.app), f.before.length));
    onForget?.();
    list.current?.focus({ preventScroll: true });
  };
  const undoForget = () => {
    if (!forgot) return;
    const back = unforgetRecalledThing(forgot.f);
    setRecord(recallRecord(now));
    setNote(back ? `Put ${forgot.label} back in your layout history.` : "That could not be put back.");
    setForgot(null);
    onForget?.();
    list.current?.focus({ preventScroll: true });
  };

  // Return (or a press on the row) opens it beside the pane you are in; Shift+Return or "Open here" in that pane's place.
  // The pick carries what its result said it fit and missed (state/recallWhy.ts), for the toast that says it opened.
  const open = (h: SketchHit, here = false) => onOpen(withWhy(`${h.entry.id}/${h.index}${here ? RECALL_HERE : ""}`, sketchWhy(h, now)));
  const onListKey = (e: KeyboardEvent) => {
    if (!results.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(results.length - 1); }
    else if (e.key === "Enter" && cur) { e.preventDefault(); open(cur, e.shiftKey); }
    else if ((e.key === "Delete" || e.key === "Backspace") && e.shiftKey && cur) { e.preventDefault(); if (keepsThing(cur.view)) forget(cur); }
    else if ((e.key === "Delete" || e.key === "Backspace") && cur) { e.preventDefault(); notIt(cur); }
    else if (isTakeBackKey(e) && cur?.notIt) { e.preventDefault(); takeBack(cur); }
  };

  const things = (n: number) => `${n} thing${n === 1 ? "" : "s"}`;
  const moreFit = (n: number) => `${n} more thing${n === 1 ? " fits" : "s fit"}`;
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
    const nName = n ? (n.place ? `${n.place.label} in ${appName(n.appId)}` : appName(n.appId)) : "";
    const what = isThing ? `the thing${kind ? `, ${kind.toLowerCase()}` : ""}` : n ? `${nName}, ${level}` : "empty";
    const brushHere = !!n && n.appId === (kept ? kept.appId : brush) && n.place?.key === kept?.place.key;
    const hint = isThing ? "" : brush === THING ? ". Press to move the thing here" : brushHere ? `. Press to take ${brushName} off` : `. Press to put ${brushName} here`;
    return (
      <button key={c} type="button" class="rsk-cell" data-cell={c} data-thing={isThing ? "true" : undefined} data-level={level} tabIndex={c === at ? 0 : -1}
        aria-label={`${cellWords(c).replace(/^./, (x) => x.toUpperCase())}: ${what}${hint}`} onFocus={() => setAt(c)} onClick={() => press(c)}>
        {isThing ? <><b class="rsk-q">?</b><small>{kind ?? "The thing"}</small></>
          : n ? <><span class="rsk-name">{n.place ? n.place.label : appName(n.appId)}</span><small class="rcl-level">{n.place ? `${appName(n.appId)} · ${level}` : level}</small></>
          : <small class="muted">Empty</small>}
      </button>
    );
  };

  return (
    <>
      <div class="rcl-clues">
        <ChipGroup id="rsk-brush" label="Place" chips={[{ id: THING, label: "? The thing" }, ...choices.apps.map((a) => ({ id: a.id, label: a.name }))]} picked={[brush]} onPick={setBrush} />
        {places.length > 0 && <ChipGroup id="rsk-kept" label="Or a kept thing"
          chips={places.map((p) => ({ id: `${KEPT}${placeChoiceId(p.appId, p.place)}`, label: p.place.label, aria: p.name }))} picked={[brush]} onPick={setBrush} />}
        <div class="rcl-row">
          <div class="rcl-label" id="rsk-screen-label">Where it was</div>
          <fieldset class="rsk-screen" ref={screen} aria-labelledby="rsk-screen-label" onKeyDown={onScreenKey as never}>
            <div class="rsk-cols">{SKETCH_CELLS.filter((c) => c !== SKETCH_DOCK).map(cellView)}</div>
            <div class="rsk-dock">{cellView(SKETCH_DOCK)}</div>
          </fieldset>
        </div>
        <ChipGroup id="rsk-kind" label="What it was" chips={SKETCH_KINDS.map((k) => ({ id: k.id, label: k.label }))} picked={sketch.kind ? [sketch.kind] : []} onPick={pickKind}
          onLevel={() => flip(sketchKey.kind)} levelOf={() => sketchLevel(sketch, sketchKey.kind)} />
        <div class="rcl-row">
          <label class="rcl-label" for="rsk-name">Words in its name</label>
          <div class="rsk-name-field">
            <input id="rsk-name" class="inp" type="text" spellcheck={false} autoComplete="off" value={nameText} placeholder="budget, q3"
              aria-describedby="rsk-name-hint" onInput={(e) => typeName((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); list.current?.focus({ preventScroll: true }); } }} />
            <small id="rsk-name-hint" class="muted">{titlesKept ? "Read against kept titles, file names and sites." : "Read against kept file names and sites. Titles are kept only with Keep titles too on."}</small>
          </div>
        </div>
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
      {notItOffer && (
        <div class="rcl-loosened">
          <div class="rcl-loosen rsk-notit">
            <span class="muted">{notItOffer.to === "word"
              ? `Not that one? Take ${q(looseName(notItOffer))} out of the name and ${moreFit(notItOffer.back)}.`
              : `Not that one? Make ${q(looseName(notItOffer))} a maybe and ${moreFit(notItOffer.back)}.`}</span>
            <Button size="sm" onClick={() => doLoosen(notItOffer)}>{notItOffer.to === "word" ? "Take that word out" : "Make it a maybe"}</Button>
          </div>
        </div>
      )}
      {forgot && (
        <div class="rcl-loosened">
          <div class="rcl-loosen rsk-forgot">
            <span class="muted">Forgotten on this device. Undo works until you leave the sketch.</span>
            <Button size="sm" kind="ghost" onClick={undoForget} label={`Undo forget: ${forgot.label}`}>Undo</Button>
          </div>
        </div>
      )}
      {loosened && canPutBack && (
        <div class="rcl-loosened">
          <Button size="sm" kind="ghost" onClick={putBack} label={`Put ${q(loosened.name)} back`}>Put it back</Button>
        </div>
      )}
      {change && (
        <div class="rcl-loosened">
          <div class="rcl-takeback rsk-takeback">
            <span class="muted">{change.said === "noted" ? "Pressed it by mistake? Undo shows it again." : "Undo puts your Not it back."}</span>
            <Button size="sm" kind="ghost" onClick={undoChange} label={undoLabel(change)}>Undo</Button>
          </div>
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
                <span class="why">{[sketchLine(h), h.notIt ? THING_NOT_IT_BEFORE : ""].filter(Boolean).join(" ")}</span>
              </div>
              <span class="rcl-fit" role="img" aria-label={`${pc} percent fit`}><i style={{ width: `${pc}%` }} /></span>
              <span class="rcl-acts">
                <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); open(h, true); }} aria-label={`Open here, in place of the pane you are in: ${h.label}`}>Open here</button>
                {h.notIt ? <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); takeBack(h); }} aria-label={takeBackLabel(h.label)}>{TAKE_BACK}</button> : null}
                <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); notIt(h); }} aria-label={`Not it: ${h.label}`}>Not it</button>
                {keepsThing(h.view) && <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); forget(h); }} aria-label={`Forget this thing: ${h.label}`}>Forget</button>}
                {selected && <Kbd silent>{formatShortcut("Enter")}</Kbd>}
              </span>
            </div>
          );
        })}
        {!results.length && loosen && (
          <div class="rcl-empty rcl-loosen">
            <span class="muted">{loosen.to === "word" ? `Nothing left with every word. Take ${q(loosenName)} out of the name?` : `Nothing left. Loosen ${q(loosenName)}?`}</span>
            <Button size="sm" onClick={() => doLoosen()}>{loosen.to === "word" ? "Take that word out" : loosen.to === "maybe" ? "Make it a maybe" : loosen.to === "app" ? `Any ${appName(sketch.near.find((n) => sketchKey.near(n.cell) === loosen.key)?.appId ?? "")}` : "Take it off"}</Button>
          </div>
        )}
        {!results.length && !loosen && anyClue && (
          <div class="rcl-empty muted">{sureCount ? "Mark a clue maybe, or move an app. The text search is one Escape away." : "Move an app or take a clue off. The text search is one Escape away."}</div>
        )}
      </div>
      <div class="rcl-foot">
        <span><Kbd>←→↓</Kbd> screen</span><span><Kbd>space</Kbd> place</span><span><Kbd>{formatShortcut("Backspace")}</Kbd> clear</span><span><Kbd>S</Kbd> sure or maybe</span>
        <span><Kbd>↑↓</Kbd> things</span><span><Kbd>{formatShortcut("Enter")}</Kbd> open beside</span><span><Kbd>{formatShortcut("Shift+Enter")}</Kbd> open here</span>{cur?.notIt ? <span><Kbd>T</Kbd> take back</span> : null}<span><Kbd>{formatShortcut("Shift+Backspace")}</Kbd> forget</span><span style={{ flex: 1 }} /><span><Kbd>esc</Kbd> back to search</span>
      </div>
    </>
  );
}
