// "Cut out a figure" (Labs, `labsCutOut`): the tool and the tray. A key or a row in More turns the scissors on over the drawn pages;
// one press on a figure, or a drag, lifts a piece off as a slip of paper that lands at the foot of the view, still knowing its page.
// From the slip it goes where the person sends it (sends.ts). The slips are held in memory while the PDF is open and nowhere else.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, reducedMotion, Spinner } from "@mini/kit";
import { CUT_OUT } from "../keys";
import { useActionsHere } from "../neighbours/client";
import type { DocState, ReaderSession } from "../session";
import type { RenderQueue } from "../view/renderQueue";
import { copyName, saveCopy } from "../view/save";
import { drawn, middle, moved, pulled, undrawn, type Box } from "./box";
import { CutPage, Scissors, type CutTool, type Frame } from "./CutPage";
import { cutPicture } from "./picture";
import type { CutApi } from "./seam";
import { copyPicture, FILES_PICTURE, fromLine, keepInput, keepPicture, keepProblem, MAX_CAPTION, noFolder, noteView, pictureName, type Cut, type CutDoc } from "./sends";
import "./cutout.css";

export const MOST = 8;
/** How long the place a piece was lifted from stays marked. */
const GONE_MS = 1800;
/** How far an arrow key moves the line, in px. */
const STEP = 4;
const WANTED = [FILES_PICTURE];
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

type Shown = Cut & { url: string; from: DOMRect | null; /** The workspace whose Pictures folder has it. */ keptIn?: string };
export interface CutOutProps {
  session: ReaderSession; s: DocState; view: "page" | "reflow"; labels: readonly string[] | null; queue: RenderQueue;
  /** Where the PDF is from on the web, when Mini knows. */
  web?: string;
  root: { current: HTMLElement | null }; stage: { current: HTMLElement | null };
  /** Something else has the pages or the whole view: a presentation, a form being filled in, a dialog. */
  off: boolean;
  say(text: string): void;
  refocus(): void;
  onApi(api: CutApi | null): void;
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const workspaceNow = (): string => { try { return mini.context?.workspace ?? ""; } catch { return ""; } };

export function CutOut(p: CutOutProps) {
  const { session, s } = p, { doc } = session, can = s.status === "ready" && !!doc && p.view === "page" && !p.off;
  const [on, setOn] = useState(false);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [gone, setGone] = useState<CutTool["gone"]>(null);
  const [cuts, setCuts] = useState<Shown[]>([]);
  const [front, setFront] = useState("");
  const [cutting, setCutting] = useState(false);
  const [doing, setDoing] = useState("");
  const [note, setNote] = useState<{ text: string; problem?: true } | null>(null);
  const here = useActionsHere(on || cutting || cuts.length > 0, WANTED), files = here.has(FILES_PICTURE);
  const bar = useRef<HTMLElement>(null), slip = useRef<HTMLDivElement>(null), [fingers] = useState(() => new Map<number, { x: number; y: number }>());
  const [ending] = useState(() => new AbortController()), made = useRef(0), held = useRef(cuts);
  held.current = cuts;
  const now = useRef({ p, on, frame, can, cutting });
  now.current = { p, on, frame, can, cutting };
  const active = on && can;

  useEffect(() => () => { ending.abort(); for (const c of held.current) URL.revokeObjectURL(c.url); }, []);
  useEffect(() => { if (on && !can) { setOn(false); setFrame(null); } }, [on, can]);
  useEffect(() => { if (!gone) return; const t = setTimeout(() => setGone(null), GONE_MS); return () => clearTimeout(t); }, [gone]);

  const labelOf = (n: number) => p.labels?.[n - 1] || String(n);
  const about = (): CutDoc => {
    const st = session.state, path = st.path && session.inThisWorkspace() ? st.path : "";
    return { title: st.title || st.name, path, ...(path && p.web ? { web: p.web } : {}) };
  };
  const pageEl = (n: number) => p.stage.current?.querySelector<HTMLElement>(`.page[data-page="${n}"]`) ?? null;

  const start = useCallback(() => {
    const { p, can, cutting } = now.current;
    if (!can || cutting) return;
    if (held.current.length >= MOST) { const text = `The tray holds ${MOST} pieces. Remove one to cut out another.`; setNote({ text, problem: true }); p.say(text); return; }
    fingers.clear();
    setNote(null); setGone(null); setFrame(null); setOn(true);
    p.say("Cut out a figure. Press a figure, or drag around what you want. Tab goes from one figure to the next, and Escape leaves.");
  }, []);
  const leave = useCallback(() => { setOn(false); setFrame(null); now.current.p.refocus(); }, []);

  const take = useCallback((piece: Frame) => {
    const { p, cutting } = now.current, { session } = p, st = session.state, pdf = session.doc;
    if (!pdf || cutting) return;
    const el = pageEl(piece.page)?.getBoundingClientRect(), at = drawn(piece.box, st.rotation), label = labelOf(piece.page);
    const from = el?.width ? new DOMRect(el.left + at.x * el.width, el.top + at.y * el.height, at.w * el.width, at.h * el.height) : null;
    setOn(false); setFrame(null); setNote(null); setCutting(true);
    setGone({ page: piece.page, box: piece.box });
    p.refocus(); // until the slip is there to take it
    cutPicture(p.queue, pdf, piece.page, piece.box, st.rotation, ending.signal).then((picture) => {
      if (ending.signal.aborted) return;
      const id = `c${++made.current}`, url = URL.createObjectURL(new Blob([picture.bytes], { type: "image/png" }));
      setCutting(false);
      setCuts((all) => [...all, { id, page: piece.page, label, box: piece.box, found: piece.caption, caption: piece.caption || fromLine(st.title || st.name, label), picture, url, from }]);
      setFront(id);
      now.current.p.say(`Cut out from page ${label}.`);
    }, (e) => {
      if (ending.signal.aborted) return;
      console.warn("reader: a piece could not be cut out", e);
      setCutting(false);
      setNote({ text: "This piece could not be cut out. Try again, or draw a smaller frame.", problem: true });
    });
  }, []);

  /** Without a pointer: a frame in the middle of what shows of the page. */
  const placeFrame = () => {
    const n = s.page, page = pageEl(n)?.getBoundingClientRect(), pane = p.stage.current?.getBoundingClientRect();
    let seen: Box = { x: 0, y: 0, w: 1, h: 1 };
    if (page?.width && page.height && pane) {
      const x = Math.max(0, (pane.left - page.left) / page.width), y = Math.max(0, (pane.top - page.top) / page.height);
      const w = Math.min(1, (pane.right - page.left) / page.width) - x, h = Math.min(1, (pane.bottom - page.top) / page.height) - y;
      if (w > 0.05 && h > 0.05) seen = { x, y, w, h };
    }
    setFrame({ page: n, box: undrawn(middle(seen), s.rotation), caption: "", keyed: true });
  };
  const nudge = (f: Frame, [x, y]: readonly [number, number], resize: boolean) => {
    const r = pageEl(f.page)?.getBoundingClientRect(), w = r?.width || 600, h = r?.height || 800, turn = session.state.rotation, box = drawn(f.box, turn);
    const dx = (x * STEP) / w, dy = (y * STEP) / h;
    setFrame({ ...f, box: undrawn(resize ? pulled(box, { x: x ? 1 : 0, y: y ? 1 : 0 }, dx, dy, { w: 12 / w, h: 12 / h }) : moved(box, dx, dy), turn) });
  };

  // Heard before the Reader's own keys, which would turn the page or close something else.
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const mine = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (CUT_OUT.keys.includes(e.key) && !e.repeat && can && !isTyping(e.target) && !p.root.current?.querySelector('[role="dialog"], [role="menu"]')) { mine(); if (active) leave(); else start(); return; }
    if (!active) return;
    if (e.key === "Escape") { mine(); if (frame) { setFrame(null); p.refocus(); } else leave(); return; }
    if (isTyping(e.target)) return;
    const arrow = ARROWS[e.key];
    if (arrow && frame) { mine(); nudge(frame, arrow, e.shiftKey); return; }
    if (e.key === "Enter" && frame && !(e.target as HTMLElement).closest?.("button")) { mine(); take(frame); return; }
    if (e.key !== "Tab") return;
    // From one figure to the next in the order of the pages, then the tool's own buttons, and round.
    const ring = [...(p.stage.current?.querySelectorAll<HTMLElement>(".cut-sheet button") ?? []), ...(bar.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const i = ring.indexOf(document.activeElement as HTMLElement), next = ring[e.shiftKey ? (i <= 0 ? ring.length - 1 : i - 1) : (i + 1) % ring.length];
    if (next) { mine(); next.focus(); next.scrollIntoView?.({ block: "nearest" }); }
  };
  const heard = useRef(onKey);
  heard.current = onKey;
  useEffect(() => {
    const key = (e: KeyboardEvent) => heard.current(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  // ---- what the pages are given
  const tool = useMemo<CutTool | null>(() => (doc && (active || gone) ? { on: active, doc, rotation: s.rotation, frame, gone, fingers, setFrame, take } : null), [doc, active, gone, s.rotation, frame]);
  const { labels } = p;
  const api = useMemo<CutApi>(() => ({ row: can && !active ? { label: "Cut out a figure", run: start } : null, over: tool && ((d) => <CutPage key={`cut-${d.page}`} tool={tool} page={d} label={labels?.[d.page - 1] || String(d.page)} />) }), [can, active, tool, labels]);
  useEffect(() => { p.onApi(api); }, [api]);
  useEffect(() => () => p.onApi(null), []);

  // ---- the tray
  const shown = cuts.find((c) => c.id === front) ?? cuts.at(-1);
  const [landed] = useState(() => new Set<string>());
  const toSlip = () => slip.current?.querySelector<HTMLElement>(".cut-acts button")?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    const el = slip.current, pic = el?.querySelector<HTMLElement>(".cut-pic"), last = cuts.at(-1);
    if (!el || !pic || !last || shown !== last || landed.has(last.id)) return;
    landed.add(last.id);
    // The keyboard goes with the piece, unless the person has gone on to something else meanwhile.
    if (document.activeElement === document.body || document.activeElement === p.stage.current) toSlip();
    const to = pic.getBoundingClientRect(), { from } = last;
    if (!from || !to.width || !to.height || reducedMotion() || typeof pic.animate !== "function") return;
    // One short move: from where it was on the page to where it lies now.
    const x = from.left + from.width / 2 - (to.left + to.width / 2), y = from.top + from.height / 2 - (to.top + to.height / 2);
    const time = Number.parseFloat(getComputedStyle(el).getPropertyValue("--dur-slow")) || 0;
    pic.animate([{ transform: `translate(${x}px, ${y}px) scale(${from.width / to.width})` }, { transform: "none" }], { duration: time * 1.5, easing: getComputedStyle(el).getPropertyValue("--ease") || "ease-out" });
  }, [cuts, shown]);

  const change = (id: string, to: Partial<Shown>) => setCuts((all) => all.map((c) => (c.id === id ? { ...c, ...to } : c)));
  const drop = (c: Shown) => {
    URL.revokeObjectURL(c.url);
    const i = cuts.indexOf(c), next = cuts[i + 1] ?? cuts[i - 1];
    setCuts((all) => all.filter((o) => o !== c && o.id !== c.id)); setNote(null);
    setFront(next?.id ?? "");
    if (next) requestAnimationFrame(toSlip); else p.refocus();
  };
  /** One thing at a time; what it says comes when it is done. */
  const act = async (name: string, run: () => Promise<{ text: string; problem?: true } | null>) => {
    if (doing) return;
    setDoing(name); setNote(null);
    let after: Awaited<ReturnType<typeof run>> = null;
    try { after = await run(); } catch (e) { after = { text: keepProblem(e), problem: true }; }
    if (ending.signal.aborted) return;
    setDoing(""); setNote(after);
  };
  const keep = async (c: Shown): Promise<Cut> => {
    const keptIn = workspaceNow();
    if (c.kept && c.keptIn === keptIn) return c;
    const kept = await keepPicture(keepInput(c, about()));
    if (!ending.signal.aborted) change(c.id, { kept, keptIn });
    return { ...c, kept };
  };
  const toNotes = (which: readonly Shown[]) => act("notes", async () => {
    const from = workspaceNow(), done: Cut[] = [];
    for (const c of which) done.push(await keep(c));
    if (ending.signal.aborted) return null;
    const where = which.length === 1 ? "The picture is" : "The pictures are";
    if (workspaceNow() !== from) return { text: `${where} in the Pictures folder of the workspace you left. Notes was not opened.`, problem: true };
    const target = noteView(done, about());
    try { if (target) mini.ui.openView(target); } catch { return { text: `Notes could not be opened. Check that Notes is installed. ${where} in your Pictures folder.`, problem: true }; }
    return { text: `${where} in your Pictures folder. Press Save in Notes to keep the note.` };
  });
  const save = (c: Shown) => act("save", async () => {
    const download = () => {
      const name = copyName(pictureName(c, about())).replace(/\.pdf$/i, ".png");
      return saveCopy(c.picture.bytes, name, "image/png") ? { text: `Saving ${name}` } : { text: "The picture could not be saved here. Try Copy instead.", problem: true as const };
    };
    if (!files) return download();
    try { return { text: `Saved as ${(await keep(c)).kept}` }; } catch (e) { if (noFolder(e)) return download(); throw e; }
  });
  const copy = (c: Shown) => act("copy", async () => (await copyPicture(c.picture) ? { text: "Picture copied" } : { text: "The picture could not be copied here. Try Save picture instead.", problem: true }));

  if (active) return (
    <section ref={bar} class="cut-bar" data-mini-region="cut-out" data-mini-region-label="Cut out a figure" aria-label="Cut out a figure">
      <Scissors size={16} />
      <p>{frame ? "Drag the line to fit, or use the arrow keys." : "Press a figure, or drag around what you want."}</p>
      {!frame && <Button size="sm" onClick={placeFrame}>Place a frame</Button>}
      <Button size="sm" kind="ghost" onClick={leave}>Cancel</Button>
    </section>
  );
  if (p.off || (!shown && !cutting && !note)) return null;
  return (
    <section class="cut-tray" data-mini-region="cut-out" data-mini-region-label="Pieces cut out" aria-label="Pieces cut out">
      {cuts.length > 1 && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset would be a form's
        <div class="cut-pile" role="group" aria-label="Pieces">
          {cuts.map((c) => <button key={c.id} type="button" class="cut-thumb" aria-pressed={c === shown} aria-label={c.caption || `Page ${c.label}`} title={c.caption} onClick={() => { setFront(c.id); setNote(null); }}><img src={c.url} alt="" /></button>)}
        </div>
      )}
      <div ref={slip} class="cut-slip">
        {cutting && <p class="cut-busy" role="status"><Spinner size={12} />Cutting it out…</p>}
        {!cutting && shown && <>
          <img key={shown.id} class="cut-pic" src={shown.url} alt={`The piece cut from page ${shown.label}`} width={shown.picture.w} height={shown.picture.h} />
          <input class="inp cut-caption" aria-label="Caption" value={shown.caption} maxLength={MAX_CAPTION} spellcheck={false} onInput={(e) => change(shown.id, { caption: e.currentTarget.value })}
            onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); p.refocus(); } }} />
          <button type="button" class="tool plain cut-drop" aria-label="Remove this piece" title="Remove this piece" onClick={() => drop(shown)}><Icon name="x" size={12} /></button>
          <div class="cut-acts">
            {files && <Button size="sm" icon="note" title="Keeps the picture in your Pictures folder, then opens Save to Notes" onClick={() => void toNotes([shown])}>Notes</Button>}
            {files && cuts.length > 1 && <Button size="sm" icon="note" title="Keeps the pictures in your Pictures folder, then opens Save to Notes with all of them" onClick={() => void toNotes(cuts)}>All {cuts.length} to Notes</Button>}
            <Button size="sm" icon="copy" onClick={() => void copy(shown)}>Copy</Button>
            <Button size="sm" icon="download" onClick={() => void save(shown)}>Save picture</Button>
            {cuts.length < MOST && can && <Button size="sm" kind="ghost" class="cut-again" onClick={start}><Scissors />Cut another</Button>}
          </div>
        </>}
        <p class="cut-said" role="status" data-problem={note?.problem ? "" : undefined}>{doing === "notes" ? "Keeping the picture…" : note?.text ?? ""}</p>
        {!cutting && !shown && note && <button type="button" class="tool plain cut-drop" aria-label="Dismiss" title="Dismiss" onClick={() => { setNote(null); p.refocus(); }}><Icon name="x" size={12} /></button>}
      </div>
    </section>
  );
}
