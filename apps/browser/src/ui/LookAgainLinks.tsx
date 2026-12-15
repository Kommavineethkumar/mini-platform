// Look again (Labs), the links on a page (browse.html#look-again: "every visited link … on any page"): when pages this page links
// to hold changes the person has not looked at, a chip by the address bar says "3 linked pages changed" (src/lookAgainLinks.ts finds
// them). Pressing it opens a short list under the toolbar, a named region that takes focus: each row is the link's words and
// "2 changes since Tue". Enter or a click opens that page here at the change (the diff and the marks, as from the address bar);
// ⌘ or Ctrl (or Shift) opens it at the change in a new tab; Option opens it as it is now. The arrow keys move between rows;
// Escape closes the list and hands focus back to the chip.
//
// Nothing renders with the switch off, in a private or Agent tab, or when no linked page changed. Nothing is drawn in the page.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Chip, Icon, IconButton } from "@mini/kit";
import { normalisePageUrl } from "../core/lookAgain";
import { barChipText } from "../core/lookAgainBar";
import { linkName, linkOpenHow, linkRowLabel, linksChipText, linksChipTitle, type LinkChange, type LinkOpen } from "../core/lookAgainLinks";
import { closeLinks, linkChangesFor, linkOpened, linksPanel, openLinks } from "../lookAgainLinks";
import type { Tab } from "../core/types";
import { tabs } from "../state";

type LinksTab = Pick<Tab, "id" | "url" | "private" | "agent" | "profile" | "openedAt"> | null | undefined;

const linksChipId = (tabId: string) => `lal-tab-${tabId}`;

export function LookAgainLinksChip({ tab }: { tab: LinksTab }) {
  const l = linkChangesFor(tab);
  if (!tab || !l) return null;
  const n = l.rows.length;
  const open = linksPanel.value === tab.id;
  const text = linksChipText(n);
  return (
    <Chip id={linksChipId(tab.id)} class="la-chip lal-chip" size="sm" icon="link" label={text} title={linksChipTitle(n)} expanded={open}
      onClick={() => (open ? closeLinks() : openLinks(tab.id))}>{text}</Chip>
  );
}

export function LookAgainLinksPanel({ tab, onOpen, now = Date.now }: {
  tab: LinksTab;
  /** For a new tab only, return its id while the originating workspace/project still applies. */
  onOpen: (url: string, how: LinkOpen) => void | Promise<string | undefined>;
  now?: () => number;
}) {
  const l = linkChangesFor(tab);
  const open = !!l && !!tab && linksPanel.value === tab.id;
  const ref = useRef<HTMLElement>(null);
  const scope = open && l ? JSON.stringify([l.tabId, l.url, l.profile]) : null;
  const shownScope = useRef<string | null>(null);
  const pending = useRef(new Set<LinkChange>());
  useLayoutEffect(() => {
    const opened = pending.current;
    return () => opened.clear();
  }, []);
  const doc = ref.current?.ownerDocument;
  const focusedRow = doc?.activeElement;
  const lostIndex = open && scope === shownScope.current && focusedRow?.matches(".lal-row")
    ? [...(ref.current?.querySelectorAll(".lal-row") ?? [])].indexOf(focusedRow) : -1;
  useLayoutEffect(() => {
    shownScope.current = scope;
    // A local forget can remove the focused row while the same list stays open. Keep the keyboard in that list.
    if (!doc || !tab || lostIndex < 0 || focusedRow?.isConnected || doc.activeElement !== doc.body ||
        tabs.peek().activeId !== tab.id || linksPanel.peek() !== tab.id) return;
    const rows = ref.current?.querySelectorAll<HTMLElement>(".lal-row");
    if (rows?.length) rows[Math.min(lostIndex, rows.length - 1)]?.focus();
  });
  useEffect(() => { if (open) ref.current?.querySelector<HTMLElement>(".lal-row")?.focus(); }, [open]);
  if (!open || !l || !tab) return null;
  const t = now();
  const close = () => {
    if (linksPanel.peek() !== tab.id || tabs.peek().activeId !== tab.id) return;
    const id = linksChipId(tab.id);
    const trigger = document.getElementById(id);
    const previous = document.activeElement;
    const restoring = previous === document.body || ref.current?.contains(previous);
    closeLinks();
    if (!trigger || !restoring) return;
    setTimeout(() => {
      const current = tabs.peek();
      const active = document.activeElement;
      if (linksPanel.peek() !== null || current.activeId !== tab.id || !trigger.isConnected || trigger.id !== id ||
          (active !== previous && active !== document.body)) return;
      const next = linkChangesFor(current.tabs.find(candidate => candidate.id === tab.id));
      if (next?.url === l.url && next.profile === l.profile) trigger.focus();
    }, 0);
  };
  const go = (r: LinkChange, how: LinkOpen) => {
    const before = tabs.peek();
    const origin = before.tabs.find(current => current.id === tab.id);
    if (linksPanel.peek() !== tab.id || before.activeId !== tab.id || !origin ||
        origin.openedAt !== tab.openedAt || !linkChangesFor(origin)?.rows.includes(r)) return;
    if (how !== "newTab") {
      closeLinks();
      void onOpen(r.url, how);
      return;
    }
    const opened = pending.current;
    if (opened.has(r)) return;
    opened.add(r);
    closeLinks();
    void (async () => {
      try {
        const id = await onOpen(r.url, how);
        if (!id || !opened.has(r) || before.tabs.some(t => t.id === id)) return;
        const after = tabs.peek().tabs;
        const target = after.find(t => t.id === id);
        const source = after.find(t => t.id === origin.id);
        if (!target || target.private || target.agent || target.peek || target.profile !== origin.profile ||
            normalisePageUrl(target.url) !== r.url || !source || source.openedAt !== origin.openedAt ||
            !linkChangesFor(source)?.rows.includes(r)) return;
        linkOpened(origin.id, r.url);
      } catch { /* No confirmed new tab: retain the exact row so a later deliberate action can open it. */ }
      finally { opened.delete(r); }
    })();
  };
  const move = (from: HTMLElement, d: number | "first" | "last") => {
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>(".lal-row") ?? [])];
    const i = rows.indexOf(from);
    const to = d === "first" ? 0 : d === "last" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, i + d));
    rows[to]?.focus();
  };
  return (
    <section ref={ref} class="la-panel lal-panel" aria-label="Linked pages that changed" tabIndex={-1}
      data-mini-region="look-again-links" data-mini-region-label="Linked pages that changed"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) close(); } }}>
      <div class="la-head">
        <Icon name="link" size={14} />
        <span class="la-title">{linksChipText(l.rows.length)}</span>
        <IconButton icon="x" label="Close linked pages" onClick={close} />
      </div>
      <ul class="la-list">
        {/* The lookup is already bounded; every page named by the count has a row in the scrollable panel. */}
        {l.rows.map((r) => (
          <li key={r.url}>
            <button type="button" class="lal-row" title={`${r.url}\n${linkRowLabel(r, t)}. Click opens it at the change; ⌘-click in a new tab; Option-click as it is now.`}
              aria-label={linkRowLabel(r, t)}
              onClick={(e) => go(r, linkOpenHow({ alt: e.altKey, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey }))}
              onKeyDown={(e) => {
                if (e.isComposing || e.keyCode === 229) return;
                if (e.key === "ArrowDown") { e.preventDefault(); move(e.currentTarget, 1); }
                else if (e.key === "ArrowUp") { e.preventDefault(); move(e.currentTarget, -1); }
                else if (e.key === "Home") { e.preventDefault(); move(e.currentTarget, "first"); }
                else if (e.key === "End") { e.preventDefault(); move(e.currentTarget, "last"); }
                else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) go(r, linkOpenHow({ alt: e.altKey, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey })); }
              }}>
              <span class="lal-name">{linkName(r)}</span>
              <span class="lal-count">{barChipText(r.change, t)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div class="la-foot">
        <p class="la-foot-t">Counted from text kept on this device. Nothing was fetched, and nothing is shown to the page. Enter opens at the change, ⌘Enter in a new tab, Option-Enter as it is now.</p>
      </div>
    </section>
  );
}
