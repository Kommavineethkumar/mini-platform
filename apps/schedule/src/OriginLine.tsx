// "From Notes: Launch plan": where an event (or the form for one) came from. Pressing it opens that thing again.
import { Icon, IconButton } from "@mini/kit";
import { appName, opensWith, type AppHere, type Origin } from "./origin";

export function OriginLine({ origin, apps, shared, onOpen, onRemove }: {
  origin: Origin; apps: AppHere[] | null;
  /** Others see the event; this line stays on this device. */
  shared?: boolean;
  onOpen: (origin: Origin) => void;
  onRemove?: (() => void) | undefined;
}) {
  const name = appName(origin.app, apps), how = opensWith(origin, apps);
  const words = <span class="t">From {name}: {origin.title}</span>;
  return (
    <div class="origin-line">
      {how
        ? <button type="button" class="origin-open" title={how === "back" ? `Open in ${name}` : "Open the page"} onClick={() => onOpen(origin)}><Icon name="link" size={12} />{words}<Icon name="right" size={11} /></button>
        : <span class="origin-open still"><Icon name="link" size={12} />{words}</span>}
      {onRemove && <IconButton icon="x" size={12} label="Leave out where it came from" onClick={onRemove} />}
      {shared && <p class="when-said">Only you see this line.</p>}
    </div>
  );
}
