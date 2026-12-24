// Beside the list for a setting that can be changed here: what it does, the button that does what Return does, and the way to
// its own row in Settings.
import { Button } from "@mini/kit";
import type { SettingData } from "./settingWords";

export function SettingDetail({ data, verb, onRun, onOpen }: { data: SettingData; verb: string; onRun: () => void; onOpen: () => void }) {
  return (
    <div class="lp-detail pal-quick" data-setting-row={data.row}>
      <p class="muted pal-quick-line">{data.entry.about}</p>
      <div class="pal-quick-acts">
        {!data.opens && <Button kind="primary" size="sm" onClick={onRun}>{verb}</Button>}
        <Button size="sm" icon="gear" onClick={onOpen}>Open in Settings</Button>
      </div>
    </div>
  );
}
