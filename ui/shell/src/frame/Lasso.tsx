// Lasso (docs/superpowers/specs/2026-11-26-lasso-design.md, part 2): the small card beside a selection an app reported: the
// person's shortcuts as icon + label rows, a text box, and the answer in place. Mounted once (App.tsx); state/lasso.ts does the work.
// It must never take focus from the app or collapse the selection by appearing, and a press on a row must not blur first.
// Living seams (labs): with the lab on, a text selection also lists "Quote into Notes on the right" for each pane across a seam
// from it that takes a quote (state/seamQuote.ts); only that press carries the selection, with its source, into that pane.
// "Add to People" shows only beside someone's contact details, while People is on (state/lassoPeople.ts).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, ListRow, Portal, Spinner, useOverlayHold, useOverlayReady, useExit } from "@mini/kit";
import { addSelection, addToLabel } from "../state/addTo";
import { visibleActions, type LassoContext } from "../state/lassoActions";
import {
  AGENT_APP, closeLasso, lassoImmediate, lassoPanelFocused, lassoPrefs, lassoRun, lassoSelection, placePanel, resetLassoRun, runLasso, type LassoSelection, type Side,
} from "../state/lasso";
import { BROWSER_APP, labSeams } from "../state/labs";
import { isAddPerson, peopleTakes } from "../state/lassoPeople";
import { quoteLabel, quoteTargetName, quoteTargets, runQuote, seamLayout } from "../state/seamQuote";
import { apps, openCore, openView, toast } from "../state/store";
import { askWhereFrom, WHERE_FROM_LABEL } from "../state/whereFrom";
import { focusOrigin, returnFocus } from "./focusReturn";
import { intentAsk } from "./IntentChooser";
import "./lasso.css";

/** After the last selection report, so dragging a selection does not flicker a panel. */
const APPEAR_MS = 250;
const IMAGE_TYPE = /^image\/(png|jpeg|webp|gif)$/;

export function Lasso() {
  const sel = lassoSelection.value;
  const on = lassoPrefs.value.enabled;
  // Keep page selection available to the command palette without snapshotting native pages mid-drag.
  const immediate = lassoImmediate.value;
  const [shownKey, setShownKey] = useState("");
  // What the person selected, not the report: the SDK repeats the same selection (keyup, mouseup) and that must not restart the wait.
  const key = on && sel && sel.app !== BROWSER_APP && !immediate
    ? `${sel.app}|${sel.item}|${sel.kind}|${sel.text}|${sel.image?.data.length ?? 0}` : "";
  useEffect(() => {
    setShownKey("");
    if (!key) return;
    const t = setTimeout(() => setShownKey(key), APPEAR_MS);
    return () => clearTimeout(t);
  }, [key]);
  // An app asked where to send something ("Send to…" on the same words): the chooser is what the person is on now. The card goes, and
  // one that opened the chooser itself waits out of sight for the answer.
  const choosing = !!intentAsk.value;
  useEffect(() => { if (choosing && lassoRun.peek().status === "idle") closeLasso(); }, [choosing]);
  if (!on || !sel || choosing || (!immediate && (!key || key !== shownKey))) return null;
  return <Portal><LassoPanel sel={sel} /></Portal>;
}

const chipText = (s: LassoSelection) => (s.kind === "image" ? "Image" : `Selected text · ${s.text.length.toLocaleString()} ${s.text.length === 1 ? "character" : "characters"}`);

function LassoPanel({ sel }: { sel: LassoSelection }) {
  const prefs = lassoPrefs.value;
  const run = lassoRun.value;
  const ctx: LassoContext = { kind: sel.kind, text: sel.text, app: sel.app, appName: sel.appName, url: sel.url, title: sel.title };
  const rows = visibleActions(prefs, ctx).filter((a) => !isAddPerson(a) || peopleTakes(apps.value, sel.app));
  const quotes = labSeams.value && sel.kind === "text" ? quoteTargets(sel.item, seamLayout.value) : [];
  // The app's own answer to "where does this come from", when it said it has one for these words: first, as it is about them alone.
  const own = sel.kind === "text" && sel.whereFrom && sel.item ? 1 : 0;
  // The note the person takes beside what they read, ahead of everything: the words are most likely for it.
  const note = sel.kind === "text" && sel.addTo && sel.item ? sel.addTo : null, first = note ? 1 : 0;
  const lead = first + own, count = lead + rows.length + quotes.length;
  const pick = (i: number) => {
    if (i < first) { void addSelection(); return; }
    if (i < lead) { void askWhereFrom(); return; }
    const a = rows[i - lead];
    if (a) void runLasso(a); else { const q = quotes[i - lead - rows.length]; if (q) void runQuote(q); }
  };
  const [active, setActive] = useState(0);
  const [typed, setTyped] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number; side: Side } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useOverlayHold("lasso"); // native pages are swapped for pictures while this is up, so the card sits above them
  const ready = useOverlayReady();
  const idle = run.status === "idle";

  // Beside the selection, measured after layout and again when the card or the window changes size.
  const { x, y, w, h } = sel.rect;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const place = () => setPos(placePanel({ x, y, w, h }, { w: el.offsetWidth, h: el.offsetHeight }, { w: window.innerWidth, h: window.innerHeight }));
    place();
    window.addEventListener("resize", place);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(el);
    return () => { window.removeEventListener("resize", place); ro?.disconnect(); };
  }, [x, y, w, h]);

  // An area chosen with the keyboard: the card takes the focus (it sits last on the page, so Tab hardly got to it) and gives it back.
  // The card itself, not its first row: an Enter still held down from choosing the area must not send the picture.
  useEffect(() => {
    if (!sel.byKeys) return;
    const from = focusOrigin();
    root.current?.focus({ preventScroll: true });
    return () => { if (root.current?.contains(document.activeElement)) returnFocus(from); };
  }, [sel.image]);

  // Escape closes. An outside press in the shell closes too, except while a run is going (the intent chooser is outside the card).
  // A press inside an app frame never reaches this document: the app's own selection collapsing closes the card instead.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeLasso(); };
    const onDown = (e: PointerEvent) => {
      if (lassoRun.peek().status === "running" || root.current?.contains(e.target as Node)) return;
      closeLasso();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); lassoPanelFocused.value = false; };
  }, []);

  // Whether focus is inside is read again whenever the view changes: a focused box that was removed fires no focusout.
  useEffect(() => { lassoPanelFocused.value = !!root.current?.contains(document.activeElement); }, [run.status]);
  useEffect(() => { if (active >= count) setActive(0); }, [count]);

  const move = (to: number) => {
    setActive(to);
    // Only when a row already has focus (the card was reached with Tab); otherwise focus stays where it is.
    if (document.activeElement?.getAttribute("role") === "option") queueMicrotask(() => root.current?.querySelector<HTMLElement>(`[data-i="${to}"]`)?.focus());
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!idle || !count || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    if (document.activeElement === root.current) { root.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.focus(); return; }
    move((active + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
  };
  const send = () => { const t = typed.trim(); if (t) void runLasso({ typed: t }); };
  const onInputKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    if (typed.trim()) send(); else pick(active);
  };
  // A press on the card must not move focus out of the app (that would blur it and can collapse its selection); the box is the exception.
  const keepFocus = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("input,textarea,[data-selectable]")) e.preventDefault(); };
  const settings = () => { openCore("settings", "", { section: "lasso" }); closeLasso(); };
  const copy = (text: string) => { void navigator.clipboard.writeText(text).then(() => toast("Copied", { icon: "check" }), () => toast("Mini could not access the clipboard.", { icon: "warn" })); };
  const toAgent = (id: string) => { openView({ appId: AGENT_APP, params: { conversationId: id } }); closeLasso(); };
  const thumb = sel.kind === "image" && sel.image && IMAGE_TYPE.test(sel.image.mediaType) ? `data:${sel.image.mediaType};base64,${sel.image.data}` : null;

  return (
    <div ref={root} class={`ls${pos ? "" : " measuring"}`} role="dialog" aria-label="Shortcuts for your selection" tabIndex={sel.byKeys ? -1 : undefined} data-side={pos?.side} data-ready={ready ? "1" : "0"}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0 }} onMouseDown={keepFocus} onKeyDown={onKeyDown}
      onFocusIn={() => { lassoPanelFocused.value = true; }} onFocusOut={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) lassoPanelFocused.value = false; }}>
      <div class="ls-head">
        <span class="ls-chip" title="This is what will be sent">{thumb && <img class="ls-thumb" src={thumb} alt="" />}<span class="ls-chip-t">{chipText(sel)}</span></span>
        <Button size="sm" icon="gear" label="Selection shortcuts settings" title="Selection shortcuts settings" onClick={settings} />
      </div>
      {idle ? (
        <>
          {count > 0 && (
            <div class="ls-list" role="listbox" aria-label="Shortcuts">
              {note && (
                <ListRow key="add-to" role="option" data-i={0} selected={active === 0} tabIndex={active === 0 ? 0 : -1} lead={<Icon name="note" size={15} />}
                  title={addToLabel(note)} onMouseEnter={() => setActive(0)} onClick={() => void addSelection()} />
              )}
              {own > 0 && (
                <ListRow key="where-from" role="option" data-i={first} selected={active === first} tabIndex={active === first ? 0 : -1} lead={<Icon name="book" size={15} />}
                  title={WHERE_FROM_LABEL} onMouseEnter={() => setActive(first)} onClick={() => void askWhereFrom()} />
              )}
              {rows.map((a, j) => {
                const i = lead + j;
                return (
                  <ListRow key={a.id} role="option" data-i={i} selected={i === active} tabIndex={i === active ? 0 : -1} lead={<Icon name={a.icon} size={15} />}
                    title={a.label} onMouseEnter={() => setActive(i)} onClick={() => void runLasso(a)} />
                );
              })}
              {quotes.map((q, j) => {
                const i = lead + rows.length + j;
                return (
                  <ListRow key={`quote:${q.item}`} role="option" data-i={i} data-quote={q.side} selected={i === active} tabIndex={i === active ? 0 : -1} lead={<Icon name="move" size={15} />}
                    title={quoteLabel(q, quoteTargetName(q), quotes)} onMouseEnter={() => setActive(i)} onClick={() => void runQuote(q)} />
                );
              })}
            </div>
          )}
          <div class="ls-ask">
            <input class="inp ls-in" type="text" value={typed} placeholder="Ask about this selection…" aria-label="Ask about this selection" onInput={(e) => setTyped((e.target as HTMLInputElement).value)} onKeyDown={onInputKey} />
            <Button kind="primary" size="sm" icon="send" label="Send" title="Send" disabled={!typed.trim()} onClick={send} />
          </div>
        </>
      ) : (
        <div class="ls-run">
          {run.status === "running" && <div class="ls-busy" role="status" aria-live="polite"><Spinner />{run.label ? `${run.label}…` : "Working…"}</div>}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
          {run.status === "done" && <section class="ls-answer" data-selectable="" tabIndex={0} aria-label="Answer">{run.answer}</section>}
          {run.status === "error" && <div class="ls-error" role="alert"><Icon name="warn" size={14} />{run.error}</div>}
          {run.status !== "running" && (
            <div class="ls-actions">
              <Button size="sm" icon="left" onClick={() => { lassoPanelFocused.value = false; resetLassoRun(); }}>Back</Button>
              {run.status === "done" && run.conversationId && run.answer && <Button size="sm" icon="copy" onClick={() => copy(run.answer ?? "")}>Copy</Button>}
              {run.status === "done" && run.conversationId && <Button size="sm" kind="primary" icon="agent" onClick={() => toAgent(run.conversationId ?? "")}>Continue in Agent</Button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
