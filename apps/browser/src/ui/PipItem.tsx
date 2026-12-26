// "Picture in picture" in the page menu (Labs, Controls for what's playing, `labsPlayer`; player.ts). The menu asks the page as it
// opens, and the row is there only when a video plays and the page says it can: an engine that can't has no row. No page is read
// for it while the menu is closed or the switch is off.
import { useEffect, useState } from "preact/hooks";
import { MenuItem } from "@mini/kit";
import { settings } from "../state";

export function PipItem({ tabId, onDone }: { tabId: string; onDone: () => void }) {
  const on = settings.value.labsPlayer;
  const [pip, setPip] = useState<"can" | "on" | undefined>();
  useEffect(() => {
    let live = true;
    setPip(undefined);
    if (on) void import("../player").then((m) => m.pipOffer(tabId)).then((v) => { if (live) setPip(v); }).catch(() => {});
    return () => { live = false; };
  }, [tabId, on]);
  if (!on || !pip) return null;
  return (
    <MenuItem icon="pip" onClick={() => { onDone(); void import("../player").then((m) => m.togglePip(tabId, pip === "can")); }}>
      {pip === "on" ? "Leave picture in picture" : "Picture in picture"}
    </MenuItem>
  );
}
