// Where a card came from, for a picture another app sent into the session ("Send to…", sentIn.ts): one quiet chip under it that opens
// the picture itself again. A page's address goes into the session's room (`from:<card>`), so everyone in the session can open it. A
// file's path, or a PDF's, is about this computer: it stays on this device, against the card, and only this person sees the chip
// (docs/design/sources.md).
import { createContext } from "preact";
import { useCallback, useContext, useEffect, useMemo, useState } from "preact/hooks";
import { mini, parseSource, sourceLabel, sourceOpenLabel, sourceView, type SourceRef } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { cardFromId, type CardFrom } from "./cardFromItems";
import type { Item, Person } from "./model";
import type { Room } from "./rooms";

export const CARD_SOURCES_KEY = "mini.creative.cardsources.v1";
export const CARD_SOURCES_MAX = 300;
interface Row { session: string; card: string; source: SourceRef; at: number }

export function readCardSources(stored: unknown): Row[] {
  const s = stored as { v?: unknown; rows?: unknown } | null | undefined;
  if (!s || typeof s !== "object" || s.v !== 1 || !Array.isArray(s.rows)) return [];
  return s.rows.slice(-CARD_SOURCES_MAX).flatMap((r: Partial<Row> | null): Row[] => {
    const source = parseSource(r?.source);
    return r && source && typeof r.session === "string" && typeof r.card === "string" && typeof r.at === "number" ? [{ session: r.session, card: r.card, source, at: r.at }] : [];
  });
}
export const keepCardSource = (rows: readonly Row[], add: Row): { v: 1; rows: Row[] } => ({
  v: 1, rows: [...rows.filter((r) => r.session !== add.session || r.card !== add.card), add].slice(-CARD_SOURCES_MAX),
});

const Sources = createContext<ReadonlyMap<string, SourceRef>>(new Map());
export const CardSourcesProvider = Sources.Provider;

const ICON: Record<SourceRef["kind"], string> = { page: "globe", document: "book", file: "image", note: "note", chat: "agent" };

/** The chip under a card, or nothing for a card that came from nowhere else. */
export function CardFromChip({ id }: { id: string }) {
  const from = useContext(Sources).get(id);
  if (!from) return null;
  const open = () => {
    try { mini.ui.openView(sourceView(from) as Parameters<typeof mini.ui.openView>[0]); } catch (e) { mini.ui.toastError?.(`It could not be opened: ${e instanceof Error ? e.message : String(e)}`); }
  };
  return (
    <button type="button" class="card-task" title={`From ${sourceLabel(from)}`} aria-label={`${sourceOpenLabel(from)}. From ${sourceLabel(from)}`} onClick={open}>
      <Icon name={ICON[from.kind]} size={12} /><span class="ell">{sourceOpenLabel(from)}</span>
    </button>
  );
}

/** Each card's place, and how a new one is kept. */
export function useCardSources(session: string, entries: readonly { id: string; value: Item }[]): {
  of: ReadonlyMap<string, SourceRef>; keep: (room: Room<Item>, card: string, source: SourceRef, by: Person) => void;
} {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => mini.kv.get(CARD_SOURCES_KEY)).then((s) => { if (live) setRows(readCardSources(s)); }, () => { /* no chip for what only this device knew */ });
    return () => { live = false; };
  }, [session]);
  const shared = useMemo(() => entries.flatMap((e) => (e.value.t === "from" ? [e.value] : [])), [entries]);
  const of = useMemo(() => {
    const out = new Map<string, SourceRef>();
    for (const r of rows) if (r.session === session) out.set(r.card, r.source);
    for (const f of shared) { const s = parseSource({ kind: "page", url: f.url, title: f.title }); if (s) out.set(f.card, s); }
    return out;
  }, [rows, shared, session]);
  const keep = useCallback((room: Room<Item>, card: string, source: SourceRef, by: Person) => {
    const at = Date.now();
    if (source.kind === "page") {
      const value: CardFrom = { t: "from", card, url: source.url, ...(source.title ? { title: source.title } : {}), by, at };
      void room.update(cardFromId(card), value).catch(() => { /* the card is there; only its way back is missing */ });
      return;
    }
    const row: Row = { session, card, source, at };
    setRows((was) => [...was, row]);
    void Promise.resolve().then(() => mini.kv.get(CARD_SOURCES_KEY)).then((s) => mini.kv.set(CARD_SOURCES_KEY, keepCardSource(readCardSources(s), row))).catch(() => { /* kept until this pane closes */ });
  }, [session]);
  return { of, keep };
}
