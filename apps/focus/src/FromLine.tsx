// "From Notes: Launch plan": what a block is about, where another app sent it here. Pressing it opens that thing again.
import { AppIcon, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { appName, appsHere, opensWith, readOrigin, type AppHere, type Origin } from "./sentIn";

/** One question for all the lines that are drawn together. */
let asking: Promise<AppHere[] | null> | undefined;
const readApps = (): Promise<AppHere[] | null> => (asking ??= Promise.resolve().then(() => mini.request<unknown>("GET", "/api/v1/apps?context=current"))
  .then(appsHere, () => null /* named by its id */).finally(() => { asking = undefined; }));

export function FromLine({ origin, beside, small, onRemove, onProblem }: { origin: Origin; /** In a list: it names only the app. */ small?: boolean; /** The title in sight by it, which this line does not say again. */ beside: string; onRemove?: () => void; onProblem: (text: string) => void }) {
  // The apps here, for its name and for whether it can be opened. Until that is known, and where it cannot be, its id names it.
  const [apps, setApps] = useState<AppHere[] | null>(null);
  useEffect(() => {
    let alive = true;
    readApps().then((list) => { if (alive) setApps(list); });
    return () => { alive = false; };
  }, [origin.app]);
  const name = appName(origin.app, apps), how = opensWith(origin, apps);
  const open = () => {
    try {
      if (how === "back" && origin.back) mini.ui.openView({ app: origin.app, view: origin.back.view, params: origin.back.params });
      else if (origin.url) void mini.intents.send({ intent: "open.url", data: { url: origin.url } });
    } catch { onProblem(`Could not open ${name}.`); }
  };
  const words = <><AppIcon src={`${mini.hostUrl}/api/v1/apps/${encodeURIComponent(origin.app)}/icon`} size={14} fallback="link" /><span class="t">From {name}{origin.title.toLowerCase() === beside.trim().toLowerCase() || small ? "" : `: ${origin.title}`}</span></>;
  return <div class={`from-line${small ? " small" : ""}`}>
    {how
      ? <button type="button" class="sec-btn quiet from-open" title={how === "back" ? `Open in ${name}` : "Open the page"} aria-label={small ? `From ${name}, open ${origin.title}` : undefined} onClick={open}>{words}{!small && <Icon name="right" size={11} />}</button>
      : <span class="from-open still">{words}</span>}
    {onRemove && <button type="button" class="sec-btn quiet from-off" aria-label="Leave out where it came from" title="Leave out where it came from" onClick={onRemove}><Icon name="x" size={12} /></button>}
  </div>;
}

/** The same in the list of recent blocks, under one that came from somewhere. */
export function RecentFrom({ from, onProblem }: { from: unknown; onProblem: (text: string) => void }) {
  const origin = readOrigin(from);
  return origin && <FromLine origin={origin} beside="" small onProblem={onProblem} />;
}
