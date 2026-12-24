// Half-remembered, second step: the clue form (labs.recall; docs/design/mini-vision/command.html#recall, mock screen 71).
// Opened in place of the palette's list from the "Layouts I had…" row, or with Tab on a "Bring back this layout" row. A few
// chips say what the person remembers: which apps were open (from the apps seen in the record), roughly when (today,
// yesterday, this week, earlier) and which room. The list narrows live with fuzzy ranking (state/layoutRecall.ts
// `rankRecall`), each result saying which clues fit. "Not it" hides a result from this search and is remembered on this
// device, so that layout ranks lower next time. Keyboard first: arrows move within a chip group and the results, Space
// picks a chip, Return brings a layout back, Delete or Backspace says "Not it", Escape goes back to the search.
//
// Round six: typed words seed the chips with misspellings and kinds of thing read (state/recallMatch.ts), and a partial
// restore: Right arrow or "Pick panes" on a result opens a small map of that layout; pick the panes to bring back, then
// "Restore these" (command `recall:<id>@<picks>`, the same undoable path as a full restore). Escape closes the map first.
//
// Round ten, how sure: every picked chip starts as a maybe and shows in a "How sure" row, where pressing it marks it sure
// (and S on a picked chip does the same). A sure clue filters: a layout that misses it leaves the list. A maybe clue only
// changes the order. Each result says which clues were sure and which maybe it fits or missed. The form opens from the
// floating palette too; picking a layout there restores it in the main window.
//
// Round thirteen: how-sure words typed in the search ("definitely Browser", "I think yesterday") seed the How sure row the
// way S would (state/recallMatch.ts `fuzzyCluesFromQuery`). And when "Not it" has hidden every result shown, or the clues
// leave nothing, one line offers to loosen the weakest clue ("Nothing left. Loosen “yesterday”?", `weakestClue`): a sure
// clue becomes a maybe, a maybe is dropped, only on the person's press, and "Put it back" undoes it. Layouts said "Not it"
// to stay hidden for this search.
//
// Round forty-nine, Not it loosens a clue here too (`notItClueLoosening`): after "Not it" on a result, while layouts are
// still left, one line names the sure clue whose loosening adds the most layouts that do not fit now ("Not that one? Make
// “yesterday” a maybe and 2 more layouts fit."). Maybes are never offered and nothing is dropped this way. Only on the
// person's press, with Put it back; nothing is restored until a layout is picked.
//
// Round fifty-one, Forget this layout: "Forget" on a result (or Shift+Delete) takes every kept time of that layout out of
// the record on this device, with its "Not it" mark (`forgetRecalledLayout`). Only on the person's press. The line under
// the clues says what went, and Undo puts it back while the form stays open; the taken entries are held in memory only,
// so once the form closes they are gone. Nothing is restored, fetched or sent.
//
// Take back (state/recallTakeBack.ts): Undo right after a Not it shows the layout again with its mark as it was; a layout
// said Not it in an earlier search has Take back (or T), which takes the mark off this device, with Undo while open.
//
// The sketch (frame/RecallSketch.tsx): "Sketch where it was" in the head swaps the chips for a miniature screen, to find
// one thing (a page, a note, a file) by where it stood and what stood beside it. It opens on its own when the search
// already said what stood beside the thing ("the pdf left of notes"). A pick there is handed on as `thing:<id>/<n>`
// (so the palette runs `recall:thing:<id>/<n>`, which opens that one view beside the pane you are in, with Undo).
//
// The sentence saying why (state/recallWhy.ts): a pick carries what its result said it fit and missed, and the toast that
// says it came back repeats it ("Brought back Browser, Notes from yesterday. It fit yesterday, with Browser for sure.").
//
// A workspace clue (SRC-20, "Search this workspace"): a Workspace chip row, offered once the record holds more than one
// named workspace, is a clue like the room. Opened from the scoped search, the form starts with the workspace in front
// picked and marked sure, so it lists only what was recorded there; marking it a maybe, removing it, or the usual
// "Nothing left. Loosen “workspace Design”?" press looks in every workspace, with Put it back. Nothing is restored until a
// layout is picked. The sketch still reads every workspace, and says so.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Kbd, formatShortcut } from "@mini/kit";
import {
  RECALL_WHEN_CHIPS, clueKey, clueLevel, clueLine, clueName, forgotLine, loosenOffer, loosenedLine, notItClueLoosening, notItClueOffer, pruneClueLevels, rankRecall,
  recallApps, recallChoices, recallWhen, setClueLevel, weakestClue, type Loosening, type RecallClues, type RecallEntry, type RecallWhenChip, type RecallWorkspaceClue,
} from "../state/layoutRecall";
import { fuzzyCluesFromQuery, paneLabel, viewsOf } from "../state/recallMatch";
import { forgetRecalledLayout, layoutNotItMark, noteNotIt, notItMarks, recallAppName, recallRecord, setLayoutNotItMark, unforgetRecalledLayout, type ForgottenLayout } from "../state/layoutRecallStore";
import { TAKE_BACK, isTakeBackKey, takeBackLabel, takenBackLine, undoLabel, undoLine, type NotItChange } from "../state/recallTakeBack";
import { THING_NOT_IT_BEFORE } from "../state/recallThingNotIt";
import { shapeLabel } from "../state/savedLayouts";
import { sketchFromQuery, sketchPlaces } from "../state/recallSketch";
import { clueWhy, withWhy } from "../state/recallWhy";
import { RecallSketch } from "./RecallSketch";
import "./recallClue.css";

/** The most results listed at once. */
export const CLUE_ROWS = 8;

interface Chip { id: string; label: string; /** A picked clue's level, drawn after its name ("maybe", "sure"). */ level?: "sure" | "maybe"; aria?: string }

/** The panes a partial restore starts with: the ones whose app is a chosen clue, else all of them. */
export function startingPicks(e: Pick<RecallEntry, "panes" | "dock">, apps: readonly string[]): number[] {
  const views = viewsOf(e);
  const named = views.flatMap((v, i) => (apps.includes(v.appId) ? [i] : []));
  return named.length ? named : views.map((_, i) => i);
}

/**
 * "Pick panes": a small map of a remembered layout, one toggle per pane at its remembered width and the dock under them,
 * then "Restore these". One tab stop for the toggles (arrows move, Space or Return toggles).
 */
function PanePicker({ entry, picks, onToggle, onRestore, onCancel, when }: { entry: RecallEntry; picks: readonly number[]; onToggle: (i: number) => void; onRestore: () => void; onCancel: () => void; when: string }) {
  const views = viewsOf(entry);
  const cols = views.length - (entry.dock ? 1 : 0);
  const sortedCols = [...entry.panes].sort((a, b) => a.col - b.col);
  const [at, setAt] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>(".rcl-pane")?.focus({ preventScroll: true }); }, [entry.id]);
  const focusAt = (i: number) => { setAt(i); ref.current?.querySelectorAll<HTMLElement>(".rcl-pane")[i]?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const n = views.length;
    const fwd = e.key === "ArrowRight" || e.key === "ArrowDown", back = e.key === "ArrowLeft" || e.key === "ArrowUp";
    const next = fwd ? (at + 1) % n : back ? (at - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (next >= 0) { e.preventDefault(); focusAt(next); }
  };
  const toggle = (i: number, label: string) => (
    <button key={i} type="button" class="rcl-pane" aria-pressed={picks.includes(i)} tabIndex={i === at ? 0 : -1}
      style={i < cols ? { flexGrow: entry.weights[sortedCols[i]!.col] ?? 1 } : undefined}
      onFocus={() => setAt(i)} onClick={() => { setAt(i); onToggle(i); }}>{label}</button>
  );
  const n = picks.length;
  return (
    <div class="rcl-pick" role="region" aria-label="Pick the panes to bring back">
      <div class="rcl-pick-head">
        <b>Bring back part of this layout</b>
        <span class="muted">{when}. Pick the panes you want back. What is on screen now is replaced, and Undo puts it back.</span>
      </div>
      <div class="rcl-pick-map" ref={ref} role="group" aria-label="Panes" onKeyDown={onKey as never}>
        <div class="rcl-pick-cols">{views.slice(0, cols).map((_, i) => toggle(i, paneLabel(entry, i, recallAppName)))}</div>
        {entry.dock && <div class="rcl-pick-dock">{toggle(cols, paneLabel(entry, cols, recallAppName))}</div>}
      </div>
      <div class="rcl-pick-acts">
        <Button size="sm" kind="primary" icon="history" disabled={!n} onClick={onRestore}>{n === views.length ? "Restore all" : n ? `Restore these (${n})` : "Restore these"}</Button>
        <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/** One row of chips: a single tab stop, arrows move between chips, Space or Return picks, S marks a picked one sure or maybe. */
export function ChipGroup({ label, chips, picked, onPick, id, onLevel, levelOf }: {
  label: string; chips: readonly Chip[]; picked: readonly string[]; onPick: (id: string) => void; id: string;
  onLevel?: (id: string) => void; levelOf?: (id: string) => "sure" | "maybe";
}) {
  const [at, setAt] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const focusAt = (i: number) => { setAt(i); ref.current?.querySelectorAll<HTMLElement>("button")[i]?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const n = chips.length;
    if (!n) return;
    const next = e.key === "ArrowRight" ? (at + 1) % n : e.key === "ArrowLeft" ? (at - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (next >= 0) { e.preventDefault(); focusAt(next); return; }
    const c = chips[Math.min(at, n - 1)];
    if (onLevel && c && (e.key === "s" || e.key === "S") && !e.metaKey && !e.ctrlKey && !e.altKey && picked.includes(c.id)) { e.preventDefault(); onLevel(c.id); }
  };
  return (
    <div class="rcl-row">
      <div class="rcl-label" id={`${id}-label`}>{label}</div>
      <div class="rcl-chips" role="group" aria-labelledby={`${id}-label`} ref={ref} onKeyDown={onKey as never} data-group={id}>
        {chips.map((c, i) => (
          <button key={c.id} type="button" class="rcl-chip" aria-pressed={picked.includes(c.id)} tabIndex={i === Math.min(at, chips.length - 1) ? 0 : -1}
            data-level={c.level ?? (levelOf && picked.includes(c.id) ? levelOf(c.id) : undefined)} aria-label={c.aria}
            onFocus={() => setAt(i)} onClick={() => { setAt(i); onPick(c.id); }}>{c.label}{c.level && <small class="rcl-level">{c.level}</small>}</button>
        ))}
      </div>
    </div>
  );
}

/** The clues the form starts with: read from the typed words, then, from the scoped search, the workspace in front, sure. */
export function startingClues(fromWords: RecallClues, workspace: RecallWorkspaceClue | undefined): RecallClues {
  if (!workspace) return fromWords;
  return setClueLevel({ ...fromWords, workspace }, clueKey.workspace, "sure");
}

/** The line under the clues when the form opens from the scoped search. */
export const scopedClueNote = (name: string): string => `Only layouts from ${name}. Make it a maybe, or remove it, to look in every workspace.`;

/**
 * `hidden`: layouts said Not it on the palette's typed rows in this search (frame/recallPaletteNotIt.tsx); they stay hidden
 * here. `notItSaid`: that Not it was said under these very words, so the form opens with its offer to loosen, as if Not
 * it had been said here. `hiddenThings` and `thingNotItSaid`: the same for things said Not it on the palette's typed
 * "Open again" rows, handed to the sketch. `workspace`: opened from "Search this workspace", the workspace in front, which
 * the form starts with as a sure clue.
 */
export function RecallClue({ seed, onBack, onPick, hidden: hiddenBefore, notItSaid = false, hiddenThings, thingNotItSaid = false, workspace }: { seed: string; onBack: () => void; onPick: (id: string) => void; hidden?: ReadonlySet<string>; notItSaid?: boolean; hiddenThings?: ReadonlySet<string>; thingNotItSaid?: boolean; workspace?: RecallWorkspaceClue }) {
  const now = useMemo(() => Date.now(), []);
  // Read again after a Forget or its Undo; the chips stay as they opened, so a picked clue keeps its name.
  const [record, setRecord] = useState(() => recallRecord(now));
  const choices = useMemo(() => recallChoices(recallRecord(now), recallAppName), [now]);
  // Marks from earlier searches, read when the form opens (and after a Forget): a "Not it" now hides the layout here and
  // ranks it lower next time.
  // `markRev` reads them again after a Not it, a Take back or its Undo (state/recallTakeBack.ts).
  const [markRev, setMarkRev] = useState(0);
  const marks = useMemo(() => notItMarks(now), [now, record, markRev]);
  // The last Not it or Take back pressed here, so Undo can set the mark back while the form is open.
  const [change, setChange] = useState<NotItChange | null>(null);
  // The last Forget, held here only, so Undo can put it back while the form is open.
  const [forgot, setForgot] = useState<{ f: ForgottenLayout; name: string } | null>(null);
  const [clues, setClues] = useState<RecallClues>(() => startingClues(fuzzyCluesFromQuery(seed, record, now, recallAppName), workspace));
  // The sketch, in place of the chips: opens by itself when the search named what stood beside the thing.
  // From the scoped search the form starts on layouts, since the sketch reads every workspace.
  const [sketching, setSketching] = useState(() => !workspace && !!sketchFromQuery(seed, choices.apps, now, [], sketchPlaces(record, recallAppName, Number.POSITIVE_INFINITY)));
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(hiddenBefore ?? []));
  const [active, setActive] = useState(0);
  const [note, setNote] = useState(() => [workspace ? scopedClueNote(workspace.name) : "", hidden.size ? "Layouts you said Not it to in the search stay hidden here." : ""].filter(Boolean).join(" "));
  // The last loosening, so one press puts the clue back (offered while the clues are still the loosened ones).
  const [loosened, setLoosened] = useState<{ before: RecallClues; after: RecallClues; name: string } | null>(null);
  // The clues a "Not it" was said under: the offer to loosen shows only while they are unchanged.
  const [notItOn, setNotItOn] = useState<RecallClues | null>(() => (notItSaid && hidden.size ? clues : null));
  // The result whose panes are being picked for a partial restore, and the picks so far.
  const [picking, setPicking] = useState<{ id: string; picks: number[] } | null>(null);
  const pickingRef = useRef(picking);
  pickingRef.current = picking;
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const results = useMemo(() => rankRecall(record, clues, now, { limit: CLUE_ROWS, appName: recallAppName, hidden, notIt: marks }), [record, clues, now, hidden, marks]);
  const cur = results[Math.min(active, results.length - 1)];
  const anyClue = clues.apps.length > 0 || !!clues.when || !!clues.room || !!clues.workspace;
  // The Workspace chips: the named workspaces seen in the record, and the one the form opened in, when there is a choice.
  const workspaceChips = useMemo(() => {
    const seen = choices.workspaces;
    const all = workspace && !seen.some((w) => w.id === workspace.id) ? [workspace, ...seen] : seen;
    return all.length > 1 || clues.workspace ? all : [];
  }, [choices, workspace, clues.workspace]);

  // Escape goes back to the search, before the palette's own Escape (a document listener) would close it.
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || !root.current?.isConnected) return;
      e.stopPropagation(); e.preventDefault();
      if (pickingRef.current) { setPicking(null); list.current?.focus({ preventScroll: true }); return; }
      back.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // Start on the first chip (or the results when there is nothing to pick).
  useEffect(() => { (root.current?.querySelector<HTMLElement>('.rcl-chip[tabindex="0"]') ?? list.current)?.focus({ preventScroll: true }); }, []);
  useEffect(() => { setActive(0); setPicking(null); }, [clues]);

  const toggleApp = (id: string) => setClues((c) => pruneClueLevels({ ...c, apps: c.apps.includes(id) ? c.apps.filter((a) => a !== id) : [...c.apps, id] }));
  const pickWhen = (id: string) => setClues((c) => { const { when: _w, ...rest } = c; return pruneClueLevels(c.when === id ? rest : { ...rest, when: id as RecallWhenChip }); });
  const pickRoom = (id: string) => setClues((c) => { const { room: _r, ...rest } = c; return pruneClueLevels(c.room === id ? rest : { ...rest, room: id }); });
  const pickWorkspace = (id: string) => setClues((c) => {
    const { workspace: _ws, ...rest } = c;
    const ws = workspaceChips.find((w) => w.id === id);
    return pruneClueLevels(c.workspace?.id === id || !ws ? rest : { ...rest, workspace: ws });
  });
  // How sure: a picked clue's key flips between maybe (ranks) and sure (filters).
  const flipLevel = (key: string) => setClues((c) => setClueLevel(c, key, clueLevel(c, key) === "sure" ? "maybe" : "sure"));
  const appName = (id: string) => choices.apps.find((a) => a.id === id)?.name ?? id;
  const whenLabel = (id: RecallWhenChip) => RECALL_WHEN_CHIPS.find((w) => w.id === id)?.label ?? id;
  const picked: { key: string; name: string }[] = [
    ...clues.apps.map((a) => ({ key: clueKey.app(a), name: appName(a) })),
    ...(clues.when ? [{ key: clueKey.when, name: whenLabel(clues.when) }] : []),
    ...(clues.room ? [{ key: clueKey.room, name: `Room ${clues.room}` }] : []),
    ...(clues.workspace ? [{ key: clueKey.workspace, name: `Workspace ${clues.workspace.name}` }] : []),
  ];
  const sureCount = picked.filter((p) => clueLevel(clues, p.key) === "sure").length;

  // Nothing left (every result said "Not it", or the clues leave nothing): offer to loosen the weakest clue.
  const loosen = useMemo(() => (!results.length && record.entries.length && anyClue ? weakestClue(record, clues, now, { hidden, notIt: marks, appName: recallAppName }) : null),
    [results.length, record, clues, now, hidden, marks, anyClue]);
  const loosenName = loosen ? clueName(clues, loosen.key, appName) : "";
  // After "Not it", with layouts still left: the sure clue whose loosening adds the most new layouts (only offered).
  const notItOffer = useMemo(() => (notItOn === clues && results.length && record.entries.length ? notItClueLoosening(record, clues, now, { hidden, notIt: marks, appName: recallAppName }) : null),
    [notItOn, clues, results.length, record, now, hidden, marks]);
  const doLoosen = (l: Loosening | null = loosen) => {
    if (!l) return;
    const name = clueName(clues, l.key, appName);
    setNotItOn(null);
    setLoosened({ before: clues, after: l.clues, name });
    setClues(l.clues);
    setNote(loosenedLine(name, l.to));
    list.current?.focus({ preventScroll: true });
  };
  const canPutBack = !!loosened && loosened.after === clues;
  const putBack = () => {
    if (!loosened) return;
    setClues(loosened.before);
    setNotItOn(null);
    setNote(`Put “${loosened.name}” back.`);
    setLoosened(null);
    list.current?.focus({ preventScroll: true });
  };

  const pickPanes = (e: RecallEntry) => setPicking({ id: e.id, picks: startingPicks(e, clues.apps) });
  const pickedEntry = picking ? results.find((r) => r.entry.id === picking.id)?.entry : undefined;
  const togglePane = (i: number) => setPicking((p) => (p ? { ...p, picks: p.picks.includes(i) ? p.picks.filter((x) => x !== i) : [...p.picks, i].sort((a, b) => a - b) } : p));
  // A pick says why it fit, the words its result showed, for the toast that says it came back (none with no clue picked).
  const pickWhy = (r: (typeof results)[number] | undefined) => (r && anyClue ? clueWhy(r) : "");
  const pickLayout = (e: RecallEntry) => onPick(withWhy(e.id, pickWhy(results.find((r) => r.entry.id === e.id))));
  const restoreSome = () => { if (picking?.picks.length) onPick(withWhy(`${picking.id}@${picking.picks.join(",")}`, pickWhy(results.find((r) => r.entry.id === picking.id)))); };
  const cancelPick = () => { setPicking(null); list.current?.focus({ preventScroll: true }); };

  const notIt = (e: RecallEntry) => {
    const sig = e.sig;
    const before = layoutNotItMark(sig, now);
    noteNotIt(sig);
    if (pickedEntry?.sig === sig) setPicking(null);
    setHidden((h) => new Set([...h, sig]));
    setNotItOn(clues);
    setChange({ key: sig, name: recallApps(e, recallAppName), said: "noted", ...(before ? { before } : {}) });
    setMarkRev((n) => n + 1);
    setNote("Not it, noted. It is hidden here and will rank lower next time.");
    list.current?.focus({ preventScroll: true });
  };
  // Take back a Not it said in an earlier search: the mark comes off this device and the layout ranks as before.
  const takeBack = (e: RecallEntry) => {
    const before = layoutNotItMark(e.sig, now);
    if (!before) return;
    const name = recallApps(e, recallAppName);
    setLayoutNotItMark(e.sig, undefined, now);
    setChange({ key: e.sig, name, said: "taken back", before });
    setMarkRev((n) => n + 1);
    setNote(takenBackLine(name));
    list.current?.focus({ preventScroll: true });
  };
  // Undo the last Not it (it shows again, its mark as it was) or the last Take back (the mark is back).
  const undoChange = () => {
    if (!change) return;
    setLayoutNotItMark(change.key, change.before, now);
    if (change.said === "noted") {
      setHidden((h) => new Set([...h].filter((x) => x !== change.key)));
      setNotItOn(null);
    }
    setNote(undoLine(change));
    setChange(null);
    setMarkRev((n) => n + 1);
    list.current?.focus({ preventScroll: true });
  };
  const forget = (e: RecallEntry) => {
    const name = recallApps(e, recallAppName);
    const f = forgetRecalledLayout(e.sig);
    if (!f) { setNote("That layout is no longer in your layout history."); return; }
    if (pickedEntry?.sig === e.sig) setPicking(null);
    if (change?.key === e.sig) setChange(null);
    setRecord(recallRecord(now));
    setForgot({ f, name });
    setNote(forgotLine(name, f.gone.length));
    list.current?.focus({ preventScroll: true });
  };
  const undoForget = () => {
    if (!forgot) return;
    const back = unforgetRecalledLayout(forgot.f);
    setRecord(recallRecord(now));
    setNote(back ? `Put ${forgot.name} back in your layout history.` : "That could not be put back.");
    setForgot(null);
    list.current?.focus({ preventScroll: true });
  };
  const onListKey = (e: KeyboardEvent) => {
    if (!results.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(results.length - 1); }
    else if (e.key === "Enter" && cur) { e.preventDefault(); pickLayout(cur.entry); }
    else if (e.key === "ArrowRight" && cur) { e.preventDefault(); pickPanes(cur.entry); }
    else if ((e.key === "Delete" || e.key === "Backspace") && e.shiftKey && cur) { e.preventDefault(); forget(cur.entry); }
    else if ((e.key === "Delete" || e.key === "Backspace") && cur) { e.preventDefault(); notIt(cur.entry); }
    else if (isTakeBackKey(e) && cur?.notIt) { e.preventDefault(); takeBack(cur.entry); }
  };
  useEffect(() => { if (cur) document.getElementById(`rcl-opt-${cur.entry.id}`)?.scrollIntoView?.({ block: "nearest" }); }, [cur?.entry.id]);

  const many = (n: number) => `${n} layout${n === 1 ? "" : "s"}`;
  const count = !record.entries.length ? "No layout history yet."
    : !results.length ? (sureCount ? "Nothing fits what you are sure of." : "Nothing left to show.")
    : !anyClue ? `Your ${many(results.length)} most recent.`
    : sureCount ? `${many(results.length)} with what you are sure of, best fit first.`
    : `${many(results.length)}, best fit first. Maybe clues only change the order.`;

  const switchMode = (to: boolean) => {
    setSketching(to);
    setTimeout(() => root.current?.querySelector<HTMLElement>('.rcl-chip[tabindex="0"]')?.focus({ preventScroll: true }), 0);
  };
  const head = (
    <div class="rcl-head">
      <Button size="sm" kind="ghost" icon="left" onClick={onBack}>Search</Button>
      <div class="rcl-title">
        <b>{sketching ? "Things I had" : "Layouts I had"}</b>
        <span class="muted">{sketching ? `Draw where it was and what was beside it. One clue is enough.${workspace ? " The sketch looks in every workspace." : ""}` : "Pick what you remember. One clue is enough."}</span>
      </div>
      <span style={{ flex: 1 }} />
      <fieldset class="rcl-modes" aria-label="Find">
        <Button size="sm" kind="ghost" pressed={!sketching} onClick={() => switchMode(false)}>A layout</Button>
        <Button size="sm" kind="ghost" pressed={sketching} onClick={() => switchMode(true)}>Sketch where it was</Button>
      </fieldset>
    </div>
  );
  if (sketching) {
    return (
      <section class="rcl rsk" ref={root} aria-label="Things I had: sketch where it was">
        {head}
        <RecallSketch seed={seed} hidden={hiddenThings} notItSaid={thingNotItSaid} onOpen={(ref) => onPick(`thing:${ref}`)} onForget={() => setRecord(recallRecord(now))} />
      </section>
    );
  }

  return (
    <div class="rcl" ref={root} role="region" aria-label="Layouts I had: narrow it down">
      {head}
      <div class="rcl-clues">
        {choices.apps.length > 0 && <ChipGroup id="rcl-apps" label="Apps that were open" chips={choices.apps.map((a) => ({ id: a.id, label: a.name }))} picked={clues.apps} onPick={toggleApp}
          onLevel={(id) => flipLevel(clueKey.app(id))} levelOf={(id) => clueLevel(clues, clueKey.app(id))} />}
        <ChipGroup id="rcl-when" label="Roughly when" chips={RECALL_WHEN_CHIPS} picked={clues.when ? [clues.when] : []} onPick={pickWhen}
          onLevel={() => flipLevel(clueKey.when)} levelOf={() => clueLevel(clues, clueKey.when)} />
        {choices.rooms.length > 0 && <ChipGroup id="rcl-room" label="Room" chips={choices.rooms.map((r) => ({ id: r, label: r }))} picked={clues.room ? [clues.room] : []} onPick={pickRoom}
          onLevel={() => flipLevel(clueKey.room)} levelOf={() => clueLevel(clues, clueKey.room)} />}
        {workspaceChips.length > 0 && <ChipGroup id="rcl-ws" label="Workspace" chips={workspaceChips.map((w) => ({ id: `ws:${w.id}`, label: w.name }))} picked={clues.workspace ? [`ws:${clues.workspace.id}`] : []} onPick={(id) => pickWorkspace(id.slice(3))}
          onLevel={() => flipLevel(clueKey.workspace)} levelOf={() => clueLevel(clues, clueKey.workspace)} />}
        {picked.length > 0 && <ChipGroup id="rcl-sure" label="How sure"
          chips={picked.map((p) => {
            const level = clueLevel(clues, p.key);
            return { id: p.key, label: p.name, level, aria: `Sure about ${p.name}` };
          })}
          picked={picked.filter((p) => clueLevel(clues, p.key) === "sure").map((p) => p.key)} onPick={flipLevel} />}
        {picked.length > 0 && <div class="rcl-row"><span /><div class="rcl-sure-note muted">Sure leaves out layouts that miss it. Maybe only changes the order.</div></div>}
      </div>
      <div class="rcl-count muted" role="status" aria-live="polite">{count}{note ? ` ${note}` : ""}</div>
      {notItOffer && (
        <div class="rcl-loosened">
          <div class="rcl-loosen rcl-notit">
            <span class="muted">{notItClueOffer(clueName(clues, notItOffer.key, appName), notItOffer.back)}</span>
            <Button size="sm" onClick={() => doLoosen(notItOffer)}>Make it a maybe</Button>
          </div>
        </div>
      )}
      {forgot && (
        <div class="rcl-loosened">
          <div class="rcl-loosen rcl-forgot">
            <span class="muted">Forgotten on this device. Undo works until you leave this list.</span>
            <Button size="sm" kind="ghost" onClick={undoForget} label={`Undo forget: ${forgot.name}`}>Undo</Button>
          </div>
        </div>
      )}
      {canPutBack && (
        <div class="rcl-loosened">
          <Button size="sm" kind="ghost" onClick={putBack} label={`Put “${loosened?.name}” back`}>Put it back</Button>
        </div>
      )}
      {change && (
        <div class="rcl-loosened">
          <div class="rcl-takeback">
            <span class="muted">{change.said === "noted" ? "Pressed it by mistake? Undo shows it again." : "Undo puts your Not it back."}</span>
            <Button size="sm" kind="ghost" onClick={undoChange} label={undoLabel(change)}>Undo</Button>
          </div>
        </div>
      )}
      <div class="rcl-list" ref={list} role="listbox" aria-label="Layouts that fit" tabIndex={0} onKeyDown={onListKey as never}
        aria-activedescendant={cur ? `rcl-opt-${cur.entry.id}` : undefined}>
        {results.map((r, i) => {
          const e = r.entry;
          const selected = i === Math.min(active, results.length - 1);
          const pc = Math.round(r.fit * 100);
          const why = [anyClue ? clueLine(r) : "", r.notIt ? THING_NOT_IT_BEFORE : ""].filter(Boolean).join(" ");
          return (
            <div key={e.sig} id={`rcl-opt-${e.id}`} class="rcl-opt" role="option" aria-selected={selected} onMouseMove={() => { if (!selected) setActive(i); }}
              onClick={() => pickLayout(e)}>
              <div class="rcl-opt-main">
                <span class="a">{recallApps(e, recallAppName)}</span>
                <span class="b">{[recallWhen(e.at, now), shapeLabel(e), e.room ? `Room ${e.room}` : "", e.workspaceName ?? ""].filter(Boolean).join(" · ")}</span>
                {why && <span class="why">{why}</span>}
              </div>
              {anyClue && <span class="rcl-fit" role="img" aria-label={`${pc} percent fit`}><i style={{ width: `${pc}%` }} /></span>}
              <span class="rcl-acts">
                {viewsOf(e).length > 1 && <button type="button" class="btn sm" tabIndex={-1} aria-expanded={picking?.id === e.id}
                  onClick={(ev) => { ev.stopPropagation(); setActive(i); pickPanes(e); }} aria-label={`Pick panes: ${recallApps(e, recallAppName)}`}>Pick panes</button>}
                {r.notIt > 0 && <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); takeBack(e); }} aria-label={takeBackLabel(recallApps(e, recallAppName))}>{TAKE_BACK}</button>}
                <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); notIt(e); }} aria-label={`Not it: ${recallApps(e, recallAppName)}`}>Not it</button>
                <button type="button" class="btn sm" tabIndex={-1} onClick={(ev) => { ev.stopPropagation(); forget(e); }} aria-label={`Forget this layout: ${recallApps(e, recallAppName)}`}>Forget</button>
                {selected && <Kbd silent>{formatShortcut("Enter")}</Kbd>}
              </span>
            </div>
          );
        })}
        {!results.length && loosen && (
          <div class="rcl-empty rcl-loosen">
            <span class="muted">{loosenOffer(loosenName)}</span>
            <Button size="sm" onClick={() => doLoosen()}>{loosen.to === "maybe" ? "Make it a maybe" : "Drop it"}</Button>
          </div>
        )}
        {!results.length && !loosen && (
          <div class="rcl-empty muted">
            {!record.entries.length
              ? "Mini records a layout once it has stood for a few seconds. Come back after you have worked for a while."
              : sureCount ? "Mark a clue maybe, or remove it. The text search is one Escape away." : "The text search is one Escape away."}
          </div>
        )}
      </div>
      {pickedEntry && picking && (
        <PanePicker entry={pickedEntry} picks={picking.picks} onToggle={togglePane} onRestore={restoreSome} onCancel={cancelPick} when={recallWhen(pickedEntry.at, now)} />
      )}
      <div class="rcl-foot">
        <span><Kbd>←→</Kbd> chips</span><span><Kbd>space</Kbd> pick</span><span><Kbd>S</Kbd> sure or maybe</span><span><Kbd>{formatShortcut("Tab")}</Kbd> next</span><span><Kbd>↑↓</Kbd> layouts</span>
        <span><Kbd>{formatShortcut("Enter")}</Kbd> bring back</span><span><Kbd>→</Kbd> pick panes</span><span><Kbd>{formatShortcut("Backspace")}</Kbd> not it</span>{cur?.notIt ? <span><Kbd>T</Kbd> take back</span> : null}<span><Kbd>{formatShortcut("Shift+Backspace")}</Kbd> forget</span><span style={{ flex: 1 }} /><span><Kbd>esc</Kbd> back to search</span>
      </div>
    </div>
  );
}

/** In the palette's detail panel for a "Layouts I had" row: the way into the clue form. */
export function RecallNarrowHint({ onNarrow, thing = false, workspace }: { onNarrow: () => void; thing?: boolean; /** From the scoped search: the workspace the form starts in. */ workspace?: string }) {
  return (
    <div class="rcl-hint">
      {workspace
        ? <div class="muted">Not sure? Narrow it down by the apps that were open, roughly when, and the room, starting with only {workspace}. Press <Kbd>{formatShortcut("Tab")}</Kbd>.</div>
        : <div class="muted">Not sure? Narrow it down by the apps that were open, roughly when, and the room, or sketch where it was. Press <Kbd>{formatShortcut("Tab")}</Kbd>.</div>}
      {thing && <div class="muted"><Kbd>{formatShortcut("Enter")}</Kbd> opens it beside the pane you are in. <Kbd>{formatShortcut("Shift+Enter")}</Kbd> opens it here, in that pane's place.</div>}
      <div><Button size="sm" icon="search" onClick={onNarrow}>Narrow it down…</Button></div>
    </div>
  );
}
