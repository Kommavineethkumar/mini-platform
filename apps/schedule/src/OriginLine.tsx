// "From Notes: Launch plan": where an event (or the form for one) came from. Pressing it opens that thing again.
import { mini } from "@mini/sdk";
import { AppIcon, Icon, IconButton } from "@mini/kit";
import { followsSaid } from "./doing";
import { appName, opensWith, type AppHere, type Origin } from "./origin";

export function OriginLine({ origin, apps, beside, shared, still, onOpen, onRemove }: {
  origin: Origin; apps: AppHere[] | null;
  /** The title in sight above it, which this line does not say again. */
  beside: string;
  /** Others see the event; this line stays on this device. */
  shared?: boolean | undefined;
  /** Pressing it would leave a form that is not saved, so it only says it. */
  still?: boolean;
  onOpen: (origin: Origin) => void;
  onRemove?: (() => void) | undefined;
}) {
  // An event that follows another one here is not "from" an app.
  const follows = followsSaid(origin);
  const name = appName(origin.app, apps), how = still ? null : follows ? "back" : opensWith(origin, apps);
  const words = follows ? <><Icon name="cal" size={14} /><span class="t">{follows}</span></> : <>
    <AppIcon src={`${mini.hostUrl}/api/v1/apps/${encodeURIComponent(origin.app)}/icon`} size={14} fallback="link" />
    <span class="t">From {name}{origin.title.toLowerCase() === beside.trim().toLowerCase() ? "" : `: ${origin.title}`}</span>
  </>;
  return (
    <div class="origin-line">
      {how
        ? <button type="button" class="origin-open" title={follows ? "Open that event" : how === "back" ? `Open in ${name}` : "Open the page"} onClick={() => onOpen(origin)}>{words}<Icon name="right" size={12} /></button>
        : <span class="origin-open still">{words}</span>}
      {onRemove && <IconButton icon="x" size={12} label="Leave out where it came from" onClick={onRemove} />}
      {shared && !origin.everyone && <p class="when-said">Only you see this line.</p>}
    </div>
  );
}
