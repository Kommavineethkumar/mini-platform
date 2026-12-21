// Look again (Labs, browse.html#look-again): the change chip in the address bar and its compact diff panel.
// Nothing renders with the switch (`labsLookAgain`) off or on a page with no unseen changes. The chip is a button whose name is
// the whole label ("Changed since Tue: 2 paragraphs added, 1 removed"); pressing it opens the panel, a named region that takes
// focus, lists the added paragraphs (marked), the removed ones (struck) and the paragraphs whose price or fare changed (the new
// text with "€22 → €24" inline) in reading order, and closes on Escape or its close button, handing focus back to the chip.
// Each row counts as seen once it has been on screen in the panel (core/lookAgainSeen.ts `rowsOnScreen`, checked when the panel
// opens and as it scrolls); the page's baseline moves forward once every change has been seen (src/lookAgain.ts). Rows seen on an
// earlier look say "Seen", the chip counts what is "not seen yet", and "Mark all as seen" settles the rest (a list longer than
// the panel shows, removed text that is never marked). The panel's "Never keep this site" puts the site on
// the never-store list and forgets what was kept from it; a short status with Undo then stands where the chip was.
//
// Marks in the page (src/lookAgainMarks.ts): "Show in page" in the panel, or the pin button beside the chip, marks the added and
// changed passages on the page itself and scrolls to the first. A small group of controls (Previous change, "2 of 4", Next change,
// Clear marks) then sits in the panel, or beside the chip when the panel is closed; [ and ] step, Escape clears the marks (a second
// Escape closes the panel). Each step is said to screen readers ("Change 2 of 4, added: …") and the current change is marked in the
// panel's list too. Removed paragraphs are not on the page, so they are never marked. Marks kept from an earlier look
// (src/lookAgainMarks.ts `startKeptMarks`) come back quietly: the controls say "3 marked", none is current, and Next or
// Previous goes to the first or last change not seen yet. On a page whose only changes are removals they say "2 not seen" instead,
// since nothing is drawn there; on a page with both, removed paragraphs not seen yet are counted beside the marks ("3 marked,
// 1 removed").
//
// Look again in place of Reload (src/lookAgainReload.ts): ReloadControl is the toolbar's Reload button. On a page with a kept earlier
// reading it reads "Look again" (a small dot on the reload icon says it is not a plain reload) and its press reloads and then shows
// what changed; Option-click only reloads. While the page is read again, and when there was nothing to show, a short status
// stands where the chip would be.
//
// On the way back to a place (src/lookAgainPlace.ts): after going back to a pinned tab's place, the chip says "Changed since you
// were here: 2 passages" and a Show changes button beside it marks the changed passages in the page and puts focus on the step
// controls; with nothing changed, a short status says so where the chip would be, with Dismiss.
//
// "Show what it said before" (src/lookAgainBefore.ts, core/lookAgainBefore.ts): a toggle in the marks controls. With it on, a line
// under them says what the current mark's passage said when the person last looked: the paragraph before its figure changed, the
// paragraph it rewrote, or that it is new. In the panel the line sits under the controls; with the panel closed it is a strip under
// the address bar, with a button to hide it. It is drawn here in Mini, never in the page, and the step line read to screen readers
// adds it ("… Before: …"). A rewritten paragraph shown this way counts as seen.
//
// A step for removed paragraphs (core/lookAgainGaps.ts): a removed paragraph that replaced nothing is a stop of its own among the
// marks, in reading order, so "3 of 5" counts it. Stepping to it draws every mark alike, scrolls the page to where it stood (by the
// paragraph next to it, which is on the page now) and shows "Removed here: …" with "It came after “…”." under the controls, or in
// the strip under the address bar with the panel closed, whether or not "Show what it said before" is on. That counts it as seen, so
// stepping alone can settle a page. The removed text stays in Mini and never goes to the page. A page whose only changes are
// removals has nothing to mark, yet it still offers Show in page (the pin reads "Show where text was removed"): it starts at the
// first removed paragraph, so that page can be settled by stepping too.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, Icon, IconButton } from "@mini/kit";
import { LOOK_AGAIN_LABEL, LOOK_AGAIN_TITLE, changeLabel, sinceWord, siteOf, type ChangedEntry, type DiffEntry } from "../core/lookAgain";
import { markablePassages, stepLine } from "../core/lookAgainMarks";
import { changeIds, rowsOnScreen } from "../core/lookAgainSeen";
import { returnLabel, returnQuietText, returnTitle } from "../core/lookAgainPlace";
import { NEW_LINE, NO_CURRENT_LINE, beforeOf, beforeSaid, beforeText } from "../core/lookAgainBefore";
import { sawRewrote, showBefore, toggleBefore } from "../lookAgainBefore";
import { REMOVED_KEY, gapStepLine, hasStops, keptCountLabel, keptGapsLine, keptMixedLine, stopIndex, stopsOf, whereLine, type GapStop } from "../core/lookAgainGaps";
import {
  acknowledgeChanges, changePanel, closeChanges, dismissPlaceReturn, hasKeptReading, keepSiteAgain, lookingAgainFor, markChangesSeen, marksFor, neverKeepSite,
  neverNotice, noteFor, openChanges, placeReturnFor, type ChangeNote, type LookingAgain, type PageMarks, type PlaceReturn,
} from "../lookAgain";
import { clearMarks, showMarks, stepMarks, unseenGapsOf } from "../lookAgainMarks";
import { dismissLookAgain, reloadOrLookAgain, type PageForLookAgain } from "../lookAgainReload";
import type { Tab } from "../core/types";
import { tabs } from "../state";

/** Most changes listed in the panel; the rest are counted. */
export const MAX_SHOWN = 40;

type PageTab = Pick<Tab, "id" | "url"> | null | undefined;
type ReloadTab = Pick<Tab, "id" | "url" | "private" | "agent" | "profile"> | null | undefined;

/** The Reload button's name and tooltip when it looks again (one definition, in core, shared with the band). */
export { LOOK_AGAIN_LABEL };

/**
 * The toolbar's Reload control. Loading: Stop loading. On a page with a kept earlier reading (and the switch on): Look again, which
 * reloads and then shows what changed; Option-click only reloads. Otherwise plain Reload, as always.
 */
export function ReloadControl({ tab, loading, disabled, reload, stop, onError, pageFor }: {
  tab: ReloadTab; loading: boolean; disabled?: boolean;
  pageFor?: PageForLookAgain;
  reload: (tabId: string) => Promise<unknown>; stop: (tabId: string) => Promise<unknown>; onError: (e: unknown) => void;
}) {
  if (loading) return <IconButton icon="x" label="Stop loading" onClick={() => { if (tab) stop(tab.id).catch(onError); }} disabled={disabled} />;
  if (!tab || disabled || !hasKeptReading(tab)) return <IconButton icon="refresh" label="Reload" onClick={() => { if (tab) reload(tab.id).catch(onError); }} disabled={disabled} />;
  return (
    <span class="la-rl">
      <IconButton icon="refresh" label={LOOK_AGAIN_LABEL} title={LOOK_AGAIN_TITLE}
        onClick={(e) => { reloadOrLookAgain(tab.id, reload, e.altKey, pageFor).catch(onError); }} />
      <span class="la-rl-dot" aria-hidden="true" />
    </span>
  );
}

/** What a Look again says, in words: reading, or why there is nothing to show. */
export function lookingText(look: LookingAgain, now: number): string {
  return look.state === "reading" ? "Looking again…"
    : look.state === "same" ? `No text changes to show since ${sinceWord(look.since, now)}.`
    : look.state === "churn" ? "This page changes on every visit, so Mini doesn’t show its changes."
    : look.state === "sealed" ? "This page now asks not to be kept, so Mini forgot what it said before."
    : "Mini couldn’t read this page again, so it can’t say what changed.";
}

/** What a Look again says where the chip would be: reading, or why there is nothing to show. */
function LookingStatus({ tabId, look, now }: { tabId: string; look: LookingAgain; now: number }) {
  const text = lookingText(look, now);
  return (
    <span class="la-done la-looking" role="status">
      <span class="la-done-t" title={text}>{text}</span>
      {look.state !== "reading" && <IconButton icon="x" label="Dismiss" onClick={() => dismissLookAgain(tabId)} />}
    </span>
  );
}

/** After going back to a place with nothing to show: the same text, or a page that changes on every visit. */
function ReturnStatus({ tabId, ret, now }: { tabId: string; ret: PlaceReturn; now: number }) {
  const text = returnQuietText(ret.state === "churn" ? "churn" : "same", ret.since, now);
  return (
    <span class="la-done la-looking la-return" role="status">
      <span class="la-done-t" title={text}>{text}</span>
      <IconButton icon="x" label="Dismiss" onClick={() => dismissPlaceReturn(tabId)} />
    </span>
  );
}

const chipOf = () => document.querySelector<HTMLElement>(".la-chip");
const undoOf = () => document.querySelector<HTMLElement>(".la-done button");
const showOf = (where: "panel" | "chip") => document.querySelector<HTMLElement>(where === "panel" ? ".la-panel button.la-show" : ".la-chip-wrap .la-show button");

const hasMarkable = (entries: readonly DiffEntry[]) => markablePassages(entries, 1).length > 0;
/** Whether Show in page has a stop to go to: a passage to mark, or a removed paragraph (a page whose only changes are removals). */
const canStep = (note: ChangeNote) => hasStops(note.entries, note.gaps);
/** The pin's name beside the chip: marks to draw, or, with only removals, the places where text was removed. */
const PIN_MARKS = "Show changes in the page";
const PIN_REMOVED = "Show where text was removed";

/** Why nothing is marked, in words. */
function problemText(m: PageMarks): string {
  return m.problem === "unsupported"
    ? "Mini couldn’t mark changes on this page."
    : m.total === 1 ? "That change isn’t on the page any more." : "These changes aren’t on the page any more.";
}

function ownsMarksFocus(tabId: string, from: Element | null) {
  const active = document.activeElement;
  return tabs.peek().activeId === tabId && (active === from || (active === document.body && !from?.isConnected));
}

/** Mark the changes, then put focus on the controls (or back on the button when nothing could be marked). */
function startMarks(tabId: string, where: "panel" | "chip") {
  const from = document.activeElement;
  setTimeout(() => {
    if (!ownsMarksFocus(tabId, from)) return;
    const next = document.querySelector<HTMLElement>(`${where === "panel" ? ".la-panel" : ".la-chip-wrap"} .la-steps button[aria-label="Next change"]`);
    (next ?? showOf(where))?.focus();
  }, 0);
  void showMarks(tabId).then((ok) => {
    if (!ok) setTimeout(() => {
      // The failed run may remove the marks controls; only restore focus if that left it nowhere.
      if (tabs.peek().activeId === tabId && document.activeElement === document.body) (showOf(where) ?? chipOf())?.focus();
    }, 0);
  });
}

/** Take the marks off, and put focus somewhere that is still there. */
function endMarks(tabId: string, where: "panel" | "chip") {
  const from = document.activeElement;
  void clearMarks(tabId);
  setTimeout(() => {
    if (!ownsMarksFocus(tabId, from)) return;
    (where === "panel" ? (showOf("panel") ?? document.querySelector<HTMLElement>(".la-panel")) : chipOf())?.focus();
  }, 0);
}

/** The removed paragraph that is the current stop (core/lookAgainGaps.ts), if one is. */
const gapOf = (marks: PageMarks): GapStop | undefined => (marks.quiet || marks.gap === undefined ? undefined : marks.gaps?.[marks.gap]);

/**
 * The controls for the marks on a tab's page: Previous change, "2 of 4", Next change, Clear marks. [ and ] step, Escape clears.
 * The stops are the marks and the removed paragraphs that replaced nothing, in reading order. The live line says each step for
 * screen readers.
 */
function MarkSteps({ tabId, note, marks, where }: { tabId: string; note: ChangeNote; marks: PageMarks; where: "panel" | "chip" }) {
  const stops = stopsOf(marks.passages, marks.gaps);
  const n = stops.length;
  const at = stopIndex(stops, marks);
  const gap = gapOf(marks);
  const cur = marks.quiet || gap ? undefined : marks.passages[marks.index];
  const removed = gap ? note.entries[gap.entry] : undefined;
  const before = showBefore.value && cur ? beforeSaid(beforeOf(note.entries, cur.entry, note.replaces)) : "";
  // Kept from an earlier look: the marks drawn again, plus the removed paragraphs not seen yet (never drawn, so counted here). On a
  // page whose only changes are removals nothing is drawn and the controls count only what is not seen.
  const quietGaps = marks.quiet ? unseenGapsOf(note, marks.gaps) : 0;
  const marked = marks.passages.length;
  const quietLine = !quietGaps ? keptLine(marked) : marked ? keptMixedLine(marked, quietGaps) : keptGapsLine(quietGaps);
  const said = marks.busy ? "" : marks.quiet ? quietLine
    : removed ? `${gapStepLine(removed.text, at, n)} ${whereLine(gap?.near)}`.trim()
    : cur ? stepLine(cur, at, n) + before : "";
  // Passages that could not be found on the page (removed paragraphs are stops of their own and never counted here).
  const missing = marks.total - marks.passages.length;
  return (
    <div class="la-steps" role="group" aria-label="Changes marked in the page"
      onKeyDown={(e) => {
        if (e.key === "]") { e.preventDefault(); void stepMarks(tabId, 1); }
        else if (e.key === "[") { e.preventDefault(); void stepMarks(tabId, -1); }
        else if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault(); e.stopPropagation();
          if (!e.repeat) endMarks(tabId, where);
        }
      }}>
      <IconButton icon="up" label="Previous change" title="Previous change ( [ )" onClick={() => void stepMarks(tabId, -1)} disabled={n < 2 && !marks.quiet} />
      <span class="num la-steps-n" aria-hidden="true" title={marks.quiet ? quietLine : undefined}>
        {marks.busy && !said ? "Marking…" : marks.quiet ? keptCountLabel(marked, quietGaps) : `${at + 1} of ${n}`}
      </span>
      <IconButton icon="down" label="Next change" title="Next change ( ] )" onClick={() => void stepMarks(tabId, 1)} disabled={n < 2 && !marks.quiet} />
      <IconButton icon="history" label="Show what it said before" pressed={showBefore.value}
        title={showBefore.value ? "Hide what each change said before" : "Show what each change said before, here in Mini (the page is not changed)"}
        onClick={toggleBefore} />
      <IconButton icon="x" label="Clear marks" title="Clear marks (Esc)" onClick={() => endMarks(tabId, where)} />
      <span class="sr-only" aria-live="polite">{said}</span>
      {where === "panel" && missing > 0 && !marks.busy && <span class="la-steps-miss">{missing === 1 ? "1 change isn’t on the page any more." : `${missing} changes aren’t on the page any more.`}</span>}
    </div>
  );
}

/**
 * What the current mark's passage said before, as a line under the marks controls: its old text, that it is new, or (with no
 * current mark) how to get one. Showing a rewritten paragraph's old text counts that removed paragraph as seen.
 */
function BeforeLine({ tabId, note, marks }: { tabId: string; note: ChangeNote; marks: PageMarks }) {
  const gap = gapOf(marks);
  const cur = marks.quiet || marks.busy || gap ? undefined : marks.passages[marks.index];
  const b = cur ? beforeOf(note.entries, cur.entry, note.replaces) : undefined;
  const removed = b?.kind === "rewrote" ? b.removed : -1;
  useEffect(() => { if (removed >= 0) sawRewrote(tabId, note.at, removed); }, [tabId, note.at, removed]);
  if (gap) return <GapLine note={note} gap={gap} />;
  if (!b) return <p class="la-before la-before-none">{NO_CURRENT_LINE}</p>;
  if (b.kind === "new") return <p class="la-before la-before-new">{NEW_LINE}</p>;
  const text = beforeText(b.text);
  return (
    <p class="la-before" title={text}>
      <span class="la-before-k">{b.kind === "rewrote" ? "Before, in its place:" : "Before:"}</span> <span class="la-before-t">{text}</span>
    </p>
  );
}

/**
 * A removed paragraph that is the current stop: what was removed there, and the paragraph on the page next to where it stood. Shown
 * in Mini only (the page is never sent the removed text), whether or not "Show what it said before" is on.
 */
function GapLine({ note, gap }: { note: ChangeNote; gap: GapStop }) {
  const e = note.entries[gap.entry];
  if (!e) return null;
  const text = beforeText(e.text);
  const where = whereLine(gap.near);
  return (
    <div class="la-before-gap">
      <p class="la-before" title={text}><span class="la-before-k">{REMOVED_KEY}</span> <del class="la-before-t">{text}</del></p>
      {where && <p class="la-before-w" title={where}>{where}</p>}
    </div>
  );
}

/**
 * With the panel closed: what the current change said before, as a strip under the address bar, with a button to hide it. A step
 * to a removed paragraph shows it here too, with the switch off, since the text is not on the page.
 */
function BeforeStrip({ tab, note }: { tab: NonNullable<PageTab>; note: ChangeNote }) {
  const strip = useRef<HTMLElement>(null);
  const marks = marksFor(tab);
  if (!marks || marks.problem) return null;
  const on = showBefore.value;
  if (!on && !gapOf(marks)) return null;
  const hide = () => {
    if (!on) return;
    const from = document.activeElement;
    const target = strip.current?.contains(from)
      ? document.querySelector<HTMLButtonElement>('.la-chip-wrap .la-steps button[aria-label="Show what it said before"]')
      : null;
    toggleBefore();
    if (target) setTimeout(() => {
      if (!showBefore.peek() && !changePanel.peek() && target.isConnected && ownsMarksFocus(tab.id, from)) {
        target.focus({ preventScroll: true });
      }
    }, 0);
  };
  return (
    <section ref={strip} class="la-before-band" aria-label={on ? "What it said before" : "What was removed here"}
      onKeyDown={(e) => { if (e.key === "Escape" && on) { e.preventDefault(); e.stopPropagation(); hide(); } }}>
      <Icon name="history" size={14} />
      <BeforeLine tabId={tab.id} note={note} marks={marks} />
      {on && <IconButton icon="x" label="Hide what it said before" onClick={hide} />}
    </section>
  );
}

/** What kept marks say (drawn again on a later look, none current yet). */
export function keptLine(n: number): string {
  return n === 1 ? "1 change is still marked in the page because you haven’t seen it yet." : `${n} changes are still marked in the page because you haven’t seen them all yet.`;
}

/** Where the marks controls would be, when nothing could be marked: why, with a way to put it away. */
function MarksProblem({ tabId, marks, where }: { tabId: string; marks: PageMarks; where: "panel" | "chip" }) {
  return (
    <span class="la-steps la-steps-problem" role="status">
      <span class="la-steps-miss">{problemText(marks)}</span>
      {where === "chip" && <IconButton icon="x" label="Dismiss" onClick={() => endMarks(tabId, where)} />}
    </span>
  );
}

/** After "Never keep this site": where the chip was, until the tab's page changes. */
function NeverDone({ notice }: { notice: NonNullable<ReturnType<typeof neverNotice.peek>> }) {
  const { host } = notice;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const saving = useRef(false);
  const undo = async () => {
    if (saving.current || neverNotice.peek() !== notice) return;
    saving.current = true;
    setBusy(true);
    setProblem(false);
    try { await keepSiteAgain(host); }
    catch { if (neverNotice.peek() === notice) setProblem(true); }
    finally { saving.current = false; setBusy(false); }
  };
  return (
    <span class="la-done" role="status">
      <span class="la-done-t">Mini won’t keep pages from {host}.</span>
      <Button size="sm" kind="ghost" disabled={busy} label={`Undo: keep pages from ${host} again`}
        onClick={() => void undo()}>Undo</Button>
      {notice.cleanupUnconfirmed?.value && <span class="la-done-t" title="Mini couldn’t confirm removal of pages it already kept.">Removal unconfirmed<span class="sr-only"> for pages Mini already kept.</span></span>}
      {problem && <span role="alert">Browser couldn’t undo this preference. Try again.</span>}
    </span>
  );
}

export function LookAgainChip({ tab, now = Date.now }: { tab: PageTab; now?: () => number }) {
  const note = noteFor(tab);
  const done = neverNotice.value;
  if (tab && done && done.tabId === tab.id && siteOf(tab.url) === done.host) return <NeverDone key={done.host} notice={done} />;
  const look = lookingAgainFor(tab);
  if (tab && look) return <LookingStatus tabId={tab.id} look={look} now={now()} />;
  const ret = placeReturnFor(tab);
  if (tab && ret && ret.state !== "changed") return <ReturnStatus tabId={tab.id} ret={ret} now={now()} />;
  if (!note || !tab) return null;
  // Back at a place: the chip says it in the place's words, and Show changes stands beside it until the marks are up.
  const back = !!ret;
  const label = back ? returnLabel(note) : changeLabel(note, now());
  const title = back ? returnTitle(note, now()) : label;
  const open = changePanel.value === tab.id;
  const marks = marksFor(tab);
  return (
    <span class="la-chip-wrap" onKeyDown={(e) => {
      if (e.key !== "Escape") return;
      if (open) { e.preventDefault(); e.stopPropagation(); closeChanges(); }
      else if (marks) { e.preventDefault(); e.stopPropagation(); endMarks(tab.id, "chip"); }
    }}>
      <Chip class="la-chip" size="sm" icon="eye" label={label} title={title} expanded={open} onClick={() => (open ? closeChanges() : openChanges(tab.id))}>{label}</Chip>
      {!open && marks && (marks.problem ? <MarksProblem tabId={tab.id} marks={marks} where="chip" /> : <MarkSteps tabId={tab.id} note={note} marks={marks} where="chip" />)}
      {!open && !marks && back && (
        <span class="la-show"><Button size="sm" kind="ghost" title="Mark the changes in the page and step through them"
          onClick={() => (canStep(note) ? startMarks(tab.id, "chip") : openChanges(tab.id))}>Show changes</Button></span>
      )}
      {!open && !marks && !back && canStep(note) && (
        <span class="la-show"><IconButton icon="pin" label={hasMarkable(note.entries) ? PIN_MARKS : PIN_REMOVED} onClick={() => startMarks(tab.id, "chip")} /></span>
      )}
    </span>
  );
}

/** A paragraph whose figures changed: the new text, each change as "€22 → €24" (struck old value, arrow, new value). */
function Changed({ entry }: { entry: ChangedEntry }) {
  return (
    <span class="la-changed-t"><span class="sr-only">Changed: </span>
      {entry.parts.map((p, i) => (typeof p === "string" ? p : (
        <span key={i} class="la-swap"><del>{p.from}</del><span class="la-arrow" aria-hidden="true"> → </span><span class="sr-only"> to </span><ins>{p.to}</ins></span>
      )))}
    </span>
  );
}

export function LookAgainPanel({ tab, now = Date.now }: { tab: PageTab; now?: () => number }) {
  const note = noteFor(tab);
  const open = !!note && !!tab && changePanel.value === tab.id;
  const ref = useRef<HTMLElement>(null);
  const [problem, setProblem] = useState(false);
  const preferenceVisit = useRef(0);
  // The changes already seen when this panel opened (on an earlier look): their rows say "Seen".
  const [earlier, setEarlier] = useState<ReadonlySet<string> | null>(null);
  const tabId = tab?.id;
  const at = note?.at;
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  // Save feedback belongs to the open panel visit, not a replacement panel.
  useLayoutEffect(() => {
    setProblem(false);
    return () => { preferenceVisit.current += 1; };
  }, [open, tabId, tab?.url, at, note?.profile]);
  useEffect(() => { setEarlier(open ? new Set(note?.seenIds ?? []) : null); }, [open, tabId, at]);
  /** The rows on screen now count as seen. */
  const scrollRaf = useRef<{ id: number } | null>(null);
  // A pending scroll belongs to the panel projection that scheduled it, not the next tab's DOM.
  useLayoutEffect(() => () => {
    const pending = scrollRaf.current;
    scrollRaf.current = null;
    if (pending && typeof cancelAnimationFrame === "function") cancelAnimationFrame(pending.id);
  }, [open, tabId, at, note?.url, note?.profile, note?.entries]);
  const look = () => {
    const box = ref.current;
    const n = tab ? noteFor(tab) : undefined;
    if (!box || !n || !tab || n.seen) return;
    const items = [...box.querySelectorAll<HTMLElement>("li.la-item")];
    const on = rowsOnScreen(box.getBoundingClientRect(), items.map((li) => li.getBoundingClientRect()));
    const ids = changeIds(n.entries);
    markChangesSeen(tab.id, items.flatMap((li, i) => (on[i] ? [ids[Number(li.dataset.change)]] : [])).filter((id): id is string => !!id));
  };
  const lookOnScroll = () => {
    if (typeof requestAnimationFrame !== "function") { look(); return; }
    if (scrollRaf.current !== null) return;
    const pending = { id: requestAnimationFrame(() => {
      if (scrollRaf.current !== pending) return;
      scrollRaf.current = null;
      if (changePanel.peek() === tabId) look();
    }) };
    scrollRaf.current = pending;
  };
  useEffect(() => { if (open) look(); }, [open, tabId, at]);
  // Closed: the strip with what the current mark said before, when that is on.
  if (!open || !note || !tab) return note && tab ? <BeforeStrip tab={tab} note={note} /> : null;

  const t = now();
  const marks = marksFor(tab);
  const markable = hasMarkable(note.entries);
  const steppable = canStep(note);
  const current = marks && !marks.busy && !marks.problem && !marks.quiet ? (gapOf(marks)?.entry ?? marks.passages[marks.index]?.entry) : undefined;
  const close = () => {
    const chip = chipOf();
    closeChanges();
    setTimeout(() => {
      if (changePanel.peek() || tabs.peek().activeId !== tab.id || document.activeElement !== document.body) return;
      if (chip?.isConnected) chip.focus({ preventScroll: true });
    }, 0);
  };
  const site = siteOf(tab.url);
  const never = async () => {
    const visit = preferenceVisit.current;
    const ownedFocus = ref.current?.contains(document.activeElement);
    try {
      const host = await neverKeepSite(tab.id, tab.url);
      const notice = neverNotice.peek();
      if (!ownedFocus || !host || notice?.tabId !== tab.id || notice.host !== host) return;
      setTimeout(() => {
        const latest = tabs.peek();
        if (document.activeElement !== document.body || neverNotice.peek() !== notice || latest.activeId !== tab.id ||
            latest.tabs.find(t => t.id === tab.id)?.url !== tab.url) return;
        undoOf()?.focus({ preventScroll: true });
      }, 0);
    } catch {
      if (preferenceVisit.current === visit) setProblem(true);
    }
  };
  const shown = note.entries.slice(0, MAX_SHOWN);
  const more = note.entries.length - shown.length;
  const ids = changeIds(note.entries);
  const unseen = note.seen ? 0 : note.unseen ?? note.entries.length;
  const allSeen = () => {
    const state = tabs.peek();
    if (state.activeId !== tab.id || changePanel.peek() !== tab.id) return;
    const currentTab = state.tabs.find(t => t.id === tab.id);
    if (!currentTab || currentTab.private || currentTab.agent || (currentTab.profile ?? "") !== (note.profile ?? "")) return;
    const latest = noteFor(currentTab);
    // A newer diff can arrive before Preact replaces the button. Seen-row updates preserve the same entries.
    if (!latest || latest.seen || latest.at !== note.at || latest.url !== note.url || latest.entries !== note.entries) return;
    acknowledgeChanges(tab.id);
    setTimeout(() => ref.current?.focus(), 0);
  };
  return (
    <section ref={ref} class="la-panel" role="region" aria-label={`Changes since ${sinceWord(note.since, t)}`} tabIndex={-1} data-mini-region="look-again" data-mini-region-label="Changes since you last looked"
      onScroll={lookOnScroll}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        e.preventDefault(); e.stopPropagation();
        // The same physical press can repeat after the mark controls disappear.
        if (e.repeat) return;
        // Escape clears the marks first; with none, a separate press closes the panel.
        if (marks) endMarks(tab.id, "panel"); else close();
      }}>
      <div class="la-head">
        <Icon name="eye" size={14} />
        <span class="la-title">{changeLabel(note, t)}</span>
        {steppable && (!marks || marks.problem) && (
          <Button size="sm" kind="ghost" icon="pin" class="la-show"
            title={markable ? "Mark the added and changed text on the page" : "Step through what was removed, with the page scrolled to where each part stood"}
            onClick={() => startMarks(tab.id, "panel")}>Show in page</Button>
        )}
        <IconButton icon="x" label="Close changes" onClick={close} />
      </div>
      {marks && (marks.problem ? <MarksProblem tabId={tab.id} marks={marks} where="panel" /> : <MarkSteps tabId={tab.id} note={note} marks={marks} where="panel" />)}
      {marks && !marks.problem && (showBefore.value || gapOf(marks)) && <BeforeLine tabId={tab.id} note={note} marks={marks} />}
      <ol class="la-list">
        {shown.map((e, i) => (
          <li key={i} data-change={i} class={`la-item la-${e.kind}${current === i ? " la-cur" : ""}${earlier?.has(ids[i]) ? " la-seen" : ""}`} aria-current={current === i ? "true" : undefined}>
            <span class="la-mark" aria-hidden="true">{e.kind === "added" ? "+" : e.kind === "removed" ? "−" : "~"}</span>
            {e.kind === "changed"
              ? <Changed entry={e} />
              : e.kind === "added"
                ? <ins><span class="sr-only">Added: </span>{e.text}</ins>
                : <del><span class="sr-only">Removed: </span>{e.text}</del>}
            {earlier?.has(ids[i]) && <span class="la-seen-t">Seen</span>}
          </li>
        ))}
      </ol>
      {more > 0 && <p class="la-more">And {more} more {more === 1 ? "change" : "changes"}.</p>}
      <div class="la-foot">
        <p class="la-foot-t">Timestamps, dates, counters and very short lines are left out. Text is kept on this device only.</p>
        {unseen > 0 && <Button size="sm" kind="ghost" icon="check" class="la-all" title="Count every change as seen, so Mini remembers this version of the page" onClick={allSeen}>Mark all as seen</Button>}
        {site && <Button size="sm" kind="ghost" icon="eyeoff" class="la-never" title={`Mini stops keeping the text of pages from ${site} and forgets what it kept`} onClick={() => void never()}>Never keep this site</Button>}
      </div>
      {problem && <p class="la-more" role="alert">Browser couldn’t save that. Try again.</p>}
    </section>
  );
}
