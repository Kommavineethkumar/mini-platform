// Calm-layout blocks for Portal pages: a Fold that keeps a less used part of a page closed until someone opens it (or
// something in it needs them), and ShowMore that shows the first few rows of a long list with "Show all (N)".
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Disclosure, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";

/** Where a fold's open state is remembered in this app's kv. */
export const foldKey = (id: string) => `portal.fold.${id}`;

// The last known choice per fold for this session. It answers when kv is missing or fails, and gives a fold that mounts
// again its state at once instead of flashing closed while kv is read.
const remembered = new Map<string, boolean>();

/** Test hook: forget every remembered choice. */
export function forgetFolds() { remembered.clear(); }

async function readKv(id: string): Promise<boolean | undefined> {
  try {
    const v = await mini.kv.get<boolean>(foldKey(id));
    return typeof v === "boolean" ? v : undefined;
  } catch {
    return undefined;
  }
}

async function writeKv(id: string, open: boolean) {
  try { await mini.kv.set(foldKey(id), open); } catch { /* kv unavailable: the in-memory choice stands for this session */ }
}

/** A fold's open state and its toggle. Open when `autoOpen` (something in it needs the person) or when they opened it
 *  last time. Opening because of `autoOpen` is not remembered; a person's own toggle is, per `id`. Closing an
 *  auto-opened fold keeps it closed for as long as the page is shown; a new `resetKey` (say, the open section) ends that,
 *  so a later link into the fold shows it again. */
export function useFold(id: string, autoOpen = false, resetKey?: string): [boolean, () => void] {
  const [saved, setSaved] = useState<boolean>(() => remembered.get(id) ?? false);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [resetKey]);

  useEffect(() => {
    let live = true;
    setSaved(remembered.get(id) ?? false);
    setDismissed(false);
    void readKv(id).then((v) => {
      if (!live || v === undefined) return;
      remembered.set(id, v);
      setSaved(v);
    });
    return () => { live = false; };
  }, [id]);

  const open = autoOpen ? !dismissed : saved;
  const toggle = useCallback(() => {
    const next = !open;
    remembered.set(id, next);
    setSaved(next);
    setDismissed(!next);
    void writeKv(id, next);
  }, [id, open]);
  return [open, toggle];
}

export interface FoldProps {
  /** Stable name for remembering the open state (`portal.fold.<id>`), also the base of the element ids. */
  id: string;
  title: ComponentChildren;
  /** One muted line under the title saying what is inside. */
  sub?: ComponentChildren;
  /** Something inside needs the person: show it open (without remembering that). */
  autoOpen?: boolean;
  children?: ComponentChildren;
}

/** A closed-by-default part of a page. Its children stay mounted while closed (hidden), so search, find-in-page and
 *  tests still reach them. */
export function Fold({ id, title, sub, autoOpen = false, children }: FoldProps) {
  const [open, toggle] = useFold(id, autoOpen);
  return (
    <Disclosure id={`fold-${id}`} class="portal-fold" title={title} sub={sub} open={open} onToggle={(next) => { if (next !== open) toggle(); }}>
      {children}
    </Disclosure>
  );
}

export interface ShowMoreProps {
  items: ComponentChildren[];
  /** How many show before "Show all". Default 5. */
  limit?: number;
}

/** The first `limit` items, then "Show all (N)" / "Show fewer". The rest stay mounted (hidden) while folded away. */
export function ShowMore({ items, limit = 5 }: ShowMoreProps) {
  const [all, setAll] = useState(false);
  if (items.length <= limit) return <>{items}</>;
  return (
    <>
      {items.slice(0, limit)}
      <div class="portal-showmore-rest" hidden={!all}>{items.slice(limit)}</div>
      <div class="portal-showmore">
        <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${items.length})`}</LinkButton>
      </div>
    </>
  );
}
