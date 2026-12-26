// The row Capital was opened at (`rowFromParams`, core.ts): the list drops its search and filters so they cannot hide it,
// then it comes into view and takes the focus, so the keyboard goes on from there and a screen reader says it.
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { ShownRow } from "./core";

export function useShownRow(list: RefObject<HTMLElement>, asked: ShownRow | null | undefined, rows: readonly { id: string }[], clearFilters: () => void): void {
  const done = useRef<ShownRow | null>(null);
  const there = !!asked && rows.some((r) => r.id === asked.id);
  useEffect(() => { if (asked) clearFilters(); }, [asked]);
  useEffect(() => {
    if (!asked || !there || done.current === asked) return;
    const row = [...(list.current?.querySelectorAll<HTMLElement>("article[data-row]") ?? [])].find((a) => a.dataset.row === asked.id);
    if (!row) return;
    done.current = asked;
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: "nearest" });
  }, [asked, there]);
}
