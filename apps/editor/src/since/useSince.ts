// "It worked before": the files that changed since a command last passed, while they are on screen (SincePane.tsx) or set aside to
// edit one of them. All that the Editor's first load carries of it; nothing is read or kept until Terminal, or a run here, hands them over.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { SincePass } from "@mini/sdk/since-pass";

interface Now { pass: SincePass; path: string | null; /** Not on screen while one of the files is edited; the status bar has the way back. */ aside: boolean }

/** `other`: something else is open over the text, so this steps aside. */
export function useSince(other: boolean) {
  const [now, setNow] = useState<Now | null>(null), [stamp, setStamp] = useState(0);
  const fns = useMemo(() => ({
    show: (pass: SincePass) => setNow({ pass, path: pass.files[0]?.path ?? null, aside: false }),
    go: (path: string) => setNow((n) => n && { ...n, path }),
    aside: () => setNow((n) => n && !n.aside ? { ...n, aside: true } : n),
    resume: () => setNow((n) => n && { ...n, aside: false }),
    close: () => setNow(null),
    /** Files may have changed: what is on screen is read again. */
    refresh: () => setStamp((n) => n + 1),
  }), []);
  useEffect(() => { if (other) fns.aside(); }, [other, fns]);
  const { refresh } = fns, touched = useCallback(() => { if (now) refresh(); }, [now, refresh]);
  return { ...fns, refresh: touched, stamp, pass: now?.pass ?? null, path: now?.path ?? null, on: !!now && !now.aside, paused: !!now?.aside };
}
export type Since = ReturnType<typeof useSince>;
