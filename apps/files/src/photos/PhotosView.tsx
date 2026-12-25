// Go through photos (Labs): the whole of Files' view becomes the photos of one folder. Look at them in rows, look at one closely, and
// say of each whether to keep it. The choices stay on this device; the files are touched only by the last press (Finish.tsx).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Chip, EmptyPanel, Icon, IconButton, Kbd, ProgressLine, RollingTally, useDelayed, useFocusScope } from "@mini/kit";
import { MoreMenu } from "../MoreMenu";
import { useSwapped } from "../motion";
import { bringBack, choiceOf, countUp, keep, nextToDo, NOTHING, say, since, startAgain, takeApart, takeBack, unitChoice, type Choice, type Choosing } from "./choose";
import { Finish } from "./Finish";
import { Gallery, leadOf, ROW_SIZES, type Place } from "./Gallery";
import { Large } from "./Large";
import { Moment } from "./Moment";
import { dayLabel, momentLabel, shortDay, unitsOf, type Unit } from "./moments";
import type { Photo } from "./photo";
import { called, placeOf, plural, type Final } from "./plan";
import { Strip } from "./Strip";
import { useReading } from "./useReading";
import { WHOLE, moved, type View } from "./ZoomPhoto";
import "./photos.css";

export interface Store { get(): Promise<unknown>; set(value: unknown): Promise<void>; size(): Promise<number | undefined>; setSize(index: number): Promise<void> }
type Filter = "all" | Choice | "todo";
const FILTERS: { value: Filter; label: string }[] = [{ value: "all", label: "All" }, { value: "keep", label: "Kept" }, { value: "unsure", label: "Not sure" }, { value: "leave", label: "Left out" }, { value: "todo", label: "Not looked at" }];
const SAYS: Record<Choice, string> = { keep: "Kept", leave: "Left out", unsure: "Not sure" };
const KEYS: Record<string, Choice> = { k: "keep", ArrowUp: "keep", l: "leave", ArrowDown: "leave", n: "unsure" };
/** With Shift, the arrows move around a photo that is looked at closely. */
const MOVES: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
type Going = { /** The units gone through, by their first photo, as they stood when this began. */ list: readonly string[]; at: number; choosing: boolean; /** Looking a second time: what was said before does not count as done. */ again?: ReadonlySet<string> };

export function PhotosView({ folder, photos, there, store, busy, onFinish, onClose }: {
  folder: string; photos: readonly Photo[]; there: readonly { name: string; kind: string }[]; store: Store; busy: boolean;
  onFinish: (final: Final) => string | undefined; onClose: () => void;
}) {
  const root = useRef<HTMLElement>(null), { shots, prints, ready, done, facts, shapes, pictures } = useReading(photos);
  const [state, setState] = useState<Choosing>(NOTHING), [loaded, setLoaded] = useState(false), [row, setRow] = useState(2);
  const [large, setLarge] = useState<Going>(), [finishing, setFinishing] = useState(false), [filter, setFilter] = useState<Filter>("all"), [view, setView] = useState<View>(WHOLE);
  const [picked, setPicked] = useState<{ id: string; paths: ReadonlySet<string> }>({ id: "", paths: new Set() }), [said, setSaid] = useState("");
  const place = useRef<Place>(), active = useRef<string>(), slow = useDelayed(!ready || !loaded, 250);

  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const look = () => setNarrow(el.clientWidth < 620);
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // The choices come back, and every change is kept a moment later.
  useEffect(() => { let live = true; store.get().then((kept) => { if (live) { setState(bringBack(kept, folder)); setLoaded(true); } }, () => { if (live) setLoaded(true); }); store.size().then((size) => { if (live && typeof size === "number" && ROW_SIZES[size]) setRow(size); }, () => {}); return () => { live = false; }; }, []);
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; state: Choosing }>();
  const [save] = useState(() => () => { const now = waiting.current; if (!now) return; clearTimeout(now.timer); waiting.current = undefined; void store.set(keep(now.state, folder)).catch(() => mini.ui.toastError("Files could not keep your choices on this device.")); });
  const change = (next: Choosing) => { setState(next); if (waiting.current) clearTimeout(waiting.current.timer); waiting.current = { state: next, timer: setTimeout(save, 400) }; };
  useEffect(() => { const off = mini.on("lifecycle", ({ state: at }) => { if (at === "discarding") save(); }); return () => { off(); save(); }; }, []);

  const units = useMemo(() => unitsOf(shots, prints, state.apart), [shots, prints, state.apart]);
  const unitOf = useMemo(() => new Map(units.flatMap((unit) => unit.shots.map((shot): [string, Unit] => [shot.photo.path, unit]))), [units]);
  const choices = useMemo(() => new Map(units.map((unit) => [unit.id, unitChoice(state, unit)])), [units, state]);
  const counts = useMemo(() => countUp(state, photos), [state, photos]), chosen = photos.length - counts.todo;
  const passes = useCallback((unit: Unit, by: Filter) => by === "all" || (by === "todo" ? !choices.get(unit.id) : unit.shots.some((shot) => choiceOf(state, shot.photo) === by)), [choices, state]);
  const shownFilter: Filter = filter === "all" || units.some((unit) => passes(unit, filter)) ? filter : "all";
  const shown = useMemo(() => shownFilter === "all" ? units : units.filter((unit) => passes(unit, shownFilter)), [units, shownFilter, passes]);
  const { changed } = useMemo(() => since(state, photos), [state, photos]);

  // A list made a while ago may name shots that were put together or taken apart since.
  const list = useMemo(() => [...new Set((large?.list ?? []).flatMap((id) => unitOf.get(id) ?? []))], [large?.list, unitOf]);
  const at = large ? Math.min(large.at, list.length - 1) : 0, unit = large ? list[at] : undefined, many = !!unit && unit.shots.length > 1, choosing = !!large && (large.choosing || many);
  const toDo = (one: Unit) => large?.again ? !large.again.has(one.id) : !choices.get(one.id);
  const left = large ? list.reduce((n, one) => n + (toDo(one) ? one.shots.length : 0), 0) : 0;
  const strip = useMemo(() => list.map((one) => choices.get(one.id)), [list, choices]);

  const open = (from: readonly Unit[], index: number, begin: boolean, again = false) => { setFinishing(false); setView(WHOLE); setLarge({ list: from.map((one) => one.id), at: Math.max(0, index), choosing: begin, ...(again ? { again: new Set<string>() } : {}) }); };
  const goOn = () => { const from = shownFilter === "todo" ? shown : units, first = from.findIndex((one) => !choices.get(one.id)); setFilter("all"); if (first < 0) setFinishing(true); else open(from, first, true); };
  const pointed = useRef<{ x: number; y: number }>();
  /** The place the pointer rests on, or the middle. */
  const lookCloser = () => setView(view.close ? { ...view, close: false } : { ...view, ...pointed.current, close: true });
  /** What dragging does, from the keyboard: a quarter of the box at a time, no further than the photo goes. */
  const moveClose = ([x, y]: readonly [number, number]) => {
    const img = root.current?.querySelector<HTMLElement>(".ph-zoom > .ph-whole"), box = img?.parentElement;
    if (img && box) setView(moved(view, -x * box.clientWidth / 4, -y * box.clientHeight / 4, Number.parseFloat(img.style.width), Number.parseFloat(img.style.height), { w: box.clientWidth, h: box.clientHeight }));
  };
  const goTo = (index: number) => {
    const to = list[index];
    if (!large || !to || index === at) return;
    const was = choices.get(to.id);
    setLarge({ ...large, at: index });
    // The arrows changed the photo, and a screen reader heard nothing.
    setSaid(`${to.shots.length > 1 ? `${to.shots.length} photos of the same moment` : "Photo"}, ${index + 1} of ${list.length}${was ? `, ${SAYS[was].toLowerCase()}` : ""}`);
  };
  const toRows = () => { if (unit) active.current = unit.id; if (unit) place.current = { id: unit.id, offset: -120 }; setLarge(undefined); setView(WHOLE); };

  const pickedHere = unit && picked.id === unit.id ? picked.paths : new Set(unit?.shots.filter((shot) => choiceOf(state, shot.photo) === "keep").map((shot) => shot.photo.path));
  const pick = (path: string) => { if (!unit) return; const next = new Set(pickedHere); if (!next.delete(path)) next.add(path); setPicked({ id: unit.id, paths: next }); };
  const choose = (choice: Choice) => {
    if (!large || !unit) return;
    // With some of a stack picked, "Keep" keeps those and leaves the rest.
    const some = many && choice === "keep" && pickedHere.size > 0;
    const next = say(state, unit.id, unit.shots.map((shot) => [shot.photo, some && !pickedHere.has(shot.photo.path) ? "leave" : choice] as const));
    const again = large.again && new Set([...large.again, unit.id]);
    change(next);
    setPicked({ id: "", paths: new Set() });
    setView((was) => many ? WHOLE : was);
    setSaid(some ? `Kept ${pickedHere.size} of ${unit.shots.length}` : many ? `${SAYS[choice]}, all ${unit.shots.length}` : SAYS[choice]);
    const to = nextToDo(list.length, at, (index) => { const one = list[index]; return !!one && one !== unit && (again ? !again.has(one.id) : !unitChoice(next, one)); });
    if (to < 0) { active.current = unit.id; setLarge(undefined); setFilter("all"); setFinishing(true); } else setLarge({ ...large, choosing: true, at: to, ...(again ? { again } : {}) });
  };
  const undo = () => {
    const back = takeBack(state);
    if (!back) return;
    change(back.state);
    setPicked({ id: "", paths: new Set() }); setSaid("Taken back");
    if (!back.at) return;
    const again = large?.again && new Set([...large.again].filter((id) => id !== back.at)), index = list.findIndex((one) => one.shots.some((shot) => shot.photo.path === back.at));
    if (large && index >= 0) setLarge({ ...large, at: index, ...(again ? { again } : {}) });
    else { const all = unitsOf(shots, prints, back.state.apart); open(all, all.findIndex((one) => one.shots.some((shot) => shot.photo.path === back.at)), true); }
  };
  const oneByOne = () => { if (!unit || !large) return; const next = takeApart(state, unit); change(next); setLarge({ ...large, choosing: true, list: list.flatMap((one) => one === unit ? one.shots.map((shot) => shot.photo.path) : [one.id]), at }); };

  // The photos next in line are made ready, so the next one is there when the key is pressed.
  useEffect(() => {
    if (!large) return;
    let live = true;
    const timer = setTimeout(() => void (async () => {
      for (const one of [list[at + 1], list[at + 2], list[at - 1]]) for (const { photo } of one?.shots.slice(0, 9) ?? []) {
        if (!live || photo.kind !== "photo") continue;
        try { if (one && one.shots.length > 1) await pictures.measured(photo); else await pictures.whole(photo); } catch { /* It is said when the person gets there. */ }
      }
    })(), 250);
    return () => { live = false; clearTimeout(timer); };
  }, [at, list]);

  // The rows, one photo large, and the end: each takes the place of the other. From photo to photo nothing moves, so a held key keeps up.
  const live = useRef<HTMLSpanElement>(null);
  useSwapped(live, large ? "large" : finishing ? "finish" : `rows ${shownFilter}`, ":not(.ph-top, .ph-bar, .ph-filters, .sr-only)");

  const back = () => { if (view.close && large) setView({ ...view, close: false }); else if (large) toRows(); else if (finishing) setFinishing(false); else onClose(); };
  const now = useRef(back);
  now.current = back;
  useFocusScope(root, { trap: true, onEscape: () => now.current(), first: [".ph-stage", "[data-stop]", ".ph-tile"] });
  // Focus follows what is on screen, so the keys always reach it.
  useEffect(() => { if (large) root.current?.querySelector<HTMLElement>(".ph-stage")?.focus({ preventScroll: true }); else if (finishing) root.current?.querySelector<HTMLElement>(".ph-finish input:checked, .ph-finish button")?.focus({ preventScroll: true }); }, [!!large, finishing]);
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as Element;
    if (e.defaultPrevented || e.isComposing || el.closest?.("input, video, [role=menu]")) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!large) {
      if (finishing) return;
      if (key === "z") { e.preventDefault(); if (!e.repeat) undo(); return; }
      if (key === "+" || key === "=" || key === "-") { e.preventDefault(); resize(key === "-" ? -1 : 1); }
      return;
    }
    const does = KEYS[key], to = e.shiftKey && view.close ? MOVES[key] : undefined;
    if (to) { e.preventDefault(); moveClose(to); }
    else if (key === "ArrowRight" || key === "ArrowLeft") { e.preventDefault(); goTo(at + (key === "ArrowRight" ? 1 : -1)); }
    else if (key === "Home" || key === "End") { e.preventDefault(); goTo(key === "Home" ? 0 : list.length - 1); }
    else if (key === " " && !el.closest?.("button:not(.ph-pick)")) { e.preventDefault(); if (!e.repeat) lookCloser(); }
    else if (does && choosing) { e.preventDefault(); if (!e.repeat) choose(does); }
    else if (key === "z" || key === "Backspace") { e.preventDefault(); if (!e.repeat && choosing) undo(); }
    else if (many && /^[1-9]$/.test(key)) { const shot = unit?.shots[Number(key) - 1]; if (shot) { e.preventDefault(); setSaid(`Photo ${key} ${pickedHere.has(shot.photo.path) ? "not picked" : "picked"}`); pick(shot.photo.path); } }
  };
  const resize = (step: number) => setRow((was) => { const next = Math.min(ROW_SIZES.length - 1, Math.max(0, was + step)); if (next !== was) void store.setSize(next).catch(() => {}); return next; });

  const name = placeOf(folder), year = new Date().getFullYear(), days = new Set(shots.map((shot) => Math.floor(shot.at / 86_400_000))).size;
  const first = unit?.shots[0], lead = unit && leadOf(unit);
  let body = null;
  if (!photos.length) body = <EmptyPanel fill icon="image" title="No photos here any more" body="They were moved or taken away. Your choices are kept for when they come back." action={{ label: "Back to files", onClick: onClose }} />;
  else if (!ready || !loaded) body = <div class="ph-reading" role="status">{slow && <><p>Looking at when {plural(photos.length, "photo")} were taken…</p><ProgressLine value={done / photos.length} label="Reading the photos" color="var(--ink2)" /></>}</div>;
  else if (large && unit && first && lead) body = <>
    <header class="ph-top">
      <IconButton icon="left" label="Back to all photos" onClick={toRows} />
      <p class="ph-when"><strong>{momentLabel(first, narrow ? shortDay(first.at) : dayLabel(first.at, year))}</strong>{many ? <><span>{unit.shots.length} of the same moment</span><span class="ph-tip">{view.close ? "Drag one, or press Shift and an arrow, and all of them move" : "Point at a face and press Space to see it close in all of them"}</span></> : choosing && choices.get(unit.id) && <span class="ph-was" data-mark={choices.get(unit.id)}>{SAYS[choices.get(unit.id) as Choice]}</span>}{first.guess === "file" && !narrow && <span>The photo has no date, so this is the file's</span>}</p>
      <span class="toolbar-grow" />
      {many && <Button size="sm" kind="ghost" onClick={oneByOne}>{narrow ? "One by one" : "Show one by one"}</Button>}
      {(many || lead.kind === "photo") && <Button size="sm" kind="ghost" pressed={view.close} title={view.close ? "Drag, or press Shift and an arrow, to move around" : "Point at a place and press Space"} onClick={() => setView({ ...view, close: !view.close })}>{many ? view.close ? "Whole photos" : "Look closer" : view.close ? "Whole photo" : "Real size"}</Button>}
    </header>
    <section class="ph-stage" tabIndex={-1} aria-label={many ? "Photos of the same moment" : "Photo"}>
      {many ? <Moment key={unit.id} unit={unit} pictures={pictures} facts={facts} view={view} onView={setView} onPoint={(to) => { pointed.current = to; }} picked={pickedHere} onPick={pick} />
        : <Large photo={lead} pictures={pictures} facts={facts} view={view} onView={setView} onPoint={(to) => { pointed.current = to; }} name={`Photo of ${momentLabel(first, dayLabel(first.at, year))}`} />}
      {!many && at > 0 && <button type="button" class="ph-step prev" aria-label="Previous photo" title="Previous photo" onClick={() => goTo(at - 1)}><Icon name="left" size={18} /></button>}
      {!many && at < list.length - 1 && <button type="button" class="ph-step next" aria-label="Next photo" title="Next photo" onClick={() => goTo(at + 1)}><Icon name="right" size={18} /></button>}
    </section>
    <footer class={`ph-bar${choosing ? "" : " quiet"}`}>
      {choosing ? <>
        <Strip choices={strip} at={at} onGo={goTo} />
        <div class="ph-acts">
          <span class="ph-left"><RollingTally value={left} /> to go</span>
          <fieldset class="ph-say" aria-label="What to do with this photo">
            <Button size="lg" title="Leave (L or the down arrow)" onClick={() => choose("leave")}>{many ? "Leave all" : "Leave"}<Kbd silent>L</Kbd></Button>
            <Button size="lg" title="Not sure (N)" onClick={() => choose("unsure")}>Not sure<Kbd silent>N</Kbd></Button>
            <Button size="lg" kind="primary" title="Keep (K or the up arrow)" onClick={() => choose("keep")}>{!many ? "Keep" : pickedHere.size ? `Keep ${pickedHere.size}, leave ${unit.shots.length - pickedHere.size}` : `Keep all ${unit.shots.length}`}<Kbd silent>K</Kbd></Button>
          </fieldset>
          <span class="ph-back"><Button size="lg" kind="ghost" disabled={!state.steps.length} title="Take back the last one (Z)" onClick={undo}>Undo<Kbd silent>Z</Kbd></Button></span>
        </div></>
        : <Button size="sm" onClick={() => setLarge({ ...large, list: units.map((one) => one.id), at: Math.max(0, units.indexOf(unit)), choosing: true })}>Choose from here</Button>}
    </footer>
  </>;
  else {
    const resume = counts.todo ? chosen ? `Go on, ${counts.todo.toLocaleString("en-US")} to go` : narrow ? "Choose" : "Choose the good ones" : "See what you chose";
    body = <>
      <header class="ph-top">
        <IconButton icon="left" label={finishing ? "Back to all photos" : "Back to files"} onClick={back} />
        <p class="ph-when"><strong>{name}</strong><span>{called(photos)}{days > 1 ? ` over ${days} days` : ""}</span></p>
        <span class="toolbar-grow" />
        {!finishing && <>
          {!narrow && <><IconButton icon="minus" label="Smaller photos" shortcut="-" disabled={row === 0} onClick={() => resize(-1)} />
            <IconButton icon="plus" label="Larger photos" shortcut="+" disabled={row === ROW_SIZES.length - 1} onClick={() => resize(1)} /></>}
          {(narrow || chosen > 0) && <MoreMenu label="More" menuLabel="More for these photos" width={232} groups={[narrow ? [
            { key: "smaller", label: "Smaller photos", icon: "minus", disabled: row === 0, onSelect: () => resize(-1) },
            { key: "larger", label: "Larger photos", icon: "plus", disabled: row === ROW_SIZES.length - 1, onSelect: () => resize(1) }] : [], !chosen ? [] : [
            ...(counts.todo ? [{ key: "finish", label: "Finish with what I chose", icon: "check", onSelect: () => setFinishing(true) }] : []),
            { key: "again", label: "Start choosing again", icon: "refresh", onSelect: () => { change(startAgain(state)); setFilter("all"); mini.ui.toast("Your choices are cleared. Press Z to bring them back."); } },
          ]]} />}
          <Button kind="primary" onClick={goOn}>{resume}</Button></>}
      </header>
      {finishing ? <Finish folder={folder} photos={photos} state={state} there={there} pictures={pictures} busy={busy} onGoOn={goOn} onDo={(final) => { save(); return onFinish(final); }}
        onSee={(choice) => { const some = units.filter((one) => one.shots.some((shot) => choiceOf(state, shot.photo) === choice)); if (choice === "unsure") open(some, 0, true, true); else { setFilter(choice); setFinishing(false); place.current = undefined; } }} />
        : <>
          {chosen > 0 && <fieldset class="ph-filters" aria-label="Which photos to show">{FILTERS.filter(({ value }) => value === "all" || value === shownFilter || (value === "todo" ? counts.todo : counts[value])).map(({ value, label }) => <Chip key={value} pressed={shownFilter === value} onClick={() => { place.current = undefined; setFilter(value); }}>{label}<span class="ph-n">{(value === "all" ? photos.length : counts[value === "todo" ? "todo" : value]).toLocaleString("en-US")}</span></Chip>)}
            {changed > 0 && <span class="ph-since">{plural(changed, "photo has", "photos have")} changed since you chose.</span>}</fieldset>}
          <Gallery units={shown} row={ROW_SIZES[row] ?? 184} pictures={pictures} facts={facts} shapes={shapes} place={place} active={active}
            markOf={(one) => choices.get(one.id)} keptIn={(one) => one.shots.filter((shot) => choiceOf(state, shot.photo) === "keep").length}
            onOpen={(one) => open(shown, shown.indexOf(one), chosen > 0, shownFilter !== "all" && shownFilter !== "todo")} /></>}
    </>;
  }
  // The keys belong to the whole view, wherever in it the focus is.
  return <section ref={root} class="photos" role="dialog" aria-modal="true" aria-label={`Photos in ${name}`} tabIndex={-1} data-mini-region="photos" data-mini-region-label="Photos" onKeyDown={onKey}>
    <span ref={live} class="sr-only" role="status">{said && large ? `${said}.${choosing ? ` ${left} to go.` : ""}` : ""}</span>
    {body}
  </section>;
}
