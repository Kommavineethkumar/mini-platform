// Look again (Labs, browse.html#look-again): the change chip in the address bar and its compact diff panel.
// Nothing renders with the switch (`labsLookAgain`) off or on a page with no unseen changes. The chip is a button whose name is
// the whole label ("Changed since Tue: 2 paragraphs added, 1 removed"); pressing it opens the panel, a named region that takes
// focus, lists the added paragraphs (marked), the removed ones (struck) and the paragraphs whose price or fare changed (the new
// text with "€22 → €24" inline) in reading order, and closes on Escape or its close button, handing focus back to the chip.
// Opening it is what moves the page's baseline forward (src/lookAgain.ts). The panel's "Never keep this site" puts the site on
// the never-store list and forgets what was kept from it; a short status with Undo then stands where the chip was.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, Icon, IconButton } from "@mini/kit";
import { changeLabel, sinceWord, siteOf, type ChangedEntry } from "../core/lookAgain";
import { changePanel, closeChanges, keepSiteAgain, neverKeepSite, neverNotice, noteFor, openChanges } from "../lookAgain";
import type { Tab } from "../core/types";

/** Most changes listed in the panel; the rest are counted. */
export const MAX_SHOWN = 40;

type PageTab = Pick<Tab, "id" | "url"> | null | undefined;

const chipOf = () => document.querySelector<HTMLElement>(".la-chip");
const undoOf = () => document.querySelector<HTMLElement>(".la-done button");

/** After "Never keep this site": where the chip was, until the tab's page changes. */
function NeverDone({ tabId, host }: { tabId: string; host: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <span class="la-done" role="status">
      <span class="la-done-t">Mini won’t keep pages from {host}.</span>
      <Button size="sm" kind="ghost" disabled={busy} label={`Undo: keep pages from ${host} again`}
        onClick={() => { setBusy(true); void keepSiteAgain(host).catch(() => {}).finally(() => { setBusy(false); if (neverNotice.peek()?.tabId === tabId) neverNotice.value = null; }); }}>Undo</Button>
    </span>
  );
}

export function LookAgainChip({ tab, now = Date.now }: { tab: PageTab; now?: () => number }) {
  const note = noteFor(tab);
  const done = neverNotice.value;
  if (tab && done && done.tabId === tab.id && siteOf(tab.url) === done.host) return <NeverDone tabId={tab.id} host={done.host} />;
  if (!note || !tab) return null;
  const label = changeLabel(note, now());
  const open = changePanel.value === tab.id;
  return (
    <span class="la-chip-wrap" onKeyDown={(e) => { if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); closeChanges(); } }}>
      <Chip class="la-chip" size="sm" icon="eye" label={label} title={label} expanded={open} onClick={() => (open ? closeChanges() : openChanges(tab.id))}>{label}</Chip>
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
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  useEffect(() => { if (!open) setProblem(false); }, [open]);
  if (!open || !note || !tab) return null;

  const t = now();
  const close = () => { closeChanges(); setTimeout(() => chipOf()?.focus(), 0); };
  const site = siteOf(tab.url);
  const never = async () => {
    try {
      await neverKeepSite(tab.id, tab.url);
      setTimeout(() => undoOf()?.focus(), 0);
    } catch { setProblem(true); }
  };
  const shown = note.entries.slice(0, MAX_SHOWN);
  const more = note.entries.length - shown.length;
  return (
    <section ref={ref} class="la-panel" role="region" aria-label={`Changes since ${sinceWord(note.since, t)}`} tabIndex={-1} data-mini-region="look-again" data-mini-region-label="Changes since you last looked"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <div class="la-head">
        <Icon name="eye" size={14} />
        <span class="la-title">{changeLabel(note, t)}</span>
        <IconButton icon="x" label="Close changes" onClick={close} />
      </div>
      <ol class="la-list">
        {shown.map((e, i) => (
          <li key={i} class={`la-item la-${e.kind}`}>
            <span class="la-mark" aria-hidden="true">{e.kind === "added" ? "+" : e.kind === "removed" ? "−" : "~"}</span>
            {e.kind === "changed"
              ? <Changed entry={e} />
              : e.kind === "added"
                ? <ins><span class="sr-only">Added: </span>{e.text}</ins>
                : <del><span class="sr-only">Removed: </span>{e.text}</del>}
          </li>
        ))}
      </ol>
      {more > 0 && <p class="la-more">And {more} more {more === 1 ? "change" : "changes"}.</p>}
      <div class="la-foot">
        <p class="la-foot-t">Timestamps, dates, counters and very short lines are left out. Text is kept on this device only.</p>
        {site && <Button size="sm" kind="ghost" icon="eyeoff" class="la-never" title={`Mini stops keeping the text of pages from ${site} and forgets what it kept`} onClick={() => void never()}>Never keep this site</Button>}
      </div>
      {problem && <p class="la-more" role="alert">Browser couldn’t save that. Try again.</p>}
    </section>
  );
}
