// The layers of every icon in the icon packs (state/iconPacks.ts): ../iconPacks/<pack>/<app id>/<n>-<role>.svg, where
// n counts from 1 at the back. Nothing imports this module by name; iconPacks.ts loads it the first time an icon asks
// for its layers, so the files are a chunk of their own and cost a start nothing.
import { LAYERS as JELLY } from "../iconPacks/jelly/layers";
import type { IconPack } from "./appearanceSettings";

// Each pack's layers, as SVG text by app id, back first. A pack with no entry here holds none.
const FILES: Partial<Record<IconPack, Readonly<Record<string, readonly string[]>>>> = { jelly: JELLY };

/** Each icon's layers, back first, as image URLs, under the key `<pack>/<app id>`. */
export function readLayers(): ReadonlyMap<string, readonly string[]> {
  const layers = new Map<string, readonly string[]>();
  for (const [pack, ofPack] of Object.entries(FILES)) {
    for (const [appId, svgs] of Object.entries(ofPack)) {
      layers.set(`${pack}/${appId}`, svgs.map((svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`));
    }
  }
  return layers;
}
