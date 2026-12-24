// Has the linked price pages looked at while Bills is open: when it opens or comes back into sight, and when a page was linked or its
// price is to be chosen again. Reading takes a moment, so the list is there first and follows. Without a Browser that can watch pages
// nothing about them is offered.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Overview } from "./outlook";
import { bills } from "./useBills";

const BROWSER = "dev.mini.browser";

/** True while there is a Browser that looks at the pages. */
export function usePrices(list: Overview | null, reload: () => Promise<void>): boolean {
  const [there, setThere] = useState(false), busy = useRef(false), more = useRef(false);
  const look = async () => {
    // A page linked while another is read has its turn right after.
    if (busy.current) { more.current = true; return; }
    busy.current = true;
    try {
      do {
        more.current = false;
        const apps = await mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current");
        if (!apps.some((a) => a?.id === BROWSER && a.enabled !== false)) { setThere(false); break; }
        const r = await bills.call("bills.price.look.v1", {});
        setThere(r.there);
        if (r.looked) await reload();
      } while (more.current);
    } catch { /* the pages wait for the next time */ } finally { busy.current = false; }
  };
  const latest = useRef(look);
  latest.current = look;
  // What was chosen or linked, not what a look found: that must not start another.
  const pages = list?.bills.flatMap((b) => (b.pricePage ? [`${b.pricePage.url} ${b.pricePage.state === "waiting" && !b.pricePage.trouble}`] : [])).sort().join("\n");
  useEffect(() => { if (pages !== undefined) void latest.current(); }, [pages, list?.today]);
  useEffect(() => mini.on("visibility", (visible) => { if (visible) void latest.current(); }), []);
  return there;
}
