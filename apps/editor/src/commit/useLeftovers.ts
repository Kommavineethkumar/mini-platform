// The last look before a commit (leftovers.ts), followed while the Changes view shows: looked at again when git was asked again, and
// once more on the press of Commit, when what is about to go in has been saved. It holds a commit back only to ask about a password
// or a key, and only once. A look that fails or takes long says nothing and stops nothing.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CommitHost, CommitState } from "./job";
import { type Finding, leftovers } from "./leftovers";
import type { Change } from "./model";
import { readAdded } from "./readAdded";
import type { ViewMemory } from "./useCommit";

/** The counts and the list come one after the other: look once they have settled. */
const SETTLE_MS = 120;
/** The press waits this long at most. */
const MOST_WAIT_MS = 4_000;
const NONE: ReadonlySet<string> = new Set();

export interface Leftovers {
  /** Of the ticked files, without what was waved off. */
  list: Finding[];
  /** Files that could not be looked through. */
  missed: number;
  fine(f: Finding): void;
  /** What the press of Commit asks about; null when it asks nothing. */
  asking: Finding[] | null;
  /** Counts the presses while it asks. */
  pressed: number;
  again(): void;
  check(chosen: readonly Change[]): Promise<boolean>;
  anyway(): void;
  cancel(): void;
  done(): void;
}

export function useLeftovers(host: CommitHost, s: CommitState, chosen: readonly Change[], memory: ViewMemory): Leftovers {
  const [found, setFound] = useState<{ all: Finding[]; missed: number }>({ all: [], missed: 0 });
  const [fine, paintFine] = useState<ReadonlySet<string>>(memory.fine ?? NONE);
  const [ask, setAsk] = useState<Finding[] | null>(null);
  const [pressed, setPressed] = useState(0);
  const turn = useRef(0), gone = useRef(false);
  const now = useRef(fine);
  const setFine = useCallback((next: ReadonlySet<string>) => { memory.fine = next; now.current = next; paintFine(next); }, [memory]);
  useEffect(() => () => { gone.current = true; }, []);
  useEffect(() => {
    if (!s.changes.length) { turn.current++; setFound({ all: [], missed: 0 }); return; }
    if (!s.counted || s.busy) return;
    const at = ++turn.current, t = setTimeout(() => {
      readAdded(host, s, s.changes).then((r) => { if (at === turn.current && !gone.current) setFound({ all: leftovers(r.files), missed: r.missed }); }, () => { /* nothing to say then */ });
    }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [s.changes, s.counted, s.busy, host]);

  const list = useMemo(() => {
    const paths = new Set(chosen.map((c) => c.path));
    return found.all.filter((f) => !fine.has(f.id)).flatMap((f) => {
      if (!f.files) return paths.has(f.path) ? [f] : [];
      const files = f.files.filter((p) => paths.has(p));
      return files.length ? [files.length === f.files.length ? f : { ...f, files }] : [];
    });
  }, [found, fine, chosen]);
  // Taken out of the file, or the file out of the commit: there is nothing left to ask.
  const asking = ask?.filter((f) => list.some((x) => x.id === f.id)) ?? null;
  useEffect(() => { if (ask && !asking?.length) setAsk(null); }, [ask, asking?.length]);

  const check = useCallback(async (files: readonly Change[]): Promise<boolean> => {
    const at = ++turn.current;
    let late: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([readAdded(host, host.state(), files).catch(() => null), new Promise<null>((ok) => { late = setTimeout(() => ok(null), MOST_WAIT_MS); })]);
    clearTimeout(late);
    if (!r || gone.current) return true;
    const all = leftovers(r.files), secret = all.filter((f) => f.secret && !now.current.has(f.id));
    if (!secret.length) return true;
    if (at === turn.current) setFound({ all, missed: r.missed });
    setAsk(secret);
    return false;
  }, [host]);

  return {
    list, missed: found.missed, asking: asking?.length ? asking : null, pressed, check,
    fine: (f) => setFine(new Set([...now.current, f.id])),
    again: () => setPressed((n) => n + 1),
    anyway: () => { if (ask) setFine(new Set([...now.current, ...ask.map((f) => f.id)])); setAsk(null); },
    cancel: () => setAsk(null),
    done: () => setFine(NONE),
  };
}
