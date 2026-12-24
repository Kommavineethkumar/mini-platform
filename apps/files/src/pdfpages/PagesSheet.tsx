// Join and split PDFs (Labs): the sheet. The pages have the room; above them what can be done with the chosen ones, and at the
// foot the name of the new PDF beside the button that saves it. The files the pages come from are never written to.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, EmptyPanel, Field, fileNameProblem, formatShortcut, IconButton, peerShape, platformKind, ProgressLine, SvgIcon } from "@mini/kit";
import { MoreMenu } from "../MoreMenu";
import { parentPath, requireLeafName } from "../policy";
import { AddPicker, type Where } from "./AddPicker";
import { type Part, Stopped, type BuildWatch } from "./build";
import { namesIn } from "./disk";
import { asPages, back, begin, fileNameOf, forth, type Ids, insertAt, kept, linksWords, lostWords, MOST_PAGES, moveToGap, nudge, numbers, offeredName, type Page, pagesWord, sameOrder, setOut, step, type Steps, turnPages } from "./model";
import { PageTile } from "./PageTile";
import { thumbKey } from "./thumbs";
import { reasonOf, type Source, useSources, type NotIn } from "./useSources";
import { useTileDrag } from "./useTileDrag";
import "./pages.css";

export interface SaveAsk { folder: string; name: string; parts: Part[]; /** Only some of the pages: the sheet stays open, for the next part. */ stay: boolean }
export interface Saved { path: string; links: number }

const drawn = (inner: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
// The kit's round arrows mean Undo and Redo here, so a turn shows the page that turns.
const TURN_RIGHT = drawn('<rect x="9" y="11" width="12" height="10" rx="1.5"/><path d="M3 15V9.5A4.5 4.5 0 0 1 7.5 5H13"/><path d="m10.5 2 3 3-3 3"/>');
const TURN_LEFT = drawn('<rect x="3" y="11" width="12" height="10" rx="1.5"/><path d="M21 15V9.5A4.5 4.5 0 0 0 16.5 5H11"/><path d="m13.5 2-3 3 3 3"/>');
const LARGER = drawn('<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.5-4.5M11 8v6M8 11h6"/>');
const NONE: Ids = new Set();
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const tileId = (id: string) => `pp-${id}`;

export function PagesSheet({ paths, left, onSave, onUndo, onClose }: {
  paths: readonly string[];
  /** Names of what was picked and is neither a PDF nor a picture. */
  left: readonly string[];
  /** Makes the PDF and writes it. Throws words, or `Stopped`. */
  onSave: (ask: SaveAsk, watch: BuildWatch) => Promise<Saved>;
  /** Takes the PDF that was just saved back, to Trash. */
  onUndo: () => void;
  onClose: () => void;
}) {
  const sources = useSources(), joining = paths.length > 1, folder = parentPath(paths[0] ?? "");
  const [steps, setSteps] = useState<Steps>(), [first, setFirst] = useState<Page[]>([]);
  const [chosen, setChosen] = useState<Ids>(NONE), [cursor, setCursor] = useState<string>();
  const [failed, setFailed] = useState<NotIn[]>([]), [names, setNames] = useState<string[]>([]);
  const [typed, setTyped] = useState<string>(), [only, setOnly] = useState(false);
  const [adding, setAdding] = useState(false), [large, setLarge] = useState(false), [parted, setParted] = useState(false), [leaving, setLeaving] = useState(false);
  const [work, setWork] = useState<{ share: number; writing: boolean; stopping?: true }>();
  const [trouble, setTrouble] = useState(""), [said, setSaid] = useState(""), [made, setMade] = useState<Saved & { pages: number }>(), [hushed, setHushed] = useState(false);
  const live = useRef(true), stop = useRef(false), anchor = useRef<string>(), tag = useRef(0);
  const scroller = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null), line = useRef<HTMLDivElement>(null), hand = useRef<HTMLDivElement>(null);

  const readNames = () => namesIn(folder).then((all) => { if (live.current) setNames(all); }, () => {});
  useEffect(() => {
    live.current = true;
    void readNames();
    void sources.open(paths).then(({ added, failed: not }) => {
      if (!live.current) return;
      const pages: Page[] = [];
      for (const source of added) if (pages.length + source.pages <= MOST_PAGES) pages.push(...asPages(source, `${tag.current++}`)); else not.push({ path: source.path, name: source.name, why: `It has ${pagesWord(source.pages)}. Files can arrange ${MOST_PAGES.toLocaleString("en-US")} at once.` });
      setFailed(not); setFirst(pages); setSteps(begin(pages)); setCursor(pages[0]?.id);
      setSaid(`${pagesWord(pages.length)} open`);
    });
    return () => { live.current = false; stop.current = true; };
  }, []);
  useEffect(() => { if (steps?.now.length && !document.activeElement?.closest(".pp-list, .pp-foot, .pp-bar")) list.current?.focus({ preventScroll: true }); }, [!!steps]);

  const pages = steps?.now ?? [], all = useMemo(() => kept(pages), [pages]), number = useMemo(() => numbers(pages), [pages]);
  const picked = useMemo(() => pages.filter((page) => chosen.has(page.id)), [pages, chosen]), pickedIn = picked.filter((page) => !page.out);
  const used = useMemo(() => [...new Set(pages.map((page) => page.source))].flatMap((id) => sources.all.get(id) ?? []), [pages, sources.all.size]), several = used.length > 1;
  const changed = !!steps && !sameOrder(pages, first), still = !!work, busy = still || !!sources.reading;
  // What will be saved: all pages that are in, or only the chosen ones.
  const saving = only ? pickedIn : all, offered = useMemo(() => offeredName(saving, sources.all, only, names), [saving.map((page) => page.id).join(), only, names, sources.all.size]);
  const name = typed ?? offered;
  const wrong = (() => { if (typed === undefined) return undefined; if (!name.trim()) return "Enter a name."; try { return fileNameProblem(requireLeafName(fileNameOf(name)), platformKind()) || undefined; } catch (e) { return (e as Error).message; } })();
  useEffect(() => { if (only && !pickedIn.length) { setOnly(false); setTyped(undefined); } }, [only, pickedIn.length]);

  const act = (next: Page[], words: string) => { if (!steps || busy) return; setTrouble(""); setMade(undefined); setSteps(step(steps, next)); setSaid(words); };
  const travel = (by: typeof back, words: string) => { if (!steps || busy) return; setTrouble(""); setMade(undefined); const next = by(steps); if (next === steps) return; setSteps(next); setSaid(words); const there = new Set(next.now.map((page) => page.id)); setChosen((ids) => new Set([...ids].filter((id) => there.has(id)))); if (cursor && !there.has(cursor)) setCursor(next.now[0]?.id); };
  /** What a key or a button is for: the chosen pages, or the one the keys stand on. */
  const subject = (): Ids => chosen.size ? chosen : cursor ? new Set([cursor]) : NONE;
  const turn = (by: 90 | -90) => { const ids = subject(); if (ids.size) act(turnPages(pages, ids, by), `${ids.size === 1 ? "Turned" : `Turned ${pagesWord(ids.size)}`} ${by > 0 ? "right" : "left"}`); };
  const take = () => {
    const ids = subject(), those = pages.filter((page) => ids.has(page.id)), out = those.some((page) => !page.out);
    if (!those.length) return;
    const next = setOut(pages, ids, out), n = those.filter((page) => !!page.out !== out).length;
    act(next, `${out ? "Took out" : "Put back"} ${pagesWord(n)}. ${pagesWord(kept(next).length)} in the new PDF`);
  };
  const place = (next: Page[], ids: Ids) => { const at = numbers(next).get(next.find((page) => ids.has(page.id) && !page.out)?.id ?? ""); act(next, at ? `Moved. ${ids.size === 1 ? "Now" : "They start at"} page ${at}` : "Moved"); };
  const shift = (by: number) => { const ids = subject(); if (ids.size) place(nudge(pages, ids, by), ids); };
  const choose = (ids: Ids, at?: string) => { setChosen(ids); if (at !== undefined) setCursor(at); };
  const range = (to: string, keep: Ids = NONE) => {
    const a = pages.findIndex((page) => page.id === (anchor.current ?? cursor)), b = pages.findIndex((page) => page.id === to);
    if (b < 0) return;
    const from = a < 0 ? b : a;
    choose(new Set([...keep, ...pages.slice(Math.min(from, b), Math.max(from, b) + 1).map((page) => page.id)]), to);
  };
  const toggle = (id: string) => { const next = new Set(chosen); if (!next.delete(id)) next.add(id); anchor.current = id; choose(next, id); };

  const drag = useTileDrag({
    scroller, list, line, hand,
    held: (id) => { if (chosen.has(id)) return chosen; const one = new Set([id]); anchor.current = id; choose(one, id); return one; },
    onDrop: (ids, gap) => place(moveToGap(pages, ids, gap), ids),
  });
  const pressed = (event: MouseEvent) => {
    const id = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-page]")?.dataset.page : undefined;
    if (drag.justDropped() || still) return;
    if (!id) { if (event.target === list.current || event.target === scroller.current) choose(NONE); return; }
    const tick = event.target instanceof Element && !!event.target.closest("[data-tick]"), finger = (event as PointerEvent).pointerType === "touch";
    if (event.shiftKey) range(id, event.metaKey || event.ctrlKey ? chosen : NONE);
    else if (event.metaKey || event.ctrlKey || tick || finger) toggle(id);
    else { anchor.current = id; choose(chosen.size === 1 && chosen.has(id) ? NONE : new Set([id]), id); }
    list.current?.focus({ preventScroll: true });
  };
  /** How many pages stand side by side now. */
  const across = () => { const tiles = [...list.current?.children ?? []] as HTMLElement[], top = tiles[0]?.offsetTop; const n = tiles.findIndex((tile) => tile.offsetTop !== top); return n > 0 ? n : Math.max(1, tiles.length); };
  const keys = (event: KeyboardEvent) => {
    if (event.isComposing || still) return;
    const mod = event.metaKey || event.ctrlKey, key = event.key, at = Math.max(0, pages.findIndex((page) => page.id === cursor)), rtl = !!list.current && getComputedStyle(list.current).direction === "rtl";
    const by = key === "ArrowRight" ? rtl ? -1 : 1 : key === "ArrowLeft" ? rtl ? 1 : -1 : key === "ArrowDown" ? across() : key === "ArrowUp" ? -across() : undefined;
    const done = () => { event.preventDefault(); event.stopPropagation(); };
    if (key === "Escape" && chosen.size) { done(); choose(NONE); return; }
    if (event.altKey && !mod && by !== undefined) { done(); shift(by); return; }
    if (event.altKey) return;
    if (mod && key.toLowerCase() === "a" && !event.shiftKey) { done(); choose(new Set(pages.map((page) => page.id))); return; }
    if (mod) return;
    const to = by !== undefined ? Math.max(0, Math.min(pages.length - 1, at + by)) : key === "Home" ? 0 : key === "End" ? pages.length - 1 : undefined, next = to === undefined ? undefined : pages[to];
    if (next) {
      done();
      if (event.shiftKey) { anchor.current ??= cursor; range(next.id); } else { anchor.current = next.id; setCursor(next.id); }
      return;
    }
    if (key === " " && cursor) { done(); if (event.shiftKey) range(cursor); else if (!event.repeat) toggle(cursor); }
    else if (key === "Delete" || key === "Backspace") { done(); if (!event.repeat) take(); }
    else if (!event.shiftKey && key.toLowerCase() === "r") { done(); turn(90); }
    else if (!event.shiftKey && key.toLowerCase() === "l") { done(); turn(-90); }
  };
  // The page the keys stand on is in sight, also after it went somewhere else.
  useLayoutEffect(() => { if (cursor) document.getElementById(tileId(cursor))?.scrollIntoView?.({ block: "nearest" }); }, [cursor, pages, large]);

  const latest = useRef(travel);
  latest.current = travel;
  useEffect(() => {
    // Ahead of Files' own Undo, which shares these keys. In the name, they are the name's.
    const key = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.isComposing || (event.target instanceof HTMLInputElement && event.target.type === "text")) return;
      const k = event.key.toLowerCase(), by = k === "z" ? event.shiftKey ? forth : back : k === "y" && !event.shiftKey ? forth : undefined;
      if (!by) return;
      event.preventDefault(); event.stopPropagation();
      latest.current(by, by === back ? "Undone" : "Done again");
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const addPages = async (files: string[], where: Where) => {
    setAdding(false); setTrouble("");
    const { added, failed: not } = await sources.open(files);
    if (!live.current || !steps) return;
    const more = added.flatMap((source) => asPages(source, `${tag.current++}`));
    setFailed(not); setHushed(false);
    if (more.length + pages.length > MOST_PAGES) { setTrouble(`That would be ${pagesWord(more.length + pages.length)}. Files can arrange ${MOST_PAGES.toLocaleString("en-US")} at once.`); return; }
    if (more.length) {
      const last = pages.reduce((found, page, i) => (chosen.size ? chosen.has(page.id) : page.id === cursor) ? i : found, -1), gap = where === "start" ? 0 : where === "after" && last >= 0 ? last + 1 : pages.length;
      setSteps(step(steps, insertAt(pages, gap, more))); setMade(undefined);
      // They come in chosen, so that they can be moved, turned or taken out at once.
      anchor.current = more[0]?.id;
      choose(new Set(more.map((page) => page.id)), more[0]?.id);
      setSaid(`Added ${pagesWord(more.length)}`);
    }
    list.current?.focus({ preventScroll: true });
  };

  const save = async () => {
    if (busy || !saving.length || wrong || leaving) return;
    setTrouble(""); setMade(undefined); setLeaving(false); stop.current = false;
    setWork({ share: 0, writing: false });
    const go = () => live.current && !stop.current;
    try {
      const parts = saving.flatMap((page) => { const source = sources.all.get(page.source); return source ? [{ from: source.opened, at: page.at, turn: page.turn }] : []; });
      const out = await onSave({ folder, name: fileNameOf(name), parts, stay: only }, { go, progress: (share) => { if (go()) setWork({ share, writing: share >= .5 }); } });
      if (!live.current || !only) return;
      setMade({ ...out, pages: saving.length }); setParted(true); setOnly(false); setTyped(undefined);
      void readNames();
      list.current?.focus({ preventScroll: true });
    } catch (error) {
      if (!live.current) return;
      if (error instanceof Stopped) setSaid("Stopped. Nothing was saved."); else setTrouble(`Nothing was saved. ${reasonOf(error)}`);
    } finally { if (live.current) setWork(undefined); }
  };
  const halt = () => { stop.current = true; setWork((was) => was && { ...was, stopping: true }); };
    const leave = () => { if (work) { halt(); return; } if (leaving) setLeaving(false); else if (only) { setOnly(false); setTyped(undefined); } else if (changed) setLeaving(true); else onClose(); };
  // The dialog keeps the first answer to Escape it was given, so that one asks for the newest.
  const leaveNow = useRef(leave);
  leaveNow.current = leave;
  const [close] = useState(() => () => leaveNow.current());
  // The first Escape on the pages lets go of the chosen ones, the next one leaves.
  const holds = useRef(false);
  holds.current = chosen.size > 0 && !still;
  const [free] = useState(() => () => !(holds.current && document.activeElement === list.current));

  const facts = lostWords([...new Set(saving.map((page) => page.source))].flatMap((id) => { const source = sources.all.get(id); return source?.opened.kind === "pdf" ? [{ name: source.name, facts: source.opened.facts }] : []; }));
  const other = left.length ? `${left.length === 1 ? `${left[0]} is` : `${left.length} picked items are`} not in here, because only PDFs and pictures can be joined.` : "";
  const problem = failed.length === 1 ? `${failed[0]?.name} is not in here. ${failed[0]?.why}` : failed.length ? `${failed.length} files are not in here. ${failed.slice(0, 3).map((one) => `${one.name}: ${one.why}`).join(" ")}` : "", notIn = [problem, other].filter(Boolean).join(" ");
  const title = joining ? "Join into one PDF" : "Arrange pages", out = pages.length - all.length;
  const notice: ComponentChildren = trouble ? <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setTrouble("")}>{trouble}</Banner>
    : made ? <Banner tone="ok" dismissLabel="Dismiss message" onDismiss={() => setMade(undefined)} action={<Button size="sm" onClick={() => { setMade(undefined); onUndo(); setSaid(`${leaf(made.path)} moved to Trash`); setTimeout(() => void readNames(), 600); list.current?.focus({ preventScroll: true }); }}>Undo</Button>}>{`Saved ${leaf(made.path)}, ${pagesWord(made.pages)}.${linksWords(made.links)}`}</Banner>
      : notIn && !hushed ? <Banner tone="warn" dismissLabel="Dismiss message" onDismiss={() => setHushed(true)}>{notIn}</Banner>
        : facts.warn[0] ? <Banner tone="warn">{facts.warn.join(" ")}</Banner> : null;

  if (!steps) {
    const at = sources.reading;
    return <Dialog class="pp-dialog" title={title} sub={joining ? `${paths.length} files` : leaf(paths[0] ?? "")} width={1160} onClose={close} canEscape={free} footer={<Button onClick={onClose}>Cancel</Button>}>
      <EmptyPanel fill kind="loading" title={at ? `Opening ${at.name}` : "Opening"} body={at && (at.of > 1 ? `File ${at.at + 1} of ${at.of}` : at.share > 0 && at.share < 1 ? `${Math.round(at.share * 100)}%` : undefined)} />
    </Dialog>;
  }
  if (!pages.length) return <Dialog class="pp-dialog" title={title} sub={joining ? `${paths.length} files` : leaf(paths[0] ?? "")} width={1160} onClose={close} canEscape={free} footer={<Button onClick={onClose}>Close</Button>}>
    <EmptyPanel fill announce focusAction icon="doc" title={joining ? "None of these files can be used" : "The pages of this PDF can't be used"} body={failed.length > 1 ? notIn : failed[0]?.why} />
  </Dialog>;

  const last = picked.at(-1) ?? pages.find((page) => page.id === cursor), lastNumber = last && number.get(last.id);
  const allOut = picked.length > 0 && !pickedIn.length, one = picked.length === 1;
  const bar = picked.length ? <>
    <strong class="num" title={one ? undefined : pagesWord(picked.length)}>{`${picked.length} chosen`}</strong>
    <IconSvgButton svg={TURN_LEFT} label="Turn left" keys="L" disabled={busy} onClick={() => turn(-90)} />
    <IconSvgButton svg={TURN_RIGHT} label="Turn right" keys="R" disabled={busy} onClick={() => turn(90)} />
    <Button size="sm" disabled={busy} title={formatShortcut("Delete")} onClick={take}>{allOut ? "Put back" : "Take out"}</Button>
    {!allOut && pickedIn.length < all.length && <Button size="sm" disabled={busy} pressed={only || undefined} onClick={() => { setTyped(undefined); setMade(undefined); setLeaving(false); setOnly(!only); }}>{one ? "Save this page as…" : "Save chosen pages as…"}</Button>}
    <MoreMenu label="More for chosen pages" menuLabel="Chosen pages" groups={[[
      { key: "start", label: "Move to the start", icon: "up", disabled: busy, onSelect: () => place(moveToGap(pages, chosen, 0), chosen) },
      { key: "end", label: "Move to the end", icon: "down", disabled: busy, onSelect: () => place(moveToGap(pages, chosen, pages.length), chosen) },
    ], [
      { key: "back", label: "Move one place back", icon: "left", shortcut: formatShortcut("Alt+ArrowLeft"), disabled: busy, onSelect: () => shift(-1) },
      { key: "on", label: "Move one place on", icon: "right", shortcut: formatShortcut("Alt+ArrowRight"), disabled: busy, onSelect: () => shift(1) },
    ], [
      { key: "all", label: "Choose all pages", shortcut: formatShortcut("Mod+A"), onSelect: () => choose(new Set(pages.map((page) => page.id))) },
      { key: "rest", label: "Choose the other pages", disabled: picked.length === pages.length, onSelect: () => choose(new Set(pages.filter((page) => !chosen.has(page.id)).map((page) => page.id))) },
    ]]} />
    <IconButton icon="x" label="Let go of chosen pages" onClick={() => { choose(NONE); list.current?.focus({ preventScroll: true }); }} />
  </> : <span class="pp-tip">{pages.length > 1 ? "Press a page to choose it. Drag pages to move them." : "Press the page to turn it or take it out."}</span>;

  const foot = work ? <div class="pp-making"><span>{work.stopping ? "Stopping…" : work.writing ? "Saving the PDF…" : "Putting the pages together…"}</span><Button disabled={work.stopping} onClick={halt}>Stop</Button><ProgressLine value={work.share} label="Saving the PDF" color="var(--ink2)" /></div>
    : leaving ? <div class="pp-leave"><p role="alert">Leave without saving? {several ? "The files stay" : `${leaf(paths[0] ?? "")} stays`} as {several ? "they are" : "it is"}.</p><span><Button onClick={() => setLeaving(false)}>Keep arranging</Button><Button kind="danger" onClick={onClose}>Leave without saving</Button></span></div>
      : <div class="pp-foot">
        <Field label={only ? `Name for the ${pickedIn.length === 1 ? "page" : `${pagesWord(pickedIn.length)}`} you chose` : "Name of the new PDF"} value={name} onInput={setTyped} onEnter={() => { if (only || changed || joining) void save(); }} error={wrong} trailing={<span class="pp-ending" aria-hidden="true">.pdf</span>} />
        <span class="pp-buttons"><Button onClick={leave}>{only ? "Back to all pages" : parted && !changed ? "Done" : "Cancel"}</Button>
          <Button kind="primary" disabled={busy || !!wrong || !saving.length || (!only && !changed && !joining)} title={!only && !changed && !joining ? "Change something first: the new PDF would be the same." : undefined} onClick={() => void save()}>{only ? `Save ${pickedIn.length === 1 ? "this page" : pagesWord(pickedIn.length)}` : "Save as a new PDF"}</Button></span>
      </div>;

  return <Dialog class="pp-dialog" title={title} sub={<span class="pp-sub"><span class="num">{pagesWord(all.length)}{out ? `, ${out} taken out` : ""}</span>{!several && <bdi>{used[0]?.name}</bdi>}</span>} width={1160} first=".pp-list" onClose={close} canEscape={free} footer={foot}>
    <div class="pp">
      {several && <div class="pp-files" role="group" aria-label="Where the pages come from">{used.map((source) => {
        const mine = pages.filter((page) => page.source === source.id);
        return <button key={source.id} type="button" class="pp-file" title={`Choose the ${mine.length === 1 ? "page" : "pages"} of ${source.name}`} onClick={() => { anchor.current = mine[0]?.id; choose(new Set(mine.map((page) => page.id)), mine[0]?.id); }}><i style={{ color: `var(--peer-${source.hue % 8})` }} aria-hidden="true">{peerShape(source.hue)}</i><bdi>{source.name}</bdi><span class="num">{mine.length}</span></button>;
      })}</div>}
      <div class="pp-head">
        <div class="pp-bar" role="group" aria-label={picked.length ? "Chosen pages" : undefined}>{bar}</div>
        <div class="pp-tools">
          <Button size="sm" icon="plus" disabled={busy} haspopup="dialog" onClick={() => setAdding(true)}>{sources.reading ? "Opening…" : "Add pages…"}</Button>
          <button type="button" class="ib mini-ib" aria-label="Larger pages" title="Larger pages" aria-pressed={large} data-active={large ? "1" : undefined} onClick={() => setLarge(!large)}><SvgIcon svg={LARGER} size={16} /></button>
          <IconButton icon="rotate-left" label="Undo" shortcut={formatShortcut("Mod+Z")} disabled={busy || !steps.past.length} onClick={() => travel(back, "Undone")} />
          <IconButton icon="rotate-right" label="Redo" shortcut={formatShortcut("Mod+Shift+Z")} disabled={busy || !steps.next.length} onClick={() => travel(forth, "Done again")} />
        </div>
      </div>
      {notice && <div class="pp-notice">{notice}</div>}
      <div ref={scroller} class="pp-scroll" onClick={pressed}>
        <ul ref={list} class="pp-list" role="listbox" aria-multiselectable="true" aria-label="Pages, in order" aria-activedescendant={cursor ? tileId(cursor) : undefined} tabIndex={0} data-many={pages.length > 60 ? "" : undefined} data-large={large ? "" : undefined} data-still={still ? "" : undefined} data-only={only ? "" : undefined}
          aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Delete L R" onKeyDown={keys}
          onPointerDown={(event) => { const id = event.target instanceof Element && !event.target.closest("[data-tick]") ? event.target.closest<HTMLElement>("[data-page]")?.dataset.page : undefined; if (id && !busy && pages.length > 1 && !event.shiftKey && !event.metaKey && !event.ctrlKey) drag.down(event, id); }}>
          {pages.map((page, i) => {
            const source = sources.all.get(page.source) as Source, shape = source?.shapes[page.at], at = number.get(page.id);
            if (!shape) return null;
            const own = source.kind === "picture" ? "picture" : `p. ${page.at + 1}`;
            return <PageTile key={page.id} id={tileId(page.id)} page={page} shape={shape} index={i} total={all.length} thumbs={sources.thumbs} thumbKey={thumbKey(source.id, page.at, source.kind)} number={at} chosen={chosen.has(page.id)} cursor={cursor === page.id} still={still}
              from={several ? { name: source.name, hue: source.hue, page: own } : undefined} was={several || at === page.at + 1 ? undefined : `was ${page.at + 1}`} />;
          })}
        </ul>
        <div ref={line} class="pp-line" hidden aria-hidden="true" />
        <div ref={hand} class="pp-hand" hidden aria-hidden="true" />
      </div>
      <p class="pp-hint">{[several ? "The new PDF is saved in the folder of the first file. The files stay as they are." : `The new PDF is saved beside ${used[0]?.name ?? "it"}, which stays as it is.`, ...facts.quiet, "Pages are only drawn simply here; the new PDF has them as they really look."].join(" ")}</p>
    </div>
    <div class="sr-only" role="status">{said}</div>
    {adding && <AddPicker start={folder} after={lastNumber ? `page ${lastNumber}` : undefined} onAdd={(files, where) => void addPages(files, where)} onClose={() => setAdding(false)} />}
  </Dialog>;
}

function IconSvgButton({ svg, label, keys, disabled, onClick }: { svg: string; label: string; keys: string; disabled: boolean; onClick: () => void }) {
  return <button type="button" class="ib mini-ib" aria-label={label} title={`${label} (${keys})`} aria-keyshortcuts={keys} disabled={disabled} onClick={onClick}><SvgIcon svg={svg} size={16} /></button>;
}
