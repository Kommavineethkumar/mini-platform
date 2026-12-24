// Lines you can work with (Labs, `labsLines`), the Editor's half: whether the panel is open, for which file, and the line in the
// status bar that says what was done.
import { useCallback, useEffect, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { lazyModule } from "../lazy";

export const LazyLinesPanel = lazyModule(() => import("./LinesPanel").then((m) => m.LinesPanel));
/** How long the status bar says what was done. */
const SAID_MS = 8_000;

/** `front`: the file in front. `other`: another panel is open over the text, which takes this one's place. */
export function useLines(front: string | null, other: boolean) {
  const on = useLabSwitch("labsLines");
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState<{ path: string | null; words: string } | null>(null);
  useEffect(() => { if (!on || other || open !== front) setOpen(null); }, [on, other, front]);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(t);
  }, [said]);
  return {
    on,
    open: on && open !== null && open === front,
    show: useCallback(() => setOpen(front), [front]),
    close: useCallback(() => setOpen(null), []),
    say: useCallback((words: string) => setSaid({ path: front, words }), [front]),
    said: on && said?.path === front ? said.words : null,
  };
}
