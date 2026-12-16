// The layers an app's icon comes apart into, for the places that draw it at 28 px or more (the kit's AppIcon).
import { useEffect, useState } from "preact/hooks";
import { api, type ShellApp } from "../../api/client";
import { iconPack } from "../../state/iconPacks";

const NONE: readonly string[] = [];

/** How many layers an app ships for its own icon: the length of its manifest's `iconLayers`, and 0 for a single
 *  layer, which is the whole icon and has nothing to part from. */
export function iconLayerCount(app: Pick<ShellApp, "manifest">): number {
  const own = app.manifest.iconLayers?.length ?? 0;
  return own > 1 ? own : 0;
}

/** The image URLs of an app icon's layers, back first: empty until they are known, and for an icon in one piece.
 *  Follows the icon pack in use, as the icon itself does. */
export function useIconLayers(app: Pick<ShellApp, "id" | "manifest">): readonly string[] {
  const pack = iconPack.value;
  const own = iconLayerCount(app);
  const [layers, setLayers] = useState(NONE);
  useEffect(() => {
    let live = true;
    setLayers(NONE);
    void api.iconLayers(app.id, own).then((found) => { if (live) setLayers(found); });
    return () => { live = false; };
  }, [app.id, own, pack]);
  return layers;
}
