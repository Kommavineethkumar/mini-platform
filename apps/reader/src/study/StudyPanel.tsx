// Study (Labs): the panel beside the pages. The PDF's chapters, and under each the cards excerpted from it in reading order,
// hung under one another as the person likes; each card keeps its passage, the person's own words and the way back to the
// page. "Map it in Canvas" opens the same tree beside the PDF as a mind map; More sends it to Notes or the
// Agent, puts it on a board as stickies, or copies it.
// Once a second PDF has excerpts, "All PDFs" lists every one of them (AllExcerpts.tsx), and in a project "In Trip" lists the
// project's; that list opens from the start screen too, with no PDF open. The rules are in model.ts, the storage
// in useStudy.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Kbd, MenuItem, RollingNumber, Segmented, Select, useListMotion } from "@mini/kit";
import { HUES, STUDY_LIMITS, depthOf, mapOrder, moveUnder, removeExcerpt, restoreExcerpt, setHue, setNote, siblingAbove, type Excerpt, type Hue, type MapCard } from "./model";
import type { StudyApi } from "./useStudy";
import { SEND_TO } from "@mini/sdk/sendTo";
import type { AllApi } from "./useAllStudies";
import type { ShareApi } from "./useShare";
import { AllExcerpts, AllFoot } from "./AllExcerpts";
import { MoreMenu } from "./MoreMenu";
import { excerptWords, mapDoc, shareDoc } from "./share";
import { useGrowing } from "@mini/kit/src/growing";
import { formatShortcut } from "@mini/kit";
import { SearchField } from "../SearchField";
import { filterMap, huesIn } from "./filter";
import { useKeepFocus } from "../keepFocus";
import { useSidePanel } from "../motion";
import { useSeen, useSteady } from "../live/panelHooks";
import type { TeamPanel } from "../team/seam";

const HUE_NAME: Record<Hue, string> = { amber: "Amber", green: "Green", blue: "Blue", violet: "Violet", rose: "Rose" };
/** How long typing waits before the note is kept. */
const NOTE_SAVE_MS = 500;
const NOTHING_NEW: ReadonlySet<string> = new Set();
/** How long "Removed · Undo" stays, and not while it is pointed at or holds the keyboard. */
const UNDO_MS = 8000;
/** A list this long gets a search box: fewer are seen at a glance. */
export const FIND_FROM = 9;

export function StudyPanel({ api, title, path, all, share, onClose, onGoChapter, review = null, team = null }: {
  api: StudyApi; title: string; path: string; onClose(): void; onGoChapter(page: number): void;
  /** Every PDF's excerpts, offered once a second PDF has some. */
  all: AllApi;
  share: ShareApi;
  /** Recall (Labs): how many excerpts are due, and the start of a review. Null while the lab is off. */
  review?: { due: number; start(): void } | null;
  /** Team highlights (Labs): teammates' cards among the person's own, and whether theirs are shared. Null while the lab is off. */
  team?: TeamPanel | null;
}) {
  const count = api.study.excerpts.length;
  const listRef = useRef<HTMLDivElement>(null);
  // The focused card comes into view, without moving keyboard focus unless the focus is already in the panel.
  useEffect(() => {
    if (!api.focus) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-excerpt="${api.focus}"]`);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [api.focus]);

  // A card that is removed, hung under another or moved out is drawn anew: the keyboard goes to the card now focused.
  const panelRef = useRef<HTMLElement>(null);
  useSidePanel(panelRef);
  useKeepFocus(panelRef, () => {
    const id = api.focus;
    ((id && listRef.current?.querySelector<HTMLElement>(`[data-excerpt="${id}"]`)) || panelRef.current?.querySelector<HTMLElement>('[aria-label="Close study"]'))?.focus();
  });

  // A teammate's card or reply is new until it has been on screen for a moment; the line about it goes without moving the cards.
  const fresh = (all.scope === "this" && team?.fresh) || NOTHING_NEW;
  useSteady(listRef, fresh.size > 0);
  useSeen(listRef, fresh, team?.looked);

  const whole = team?.map ?? api.map;
  const [query, setQuery] = useState("");
  // One colour, when the cards wear several. The last card of it gone, all of them show again.
  const hues = useMemo(() => huesIn(api.study.excerpts), [api.study]);
  const [picked, setPicked] = useState<Hue | null>(null), hue = hues.length > 1 && hues.some((h) => h.hue === picked) ? picked ?? undefined : undefined;
  const finding = query.trim() !== "" || !!hue;
  const map = useMemo(() => (finding ? filterMap(whole, query, hue) : whole), [whole, query, hue]), order = mapOrder(map);
  const showAll = () => { setQuery(""); setPicked(null); };
  useEffect(showAll, [path]);
  // Another excerpt was chosen, or a new one made, on the page: its card has to be there.
  useEffect(() => { if (finding && api.focus && !order.some((e) => e.id === api.focus)) showAll(); }, [api.focus]);
  // Cards slide to where a change puts them: one removed or put back, one hung under another, the one that is open for words.
  // A new excerpt has its own arrival, from the page's side (.study-card[data-fresh]), so it is not a row of the list yet.
  // This PDF and All PDFs are two lists: the one chosen settles.
  useListMotion(listRef, order.map((e) => e.id), { layout: `${api.focus ?? ""}/${order.map((e) => e.parent ?? "").join()}`, view: all.scope });
  const step = (id: string, by: number) => {
    const at = order.findIndex((e) => e.id === id), next = order[at + by];
    if (!next) return;
    api.setFocus(next.id);
    listRef.current?.querySelector<HTMLElement>(`[data-excerpt="${next.id}"]`)?.focus();
  };
  const hangUnder = (id: string) => {
    const above = siblingAbove(api.study, api.map, id);
    if (above) api.change((s) => moveUnder(s, id, above));
  };
  const backOut = (e: Excerpt) => {
    if (!e.parent) return;
    const parent = api.study.excerpts.find((x) => x.id === e.parent);
    api.change((s) => moveUnder(s, e.id, parent?.parent ?? null));
  };
  // Removed cards can be put back for a few seconds, the last one first, each with the cards that moved up from under it.
  const [gone, setGone] = useState<{ e: Excerpt; kids: string[] }[]>([]);
  const [undoHeld, setUndoHeld] = useState(false);
  useEffect(() => {
    if (!gone.length || undoHeld) return;
    const t = setTimeout(() => setGone([]), UNDO_MS);
    return () => clearTimeout(t);
  }, [gone, undoHeld]);
  // They belong to the PDF they were taken from. The line goes with them, so nothing holds it either.
  useEffect(() => setGone([]), [path]);
  useEffect(() => { if (!gone.length) setUndoHeld(false); }, [gone]);
  const cardAt = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-excerpt="${id}"]`);
  const remove = (e: Excerpt) => {
    const at = order.findIndex((x) => x.id === e.id), next = order[at + 1] ?? order[at - 1];
    // The keyboard goes on before the card goes, so a second press right after the first finds the next card.
    if (next && cardAt(e.id)?.contains(document.activeElement)) cardAt(next.id)?.focus({ preventScroll: true });
    const kids = api.study.excerpts.filter((x) => x.parent === e.id).map((x) => x.id);
    api.change((s) => removeExcerpt(s, e.id));
    setGone((g) => [...g, { e, kids }]);
    api.setFocus(next?.id ?? null);
  };
  const undo = () => {
    const last = gone.at(-1);
    if (!last) return;
    api.change((s) => restoreExcerpt(s, last.e, last.kids));
    setGone((g) => g.slice(0, -1));
    api.setFocus(last.e.id);
    back.current = last.e.id;
  };
  // The card that came back has the keyboard, wherever Undo was pressed from.
  const back = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = back.current ? cardAt(back.current) : null;
    if (!el) return;
    back.current = null;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: "nearest" });
  });

  const card = (c: MapCard): JSX.Element => {
    const e = c.excerpt;
    const theirs = team?.card(e, { focused: api.focus === e.id, onFocus: () => api.setFocus(e.id), onStep: (by) => step(e.id, by) });
    if (theirs) return <li key={e.id} class="study-node">{theirs}</li>;
    const depth = depthOf(api.study, e.id);
    return (
      <li key={e.id} class="study-node" data-depth={depth}>
        <StudyCard e={e} focused={api.focus === e.id} fresh={api.fresh === e.id} found={finding} canHang={!finding && !!siblingAbove(api.study, api.map, e.id)}
          onFocus={() => api.setFocus(e.id)} onGo={() => api.go(e.id)} onNote={(t) => api.change((s) => setNote(s, e.id, t))}
          onHue={(h) => api.change((s) => setHue(s, e.id, h))} onHang={() => hangUnder(e.id)} onBack={() => backOut(e)} onRemove={() => remove(e)}
          onStep={(by) => step(e.id, by)} onCopy={() => share.copyOne(title, e)} onNotes={() => share.toNotes([shareDoc({ title, path }, [{ ...e, parent: null }])])} />
        {team?.under(e)}
        {c.children.length > 0 && <ul class="study-kids">{c.children.map(card)}</ul>}
      </li>
    );
  };

  const everywhere = all.scope !== "this", inAll = all.found.reduce((n, d) => n + d.excerpts.length, 0);
  // What is sent on is what is listed: the person's own cards, and only the found ones while something is looked for.
  const mine = useMemo(() => (finding ? filterMap(api.map, query, hue) : api.map), [api.map, query, hue]), found = mapOrder(mine).length;
  const thisPdf = () => [mapDoc({ title, path }, mine)];
  return (
    <aside ref={panelRef} class="side study" aria-label="Study" data-mini-region="study" data-mini-region-label="Study panel"
      onKeyDown={(e) => {
        if (!everywhere && gone.length && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !(e.target as Element).closest("input, textarea")) {
          e.preventDefault();
          e.stopPropagation();
          undo();
          return;
        }
        if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}>
      <div class="side-head">
        <h2 class="study-title">{all.project && !all.offered ? all.project.label : "Study"}</h2>
        <span class="study-count" aria-live="polite">{everywhere ? (all.query.trim() ? "" : `${excerptWords(inAll)} in ${all.found.length} ${all.found.length === 1 ? "PDF" : "PDFs"}`) : count ? <><RollingNumber value={count} />{count === 1 ? " excerpt" : " excerpts"}</> : ""}</span>
        <button type="button" class="tool plain" aria-label="Close study" title="Close study (Esc)" onClick={onClose}><Icon name="x" size={14} /></button>
      </div>
      {all.offered && (
        <div class="study-scope">
          <Segmented kind="choice" label="Whose excerpts to show" value={all.scope} onChange={all.setScope} items={all.scopes} />
        </div>
      )}
      <div class="side-body study-body" ref={listRef}>
        {!everywhere && team?.bar}
        {everywhere ? <AllExcerpts all={all} /> : !api.keeps && !order.length && !finding ? (
          <p class="study-empty">Study keeps excerpts of PDFs in your workspace. Save this PDF there to study it.</p>
        ) : !order.length && !finding ? (
          <div class="study-empty">
            <p class="study-empty-lead">Select words on a page, then press <b>Excerpt</b> or <Kbd>E</Kbd>.</p>
            <p>Each excerpt becomes a card here, under its chapter, and stays softly lit on its page. Add your own words to a card, hang one card under another, and map the whole PDF in Canvas.</p>
          </div>
        ) : (<>
          {(count >= FIND_FROM || finding) && <SearchField label="Search the excerpts of this PDF" placeholder="Search excerpts and your words" value={query} onInput={setQuery} />}
          {hues.length > 1 && (count >= FIND_FROM || hue) && <Select<Hue | "all"> ariaLabel="Colour to show" value={hue ?? "all"} onChange={(v) => setPicked(v === "all" ? null : v)}
            options={[{ value: "all", label: "All colours" }, ...hues.map((h) => ({ value: h.hue, label: `${HUE_NAME[h.hue]} (${h.n})` }))]} />}
          <p class="study-found" role="status">{finding ? (order.length ? `${excerptWords(order.length)} found` : hue ? `No ${HUE_NAME[hue].toLowerCase()} excerpt has these words.` : "No excerpt has these words.") : ""}</p>
          <ul class="study-tree" aria-label={`Excerpts from ${title}`}>
            {map.map((b) => (
              <li key={`${b.page}:${b.title}`} class="study-branch">
                {b.title
                  ? <button type="button" class="study-chapter" data-flip-key={`chapter/${b.page}:${b.title}`} disabled={!b.page} onClick={() => b.page && onGoChapter(b.page)} title={b.page ? `Go to page ${b.page}` : undefined}>{b.title}</button>
                  : map.length > 1 ? <span class="study-chapter quiet" data-flip-key="chapter/none">Before the first chapter</span> : null}
                <ul class="study-kids">{b.cards.map(card)}</ul>
              </li>
            ))}
          </ul>
        </>)}
      </div>
      {everywhere && <AllFoot all={all} share={share} />}
      {gone.length > 0 && !everywhere && (
        <output class="study-undo mini-settle-sm" onPointerEnter={() => setUndoHeld(true)} onPointerLeave={(e) => setUndoHeld(e.currentTarget.contains(document.activeElement))} onFocusIn={() => setUndoHeld(true)} onFocusOut={() => setUndoHeld(false)}>
          <span>{gone.length === 1 ? "Card removed" : `${gone.length} cards removed`}</span>
          <button type="button" class="study-undo-btn" title={`Put ${gone.length === 1 ? "it" : "the last one"} back (${formatShortcut("Mod+Z")})`} onClick={undo}>Undo</button>
        </output>
      )}
      {!everywhere && api.keeps && count > 0 && (
        <div class="study-foot">
          {review && (
            <Button size="sm" icon="refresh" kind={review.due ? "primary" : undefined} onClick={review.start}
              title={review.due ? "Recall each due excerpt on its own page" : "Nothing is due now"}>
              {review.due ? `Review ${review.due}` : "Review"}
            </Button>
          )}
          <Button size="sm" icon="map" onClick={api.mapInCanvas} title="Open Canvas beside the PDF with this study as a mind map">Map it in Canvas</Button>
          {(!finding || found > 0) && <MoreMenu label={finding ? `More for the ${excerptWords(found)} found` : "More for these excerpts"} up>{(close) => <>
            {finding && <div class="study-menu-for" role="presentation">{`For the ${excerptWords(found)} found`}</div>}
            <MenuItem icon="note" onClick={() => { close(); share.toNotes(thisPdf()); }}>Send to Notes</MenuItem>
            <MenuItem icon="agent" onClick={() => { close(); share.ask(thisPdf()); }}>Ask the Agent about these</MenuItem>
            <MenuItem icon="grid" onClick={() => { close(); share.toBoard(thisPdf()); }}>Put on a board</MenuItem>
            {share.session && <MenuItem icon="users" onClick={() => { close(); share.session?.(thisPdf()); }}>Talk about these in a session</MenuItem>}
            <MenuItem icon="copy" onClick={() => { close(); share.copy(thisPdf()); }}>Copy excerpts</MenuItem>
            <MenuItem icon="download" onClick={() => { close(); share.save(thisPdf()); }}>Save as a file</MenuItem>
            <MenuItem icon="columns" onClick={() => { close(); share.saveTable(thisPdf()); }}>Save as a CSV file</MenuItem>
            <MenuItem icon="send" onClick={() => { close(); share.send(thisPdf()); }}>{SEND_TO}</MenuItem>
          </>}</MoreMenu>}
          {count >= STUDY_LIMITS.excerpts * 0.9 && <span class="study-room">{STUDY_LIMITS.excerpts - count} left</span>}
        </div>
      )}
    </aside>
  );
}

function StudyCard(p: {
  e: Excerpt; focused: boolean; fresh: boolean; canHang: boolean; /** One of what a search found: the cards it hangs under may not be there. */ found?: boolean;
  onFocus(): void; onGo(): void; onNote(text: string): void; onHue(h: Hue): void; onHang(): void; onBack(): void; onRemove(): void; onStep(by: number): void; onCopy(): void; onNotes(): void;
}) {
  const { e } = p;
  const [note, setNoteText] = useState(e.note);
  const [writing, setWriting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef<string | null>(null);
  const own = useRef<HTMLTextAreaElement>(null);
  useGrowing(own, note, writing || !!note || p.focused);
  // Another pane's change to the note shows here while this one is not being typed in.
  useEffect(() => { if (!writing) setNoteText(e.note); }, [e.note, writing]);
  const flush = () => {
    clearTimeout(timer.current);
    if (pending.current !== null) { p.onNote(pending.current); pending.current = null; }
  };
  // The words of the last half second too, when the card or the whole window goes away.
  useEffect(() => {
    const hidden = () => { if (document.hidden) flush(); }, going = () => flush();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", going);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", going); flush(); };
  }, []);
  const nextHue = HUES[(HUES.indexOf(e.hue) + 1) % HUES.length] ?? "amber";

  return (
    <article class="study-card" data-flip-key={p.fresh ? undefined : e.id} data-excerpt={e.id} data-hue={e.hue} data-focused={p.focused ? "" : undefined} data-fresh={p.fresh ? "" : undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: each card is one stop in the list; Enter goes to its passage, the arrows to the next card
      tabIndex={0} aria-label={`Excerpt from page ${e.page}`}
      onFocus={(ev) => { if (ev.target === ev.currentTarget) p.onFocus(); }}
      onClick={() => p.onFocus()}
      onKeyDown={(ev) => {
        if (ev.target !== ev.currentTarget || ev.isComposing) return;
        const k = ev.key;
        // Nothing is selected, so Copy means the card the keyboard is on.
        if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && k.toLowerCase() === "c") { if (!getSelection()?.toString()) { ev.preventDefault(); ev.stopPropagation(); p.onCopy(); } return; }
        if (k === "Enter") { ev.preventDefault(); p.onGo(); }
        else if (k === "ArrowDown" || k === "ArrowUp") { ev.preventDefault(); p.onStep(k === "ArrowDown" ? 1 : -1); }
        else if (k === "ArrowRight" && ev.altKey) { ev.preventDefault(); if (p.canHang) p.onHang(); }
        else if (k === "ArrowLeft" && ev.altKey) { ev.preventDefault(); if (!p.found) p.onBack(); }
        else if (k === "Delete" || k === "Backspace") { ev.preventDefault(); p.onRemove(); }
      }}>
      <blockquote class="study-quote" dir="auto">{e.quote}</blockquote>
      {e.from && <p class="study-from">Kept from {e.from}</p>}
      {(writing || note || p.focused) && (
        <textarea ref={own} class="study-note" rows={1} value={note} maxLength={STUDY_LIMITS.note} placeholder="Add your own words…" aria-label="Your words on this excerpt"
          onFocus={() => { setWriting(true); p.onFocus(); }}
          onBlur={() => { flush(); setWriting(false); }}
          onInput={(ev) => {
            const t = ev.currentTarget;
            setNoteText(t.value);
            pending.current = t.value;
            clearTimeout(timer.current);
            timer.current = setTimeout(flush, NOTE_SAVE_MS);
          }}
          onKeyDown={(ev) => { if (ev.key === "Escape") { ev.stopPropagation(); (ev.currentTarget.closest(".study-card") as HTMLElement | null)?.focus(); } }} />
      )}
      <div class="study-card-foot">
        <button type="button" class="study-page" onClick={(ev) => { ev.stopPropagation(); p.onGo(); }} title="Go to the passage (Enter)">
          <Icon name="doc" size={12} />p. {e.page}
        </button>
        <span class="study-acts">
          <button type="button" class="study-hue" data-hue={nextHue} aria-label={`Colour: ${HUE_NAME[e.hue]}. Change to ${HUE_NAME[nextHue]}`} title="Change colour"
            onClick={(ev) => { ev.stopPropagation(); p.onHue(nextHue); }}><span aria-hidden="true" class="study-swatch" data-hue={e.hue} /></button>
          {p.canHang && <button type="button" class="tool plain" aria-label="Hang under the card above" title="Hang under the card above (Alt+→)"
            onClick={(ev) => { ev.stopPropagation(); p.onHang(); }}><Icon name="right" size={12} /></button>}
          {e.parent && !p.found && <button type="button" class="tool plain" aria-label="Move out one level" title="Move out one level (Alt+←)"
            onClick={(ev) => { ev.stopPropagation(); p.onBack(); }}><Icon name="left" size={12} /></button>}
          <button type="button" class="tool plain" aria-label="Remove excerpt" title="Remove excerpt (Delete)"
            onClick={(ev) => { ev.stopPropagation(); p.onRemove(); }}><Icon name="trash" size={12} /></button>
          <MoreMenu label="More for this excerpt">{(close) => <>
            <MenuItem icon="copy" onClick={() => { close(); p.onCopy(); }}>Copy with source</MenuItem>
            <MenuItem icon="note" onClick={() => { close(); p.onNotes(); }}>Send to Notes</MenuItem>
          </>}</MoreMenu>
        </span>
      </div>
    </article>
  );
}
