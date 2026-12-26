// Going through the files of a list one after another in a narrow pane, where the list is away while a file is open. In a wide
// one the arrow keys do it, beside the list.
import { Button } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";

interface Row { path: string; kind: string }

/** The files before and after `open` in the order of the list, folders and what cannot be opened left out. Null when there is no other. */
export function neighbours<T extends Row>(rows: readonly T[], open: string | null): { at: number; of: number; before?: T; after?: T } | null {
  const files = rows.filter((row) => row.kind !== "dir" && !("blocked" in row && row.blocked) && !("gone" in row));
  const at = files.findIndex((row) => row.path === open);
  return at < 0 || files.length < 2 ? null : { at: at + 1, of: files.length, before: files[at - 1], after: files[at + 1] };
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function Through<T extends Row>({ rows, open, go }: { rows: readonly T[]; open: string | null; go: (row: T) => void }) {
  const near = neighbours(rows, open);
  const bar = useRef<HTMLElement>(null);
  const pressed = useRef(false);
  // The last step takes its own button away: the keyboard goes to the other one, not to the top of the page.
  useLayoutEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    const at = document.activeElement;
    if (!at || at === document.body || (at instanceof HTMLButtonElement && at.disabled)) bar.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus({ preventScroll: true });
  }, [open]);
  if (!near) return null;
  const step = (row: T | undefined, word: string) => <Button size="sm" kind="ghost" disabled={!row} label={row ? `${word} file, ${nameOf(row.path)}` : `${word} file`} title={row && nameOf(row.path)}
    onClick={() => { if (!row) return; pressed.current = true; go(row); }}>{word}</Button>;
  return <nav ref={bar} class="through" aria-label="Files in this list">
    {step(near.before, "Previous")}
    <span role="status"><span class="sr-only">{nameOf(open ?? "")}, </span>{near.at.toLocaleString("en-US")} of {near.of.toLocaleString("en-US")}</span>
    {step(near.after, "Next")}
  </nav>;
}
