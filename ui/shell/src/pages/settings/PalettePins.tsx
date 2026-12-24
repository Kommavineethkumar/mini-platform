// Settings › General › Pinned in the command bar (flow SRC-15): the results pinned to the top of the bar, in the order they
// were pinned, each with Unpin, and Unpin all. The pins are part of the launcher's core setting (state/launcherSettings.ts),
// with a copy on this device (frame/palette/pins.ts). Their names are the bar's own titles, read from the palette's list when it loads; a pin whose result is
// not listed now (an app that has gone, an action whose app is not running) shows the name in its id and can still be taken off.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, formatShortcut } from "@mini/kit";
import { wireLauncherSettings } from "../../state/launcherSettings";
import { PIN_KEY, clearPalettePins, palettePins, pinName, reloadPalettePins, unpinPalette } from "../../frame/palette/pins";
import { useLauncherTitles } from "./launcherTitles";
import { useRowMotion } from "../common/hooks";
import { SettingGroup } from "./SettingsUi";

export function PalettePins() {
  const titles = useLauncherTitles();
  const [said, setSaid] = useState("");
  const pins = palettePins.value;
  // Another window may have pinned something since this one read the device.
  useEffect(() => { reloadPalettePins(); wireLauncherSettings(); }, []);
  // A pin taken off leaves and the others close the gap; so does the row under them.
  const box = useRef<HTMLDivElement>(null);
  useRowMotion(box, pins.length > 1 ? [...pins, "~all"] : pins);
  return (
    <SettingGroup boxRef={box} id="palette-pins" title="Pinned in the command bar"
      sub={`Kept first in ${formatShortcut("Mod+K")}, in the order you pinned them. Pin a result from its row menu or with ${formatShortcut(PIN_KEY)}.`}>
      {pins.length === 0
        ? <div class="set-row"><div class="tx"><div class="su">Nothing is pinned.</div></div></div>
        : pins.map((id) => {
          const { name, listed } = pinName(id, titles);
          return (
            <div class="set-row" key={id} data-pin={id} data-flip-key={id}>
              <div class="tx">
                <div class="ti">{name}</div>
                {!listed && <div class="su">Not in the bar right now. The pin is kept for when it comes back.</div>}
              </div>
              <Button size="sm" icon="pin" label={`Unpin ${name}`} onClick={() => { unpinPalette(id); setSaid(`Unpinned ${name}.`); }}>Unpin</Button>
            </div>
          );
        })}
      {pins.length > 1 && (
        <div class="set-row" data-pin-clear="" data-flip-key="~all">
          <div class="tx"><div class="su">Take every pin off. Results go back to their usual places.</div></div>
          <Button size="sm" onClick={() => { clearPalettePins(); setSaid("Unpinned everything."); }}>Unpin all</Button>
        </div>
      )}
      <span class="sr-only" role="status" aria-live="polite">{said}</span>
    </SettingGroup>
  );
}
