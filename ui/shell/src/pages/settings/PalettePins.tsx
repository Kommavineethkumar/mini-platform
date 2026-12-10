// Settings › General › Pinned in the command bar (flow SRC-15): the results pinned to the top of the bar, in the order they
// were pinned, each with Unpin, and Unpin all. The pins are kept on this device only (frame/palette/pins.ts); nothing here
// is sent anywhere. Their names are the bar's own titles, read from the palette's list when it loads; a pin whose result is
// not listed now (an app that has gone, an action whose app is not running) shows the name in its id and can still be taken off.
import { useEffect, useState } from "preact/hooks";
import { Button, formatShortcut } from "@mini/kit";
import { shellAppActions } from "../../state/nativeAppMenu";
import { launcherApps } from "../../state/launcher";
import { PIN_KEY, clearPalettePins, palettePins, pinName, reloadPalettePins, unpinPalette } from "../../frame/palette/pins";
import { SettingGroup } from "./SettingsUi";

/** The palette's titles by item id. Loaded with the palette module (it is split out of the first load). */
async function loadTitles(): Promise<Map<string, string>> {
  const m = await import("../../frame/Palette");
  return new Map(m.buildItems(shellAppActions.peek()).map((i) => [i.id, i.title]));
}

export function PalettePins() {
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const [said, setSaid] = useState("");
  const pins = palettePins.value;
  // Another window may have pinned something since this one read the device.
  useEffect(() => { reloadPalettePins(); }, []);
  useEffect(() => {
    let live = true;
    loadTitles().then((t) => { if (live) setTitles(t); }, () => { /* the ids stand in for the names */ });
    return () => { live = false; };
  }, [shellAppActions.value, launcherApps.value]);
  return (
    <SettingGroup id="palette-pins" title="Pinned in the command bar"
      sub={`Kept first in ${formatShortcut("Mod+K")}, in the order you pinned them. On this device only. Pin a result from its row menu or with ${formatShortcut(PIN_KEY)}.`}>
      {pins.length === 0
        ? <div class="set-row"><div class="tx"><div class="su">Nothing is pinned.</div></div></div>
        : pins.map((id) => {
          const { name, listed } = pinName(id, titles);
          return (
            <div class="set-row" key={id} data-pin={id}>
              <div class="tx">
                <div class="ti">{name}</div>
                {!listed && <div class="su">Not in the bar right now. The pin is kept for when it comes back.</div>}
              </div>
              <Button size="sm" icon="pin" label={`Unpin ${name}`} onClick={() => { unpinPalette(id); setSaid(`Unpinned ${name}.`); }}>Unpin</Button>
            </div>
          );
        })}
      {pins.length > 1 && (
        <div class="set-row" data-pin-clear="">
          <div class="tx"><div class="su">Take every pin off. Results go back to their usual places.</div></div>
          <Button size="sm" onClick={() => { clearPalettePins(); setSaid("Unpinned everything."); }}>Unpin all</Button>
        </div>
      )}
      <span class="sr-only" role="status" aria-live="polite">{said}</span>
    </SettingGroup>
  );
}
