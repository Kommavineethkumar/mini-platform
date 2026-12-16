/// <reference types="vite/client" />
// Icon packs: a named set of app icons that Mini draws in place of each app's own. One pack is in use at a time.
//
// "classic" is every app's own icon, exactly as the host serves it (`/api/v1/apps/{id}/icon`), so it holds no files.
// "jelly" ships with the shell: ../iconPacks/jelly/<app id>/icon.svg. The numbered files beside each icon are the same
// drawing cut into layers, back to front; an icon of 28 px or more comes apart into them while it is hovered, focused
// or opening (the kit's IconStack). They are a chunk of their own (iconPackLayers.ts), fetched the first time an icon
// asks. `node tools/app-icons/build.mjs` writes each icon.svg from its layers. Every file carries a <title>, which the
// lint asks of any SVG.
//
// A pack covers the apps it has a file for. Any other app (one installed later, or from another publisher) keeps its
// own icon, so a pack can never leave an app without one.
//
// The pack ids, the default and where the choice is kept are one record in state/appearanceSettings.ts, like every
// other appearance choice; this module adds what a pack is called and the files it draws.
//
// Leaf module: it imports no store and no client, so api/client.ts can read it without a cycle.
import { signal } from "@preact/signals";
import { APPEARANCE, type IconPack } from "./appearanceSettings";

export type { IconPack };

/** One pack, as a person meets it in Settings. */
export interface IconPackInfo {
  readonly id: IconPack;
  readonly name: string;
  readonly about: string;
}

/** What each pack is called. A pack added to the settings record does not compile until it is named here. */
const NAMED: Record<IconPack, Omit<IconPackInfo, "id">> = {
  jelly: { name: "Jelly", about: "Soft, glossy shapes in each app's own colour." },
  classic: { name: "Classic", about: "Each app's own icon, as it came." },
};

/** Every pack, in the order they are offered. */
export const ICON_PACKS: readonly IconPackInfo[] = APPEARANCE.iconPack.values.map((id) => ({ id, ...NAMED[id] }));

export const DEFAULT_ICON_PACK: IconPack = APPEARANCE.iconPack.default;

export const isIconPack = APPEARANCE.iconPack.is;

/**
 * The pack in use. Anything drawn from `packIcon` or `api.iconUrl` during a render follows it. It is held here so the
 * client can read it; state/appearance.ts seeds it from the device's copy and is the only place that changes it
 * (`setIconPack`), so a choice is saved and followed from other windows and devices.
 */
export const iconPack = signal<IconPack>(DEFAULT_ICON_PACK);

// The files are small (under 2 KB each) and the shell's own, so they travel in the bundle as text and are handed out
// as data URLs: the same in the dev server and a build, with no request and nothing for the content policy to refuse.
const FILE_RE = /\/iconPacks\/([^/]+)\/([^/]+)\/icon\.svg$/;

type Icons = ReadonlyMap<string, ReadonlyMap<string, string>>;

// Read on first use, never while the module loads. The build's boot-page step (ui/shell/bootPacks.ts) bundles the
// shell's state modules with esbuild alone and runs them, and `import.meta.glob` exists only under Vite: a call at
// load time fails that build. That step never asks for an icon, so it never reaches the call.
function readIcons(): Icons {
  const files = import.meta.glob<string>("../iconPacks/*/*/icon.svg", { eager: true, query: "?raw", import: "default" });
  const packs = new Map<string, Map<string, string>>();
  for (const [path, svg] of Object.entries(files)) {
    const found = FILE_RE.exec(path);
    if (!found) continue;
    const [, pack, appId] = found;
    const ofPack = packs.get(pack) ?? new Map<string, string>();
    packs.set(pack, ofPack);
    ofPack.set(appId, `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}#${pack}`);
  }
  return packs;
}

let read: Icons | undefined;
const icons = (): Icons => {
  read ??= readIcons();
  return read;
};

/** The apps a pack draws, sorted. Empty for a pack that holds no files. */
export function packApps(pack: IconPack): string[] {
  return [...(icons().get(pack)?.keys() ?? [])].sort();
}

/** A pack's icon for an app, as an image URL; undefined when the pack has none and the app's own icon is the one to draw.
 *  The URL ends in `#<pack>`, which an image ignores and a stylesheet can match: it is how one pack's icons are dressed
 *  (Jelly's shadow, styles.css) wherever they are drawn, by the shell's icon or the kit's, without either being told. */
export function packIcon(appId: string, pack: IconPack = iconPack.value): string | undefined {
  return icons().get(pack)?.get(appId);
}

const NO_LAYERS: readonly string[] = [];
let layerFiles: Promise<ReadonlyMap<string, readonly string[]>> | undefined;

/** The layers of a pack's icon for an app, back first, as image URLs; empty when the pack has no icon for the app. */
export function packLayers(appId: string, pack: IconPack = iconPack.value): Promise<readonly string[]> {
  layerFiles ??= import("./iconPackLayers").then((m) => m.readLayers());
  return layerFiles.then((all) => all.get(`${pack}/${appId}`) ?? NO_LAYERS);
}
