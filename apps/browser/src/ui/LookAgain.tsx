// Look again (Labs, browse.html#look-again), second step: the change chip in the address bar and its compact diff panel.
// Nothing renders with the switch (`labsLookAgain`) off or on a page with no unseen changes. The chip is a button whose name is
// the whole label ("Changed since Tue: 2 paragraphs added, 1 removed"); pressing it opens the panel, a named region that takes
// focus, lists the added paragraphs (marked) and the removed ones (struck) in reading order, and closes on Escape or its close
// button, handing focus back to the chip. Opening it is what moves the page's baseline forward (src/lookAgain.ts).
import { useEffect, useRef } from "preact/hooks";
import { Chip, Icon, IconButton } from "@mini/kit";
import { changeLabel, sinceWord } from "../core/lookAgain";
import { changePanel, closeChanges, noteFor, openChanges } from "../lookAgain";
import type { Tab } from "../core/types";

/** Most changes listed in the panel; the rest are counted. */
export const MAX_SHOWN = 40;

type PageTab = Pick<Tab, "id" | "url"> | null | undefined;

const chipOf = () => document.querySelector<HTMLElement>(".la-chip");

export function LookAgainChip({ tab, now = Date.now }: { tab: PageTab; now?: () => number }) {
  const note = noteFor(tab);
  if (!note || !tab) return null;
  const label = changeLabel(note, now());
  const open = changePanel.value === tab.id;
  return (
    <span class="la-chip-wrap" onKeyDown={(e) => { if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); closeChanges(); } }}>
      <Chip class="la-chip" size="sm" icon="eye" label={label} title={label} expanded={open} onClick={() => (open ? closeChanges() : openChanges(tab.id))}>{label}</Chip>
    </span>
  );
}

export function LookAgainPanel({ tab, now = Date.now }: { tab: PageTab; now?: () => number }) {
  const note = noteFor(tab);
  const open = !!note && !!tab && changePanel.value === tab.id;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  if (!open || !note) return null;

  const t = now();
  const close = () => { closeChanges(); setTimeout(() => chipOf()?.focus(), 0); };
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
            <span class="la-mark" aria-hidden="true">{e.kind === "added" ? "+" : "−"}</span>
            {e.kind === "added"
              ? <ins><span class="sr-only">Added: </span>{e.text}</ins>
              : <del><span class="sr-only">Removed: </span>{e.text}</del>}
          </li>
        ))}
      </ol>
      {more > 0 && <p class="la-more">And {more} more {more === 1 ? "change" : "changes"}.</p>}
      <p class="la-foot">Changes to numbers, dates and times, and very short lines, are left out. Text is kept on this device only.</p>
    </section>
  );
}
