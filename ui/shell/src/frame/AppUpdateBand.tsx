// SHL-02: a band-level Mini update mark. The host's scheduled check (state/appUpdate.ts) already knows when a newer
// Mini exists; this shows one icon in the top band while it does, and opens Settings › About where the release link is.
// Nothing new is fetched or sent: it only reads the status the shell already holds.
import { IconButton } from "@mini/kit";
import { appUpdate } from "../state/appUpdate";
import { openCore } from "../state/store";

export function appUpdateBandLabel(version: string): string {
  return `Mini ${version} is available. Open About`;
}

export function AppUpdateBand() {
  const next = appUpdate.value?.available;
  if (!next) return null;
  return (
    <span class="tb-update nodrag" data-mini-region="shell.topband.update" data-mini-region-label="Mini update">
      <IconButton icon="update" label={appUpdateBandLabel(next.version)} color="var(--accent)" onClick={() => void openCore("settings", "", { section: "about" })} />
    </span>
  );
}
