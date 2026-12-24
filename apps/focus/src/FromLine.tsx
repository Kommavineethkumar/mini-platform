// "From Notes: Launch plan": what a block is about, where another app sent it here. Pressing it opens that thing again.
import { AppIcon, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { appName, appsHere, opensWith, type AppHere, type Origin } from "./sentIn";

export function FromLine({ origin, beside, onRemove, onProblem }: { origin: Origin; /** The title in sight by it, which this line does not say again. */ beside: string; onRemove?: () => void; onProblem: (text: string) => void }) {
  // The apps here, for its name and for whether it can be opened. Until that is known, and where it cannot be, its id names it.
  const [apps, setApps] = useState<AppHere[] | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.resolve().then(() => mini.request<unknown>("GET", "/api/v1/apps?context=current")).then((list) => { if (alive) setApps(appsHere(list)); }, () => { /* named by its id */ });
    return () => { alive = false; };
  }, [origin.app]);
  const name = appName(origin.app, apps), how = opensWith(origin, apps);
  const open = () => {
    try {
      if (how === "back" && origin.back) mini.ui.openView({ app: origin.app, view: origin.back.view, params: origin.back.params });
      else if (origin.url) void mini.intents.send({ intent: "open.url", data: { url: origin.url } });
    } catch { onProblem(`Could not open ${name}.`); }
  };
  const words = <><AppIcon src={`${mini.hostUrl}/api/v1/apps/${encodeURIComponent(origin.app)}/icon`} size={14} fallback="link" /><span class="t">From {name}{origin.title.toLowerCase() === beside.trim().toLowerCase() ? "" : `: ${origin.title}`}</span></>;
  return <div class="from-line">
    {how
      ? <button type="button" class="sec-btn quiet from-open" title={how === "back" ? `Open in ${name}` : "Open the page"} onClick={open}>{words}<Icon name="right" size={11} /></button>
      : <span class="from-open still">{words}</span>}
    {onRemove && <button type="button" class="sec-btn quiet from-off" aria-label="Leave out where it came from" title="Leave out where it came from" onClick={onRemove}><Icon name="x" size={12} /></button>}
  </div>;
}
