// The launcher's side of "Sort into your apps": when its row is offered, what stands beside it, and the view it opens
// (picker/SortPlace.tsx). sortRead.ts reads the words, sortRun.ts puts them. Nothing is sent and nothing is made before Return.
import * as MINI from "@mini/types/appIds";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import { Icon } from "@mini/kit";
import { protection, showsLock } from "../../state/lock";
import { dateOrder, type Reading } from "../../state/quickAdd";
import type { PaletteItem } from "../../state/rank";
import { activeWorkspaceId } from "../../state/store";
import type { RowAction } from "../picker/Actions";
import type { Place, PlaceHost } from "../picker/Place";
import { formatRelativeTime } from "./system";
import { PLACES, packed, placeFor, placesSaid, sortOffer, type SortPart } from "./sortRead";
import { LAST_SORT_MS, lastSort, startSort, type SortSession } from "./sortRun";
import { EXCERPT } from "./sortWords";
import "./sortOpen.css";

const AGENT_APP = MINI.agent, ROW_ID = "sort:text", LAST_ID = "sort:last";
export const SORT_TITLE = "Sort into your apps";
/** The rows beside the list; more are counted. */
const SHOWN = 6;
const NONE: PaletteItem[] = [];

interface SortItem { parts: SortPart[]; /** A model reads what is not clear. */ asks: boolean }
export const sortOf = (it: PaletteItem | undefined): SortItem | null => (it?.id === ROW_ID ? (it.data as SortItem) : null);
export const sortVerb = (it: PaletteItem | undefined): string | null => {
  const parts = sortOf(it)?.parts;
  return it?.id === LAST_ID ? "open it" : !parts ? null : parts.length > 1 ? "sort it" : "add it";
};

export interface SortDeps { on: boolean; q: string; actions: readonly ActionInfo[]; agentId?: string }
export interface SortOpen { host: PlaceHost; push: (p: Place) => void; /** The words are in their apps now: the field is emptied, so a second Return never sorts them twice. */ clear: () => void }

let order: ReturnType<typeof dateOrder> | null = null;
const count = (n: number): string => (n === 1 ? "1 thing" : `${n} things`);

export function useSort({ on, q, actions, agentId }: SortDeps) {
  // A single-line field drops the line breaks of what is pasted, and with them which words belong together. The text is kept
  // beside the field as it was copied, for as long as the field still holds it.
  const pasted = useRef<{ flat: string; raw: string } | null>(null);
  if (!q) pasted.current = null;
  const held = pasted.current, text = held && q.includes(held.flat) ? q.replace(held.flat, () => held.raw) : q;
  const shut = showsLock(protection.value), ws = activeWorkspaceId.value;
  useEffect(() => { if (shut) lastSort.value = null; }, [shut]);

  const find = useMemo(() => { const byId = new Map(actions.map((a) => [a.id, a])); return (id: string) => byId.get(id); }, [actions]);
  const offer = useMemo(() => {
    if (!on || shut || !text.trim()) return null;
    order ??= dateOrder();
    const r: Reading = { now: Date.now(), order };
    return sortOffer(text, r, find);
  }, [on, shut, text, find]);
  const item = useMemo((): PaletteItem | null => {
    if (!offer) return null;
    const { parts } = offer, unsure = parts.some((p) => !p.sure), asks = unsure && agentId === AGENT_APP, one = parts.length === 1 ? parts[0] : undefined;
    const data: SortItem = { parts, asks };
    if (one?.sure) return { id: ROW_ID, kind: "verb", title: `Add to ${PLACES[placeFor(one, find)].name}: ${EXCERPT(one.title, 48)}`, sub: "You can move it or undo it", icon: PLACES[placeFor(one, find)].icon, data };
    const known = parts.filter((p) => p.sure), where = placesSaid(asks ? known : packed(parts), find);
    return { id: ROW_ID, kind: offer.lead ? "verb" : "agent", title: SORT_TITLE, sub: [where, asks ? (known.length ? "AI reads the rest" : "AI reads it") : ""].filter(Boolean).join(". "), icon: "layers", data };
  }, [offer, find, agentId]);

  // The same lists for as long as the row is the same: the launcher ranks everything again when they change.
  const lead = useMemo(() => (item && offer?.lead ? [item] : NONE), [item, offer]), after = useMemo(() => (item && !offer?.lead ? [item] : NONE), [item, offer]);

  const start = (parts: readonly SortPart[], asks: boolean, d: SortOpen): void => {
    const session = startSort(parts, { find, ...(asks && agentId ? { agentId } : {}) });
    lastSort.value = { session, at: Date.now(), workspace: ws };
    d.clear();
    view(session, d);
  };
  const view = (session: SortSession, d: SortOpen): void => d.push({ kind: "sort", title: "Sorted into your apps", icon: "layers", session, find });
  const kept = lastSort.value, last = kept && !shut && kept.workspace === ws && Date.now() - kept.at < LAST_SORT_MS ? kept : null;

  return {
    /** Several things: the words are no single event or reminder, whatever else could be read into them. */
    several: !!offer?.lead && offer.parts.length > 1,
    /** Leads the list, over the row for a single event or reminder. */
    lead,
    /** Words that Mini alone makes nothing of: after the ways to ask. */
    after,
    /** What was sorted a moment ago, found by its words. */
    last: last ? [{ id: LAST_ID, kind: "view" as const, title: "What you sorted last", sub: `${count(last.session.rows.peek().length)}, ${formatRelativeTime(last.at, Date.now())}`, icon: "layers", keywords: ["undo", "move", "sort", "sorted", "apps"] }] : NONE,
    run: (it: PaletteItem, d: SortOpen): boolean => {
      if (it.id === LAST_ID) { if (last) view(last.session, d); return true; }
      const s = sortOf(it);
      if (s) start(s.parts, s.asks, d);
      return !!s;
    },
    menu: (it: PaletteItem, d: SortOpen): RowAction[] => {
      const s = sortOf(it);
      return s?.asks ? [{ id: "sort-alone", title: "Sort without AI", icon: "layers", run: () => start(s.parts, false, d) }] : [];
    },
    /** Puts pasted lines in the field as one, and keeps them as they were. */
    paste: (e: ClipboardEvent): void => {
      const raw = e.clipboardData?.getData("text/plain") ?? "", field = e.currentTarget as HTMLInputElement;
      if (!/\S[^\S\n]*\r?\n\s*\S/.test(raw)) return;
      e.preventDefault();
      const flat = raw.trim().replace(/\s*\r?\n\s*/g, " ");
      pasted.current = { flat, raw: raw.trim() };
      // The browser's own way, so ⌘Z takes the paste out again.
      if (document.execCommand?.("insertText", false, flat)) return;
      field.setRangeText(flat, field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, "end");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
  };
}

/** Beside the row: each part and where it goes, and what is sent to a model, if anything is. */
export function SortDetail({ item, find }: { item: SortItem; find: (id: string) => ActionInfo | undefined }) {
  const parts = packed(item.parts), more = parts.length - SHOWN;
  return (
    <div class="lp-detail pal-quick pal-sort">
      <ul>{parts.slice(0, SHOWN).map((p) => {
        const to = p.sure ? PLACES[placeFor(p, find)] : item.asks ? { icon: "agent", name: "Not clear yet" } : PLACES.note;
        return <li key={p.id}><Icon name={to.icon} size={14} /><span class="t">{EXCERPT(p.sure ? p.title : p.text, 70)}</span><span class="muted">{to.name}</span></li>;
      })}</ul>
      {more > 0 && <p class="muted pal-quick-line">And {more} more.</p>}
      {(item.asks || parts.length > 1) && <p class="muted pal-quick-line">{item.asks ? "Sends the text to your AI model to read what is not clear. What stays unclear is kept in Notes." : "You can move each one, or undo it, afterwards."}</p>}
    </div>
  );
}
