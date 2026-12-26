// May somebody else see the screen now: Presenting is on, the screen is shared, or Glance-safe is up. The launcher then names nothing
// that only the person may see (onlyYours.ts).
import { useEffect, useState } from "preact/hooks";
import { api } from "../../api/client";
import { presenting, shieldFromGlance } from "../../state/audience";
import { audienceSettings } from "../../state/audienceModel";
import { screenShared } from "../../state/glanceSafeStore";

/** The floating launcher hears no change of Presenting, so it reads it as it is shown, and hides until it knows. */
export function useOthersLook(standalone: boolean, opening: number): boolean {
  const [seen, setSeen] = useState<{ opening: number; hide: boolean } | null>(null);
  useEffect(() => {
    if (!standalone) return;
    let live = true;
    api.coreSettings().then((s) => { if (live) setSeen({ opening, hide: audienceSettings(s).presenting }); }).catch(() => {});
    return () => { live = false; };
  }, [standalone, opening]);
  return presenting.value || shieldFromGlance.value || screenShared.value || (standalone && (seen?.opening !== opening || seen.hide));
}
