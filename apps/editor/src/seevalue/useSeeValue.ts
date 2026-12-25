// See a value when it runs (Labs, `labsSeeValue`): all of it (desk.ts) loads with its switch. Off, nothing of it is there.
import { useEffect, useRef, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import type { SeeValueDesk, SeeValueParts } from "./desk";

export type SeeValue = { desk: SeeValueDesk; Views: typeof import("./Views")["SeeValueViews"] };

/** `front`: the file in front. `tabs`: the open files, others with every save. */
export function useSeeValue(parts: SeeValueParts, front: string | null, tabs: readonly { path: string; lang: unknown }[]): SeeValue | null {
  const on = useLabSwitch("labsSeeValue"), now = useRef(parts), [seen, setSeen] = useState<SeeValue | null>(null);
  now.current = parts;
  useEffect(() => {
    if (!on) return;
    let made: SeeValueDesk | null = null, gone = false;
    void Promise.all([import("./desk"), import("./Views")]).then(([m, v]) => { if (gone) return; made = m.seeValueDesk(() => now.current); setSeen({ desk: made, Views: v.SeeValueViews }); }, () => { /* the next flip of the switch tries again */ });
    return () => { gone = true; made?.leave(); setSeen(null); };
  }, [on]);
  const lang = tabs.find((t) => t.path === front)?.lang;
  useEffect(() => { seen?.desk.arrive(); }, [seen, front, lang]);
  useEffect(() => { seen?.desk.paint(); }, [seen, tabs]);
  return seen;
}
