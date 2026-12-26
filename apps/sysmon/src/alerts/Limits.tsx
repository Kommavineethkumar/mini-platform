// "Limits" on Diagnostics, under "Over time". Loaded only once it is there, as the record is.
import { useEffect, useState } from "preact/hooks";
import type { Live } from "../live";
import type { MiniPage } from "../core/advice";
import type { OpenPart } from "../part/PartLink";
import { feedOf } from "../timeline/feed";
import { alertsOf } from "./feed";
import type { LimitsCard } from "./LimitsCard";

let loaded: typeof LimitsCard | null = null;

export interface LimitsProps { live: Live; openPage?: (page: MiniPage) => void; openLibrary?: () => void; openPart?: OpenPart; /** Hands Recipes the look once a week (core/watch.ts). */ weekly?: () => void }

export function Limits(props: LimitsProps) {
  const alerts = alertsOf(feedOf(props.live)), [Card, setCard] = useState(() => loaded);
  useEffect(() => {
    if (!alerts || Card) return;
    let here = true;
    void import("./LimitsCard").then((m) => { loaded = m.LimitsCard; if (here) setCard(() => m.LimitsCard); });
    return () => { here = false; };
  }, [alerts, Card]);
  if (!alerts) return null;
  if (!Card) return <section class="card" aria-label="Limits" aria-busy="true"><header class="card-h"><div><h2>Limits</h2></div></header></section>;
  return <Card alerts={alerts} {...props} />;
}
