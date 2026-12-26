import { memo } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { rowSubtitle } from "../../state/rowTime";
import { isSynthetic, now, sidebarLayoutEntries } from "../../state/sidebar";
import { buildInbox, domainOf, keyOf, pinnedRow, snoozeLabel, type SbEntry } from "../../state/sidebarModel";
import { AskMark, EntryIcon, Moon, MoreItems, PinMark, type MenuAt } from "./rows";
import { askingAway, askingOf } from "../../state/askPulse";
import { sidebarCommand } from "./commands";
import { closeRow } from "./closeUndo";
import { useSettledPress } from "./sidebarMotion";
import { engineLine } from "../../state/rowFacts";
import "./inbox-sites.css";

// The To do layout. The heading is the layout's own name: "Inbox" is Mini's, in the top bar (frame/Inbox.tsx), and holds other things.
export function InboxList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const [tab, setTab] = useState<"open" | "later">("open");
  const model = buildInbox(sidebarLayoutEntries.value, now.value);
  const list = model[tab];
  const box = useRef<HTMLDivElement>(null);
  useSettledPress(box, tab);
  return <>
    <div class="sb-inbox-title">To do <span>{model.open.length + model.more.length}</span></div>
    <div class="sb-inbox-tabs" role="group" aria-label="To do list">
      <button type="button" aria-pressed={tab === "open"} onClick={() => setTab("open")}>Open</button>
      <button type="button" aria-pressed={tab === "later"} onClick={() => setTab("later")}>Later {model.later.length || ""}</button>
    </div>
    <div ref={box}>
    {list.map((e) => <InboxRow key={keyOf(e)} e={e} later={tab === "later"} onMenu={onMenu} />)}
    {tab === "open" && <MoreItems count={model.more.length}>{() => model.more.map((e) => <InboxRow key={keyOf(e)} e={e} later={false} onMenu={onMenu} />)}</MoreItems>}
    {!list.length && <div class="sb-empty">{tab === "open" ? "No open items." : "No snoozed items."}</div>}
    </div>
  </>;
}

type InboxRowProps = { e: SbEntry; later: boolean; onMenu: (m: MenuAt) => void };

function InboxRowImpl({ e, later, onMenu }: InboxRowProps) {
  const row = useRef<HTMLDivElement>(null);
  // As the other layouts' rows do (rows.tsx): the tab in front is in sight, after a restart too.
  useLayoutEffect(() => { if (e.selected) row.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [e.selected]);
  const detail = later && e.snoozeChange ? "When it changes" : later && e.snoozedUntil ? snoozeLabel(e.snoozedUntil, now.value) : rowSubtitle(e, now) || domainOf(e.url);
  return <div ref={row} class={`sb-inbox-row${e.selected ? " sel" : ""}`} data-entry={keyOf(e)} data-flip-key={keyOf(e)} data-redacted={e.redacted ? "true" : undefined}
    onContextMenu={(event) => { event.preventDefault(); onMenu({ e, x: event.clientX, y: event.clientY }); }}>
    <span class={`sb-inbox-dot${e.state?.unread ? " unread" : ""}`} aria-label={e.state?.unread ? "Unread" : undefined} />
    <button type="button" class="sb-inbox-open" title={[e.title, detail, engineLine(e)].filter(Boolean).join("\n")} aria-current={e.selected ? "true" : undefined} aria-label={[e.title, detail, pinnedRow(e) ? "pinned" : "", e.state?.unread ? "unread" : "", e.state?.audible ? "playing audio" : "", e.state?.loading ? "loading" : ""].filter(Boolean).join(", ")} onClick={() => void sidebarCommand(e, "activate")} onKeyDown={(event) => { if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom }); } }}>
      <EntryIcon e={e} /><span class="sb-inbox-text"><span>{e.title}</span>{detail && <small>{detail}</small>}</span>
      {e.state?.loading && <Icon name="clock" size={12} />}
      {e.state?.audible && <Icon name="speaker" size={12} />}
      {askingAway(e) && <AskMark line={askingAway(e)!} />}
      {!askingOf(e) && e.state?.badge !== undefined && e.state.badge !== 0 && <span class="sb-meta">{e.state.badge}</span>}
      {pinnedRow(e) && <PinMark />}
    </button>
    {!later && (e.kind === "tab" || e.kind === "session") && !isSynthetic(e) && <button type="button" class="sb-inbox-done" aria-label={`Done ${e.title} (close)`} title="Done (close)" onClick={() => void closeRow(e)}><Icon name="check" size={13} /></button>}
    {!later && <button type="button" class="sb-inbox-later" aria-label={`Snooze ${e.title}`} title="Snooze" onClick={(event) => { const r = event.currentTarget.getBoundingClientRect(); onMenu({ e, x: r.left, y: r.bottom + 4, snooze: true }); }}><Moon /></button>}
  </div>;
}

/** With hundreds of items a change in one leaves the others as they are. `onMenu` only opens the sidebar's one menu, so an older one does the same. */
const InboxRow = memo(InboxRowImpl, (a: InboxRowProps, b: InboxRowProps) => a.e === b.e && a.later === b.later);
