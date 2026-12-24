// One file against the last commit (Labs, `labsGitChanges`), in the Diff view's rows: "Last commit" under Diff, and a deleted
// file in the panel. The file is compared as it is on disk, so edits that are not saved are not in it, and the bar says so.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Empty, Spinner, Waiting } from "@mini/kit";
import type { DiffRow } from "../diff";
import { DiffView } from "../DiffView";
import { whyNot } from "./model";
import type { Compared, GitChanges } from "./useGitChanges";

const NONE: DiffRow[] = [];
/** What it is compared with, in words. */
const COMMIT = { since: "your last commit", failed: "Can't compare with your last commit" };

/** `stamp`: changes when the file on disk may have. `onRows`: the rows as they are shown, for the counts in the bar. `onShown`: all of what is shown, or undefined while nothing is. */
export function CommitDiff({ git, path, from, name, stamp, onRows, onShown, words = COMMIT }: { git: Pick<GitChanges, "compare" | "head">; path: string; from?: string; name: string; stamp: unknown; onRows?(rows: DiffRow[]): void; onShown?(now: Compared | undefined): void; words?: typeof COMMIT }) {
  const [got, setGot] = useState<{ path: string; now?: Compared; error?: string } | null>(null);
  const [tries, again] = useState(0);
  const told = useRef(onRows); told.current = onRows;
  const showing = useRef(onShown); showing.current = onShown;
  useEffect(() => {
    let here = true;
    // What is shown stays while the same file is read again.
    setGot((g) => (g?.path === path && !g.error ? g : null));
    git.compare(path, from).then((now) => { if (here) setGot({ path, now }); }, (e: unknown) => { if (here) setGot({ path, error: whyNot(e).words }); });
    return () => { here = false; };
  }, [git.compare, git.head, path, from, stamp, tries]);
  const now = got?.path === path ? got.now : undefined, rows = now?.rows ?? NONE;
  useEffect(() => { told.current?.(rows); return () => told.current?.(NONE); }, [rows]);
  useEffect(() => { showing.current?.(now); return () => showing.current?.(undefined); }, [now]);

  if (got?.path !== path) return <Waiting class="center"><Spinner color="var(--muted)" /></Waiting>;
  if (!now) return <div class="center"><Empty icon="warn" title={words.failed} sub={got.error} action={<Button size="sm" icon="refresh" onClick={() => again((n) => n + 1)}>Try again</Button>} /></div>;
  if (rows.length) return <DiffView rows={rows} note={now.note} label={`Changes to ${name} since ${words.since}`} />;
  return <div class="center"><Empty icon="check" title={now.title ?? `No changes since ${words.since}`} sub={now.note} /></div>;
}
