// "Over time" on Diagnostics. The page loads it only once it is there, and keeps its room meanwhile.
import { useEffect, useState } from "preact/hooks";
import type { Live } from "../live";
import type { OpenPart } from "../part/PartLink";
import { feedOf } from "./feed";
import type { TimelineCard } from "./TimelineCard";

let loaded: typeof TimelineCard | null = null;

/** `table`: More › Show charts as tables. Nothing without a record (`startTimeline`). */
export function Timeline({ live, table, openLibrary, openPart }: { live: Live; table: boolean; openLibrary?: () => void; openPart?: OpenPart }) {
  const feed = feedOf(live), [Card, setCard] = useState(() => loaded);
  useEffect(() => {
    if (!feed || Card) return;
    let here = true;
    void import("./TimelineCard").then((m) => { loaded = m.TimelineCard; if (here) setCard(() => m.TimelineCard); });
    return () => { here = false; };
  }, [feed, Card]);
  if (!feed) return null;
  if (!Card) return <section class="card" aria-label="Over time" aria-busy="true"><header class="card-h"><div><h2>Over time</h2></div></header><div class="chart-wait" /></section>;
  return <Card feed={feed} table={table} openLibrary={openLibrary} openPart={openPart} />;
}
