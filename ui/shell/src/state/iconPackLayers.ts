/// <reference types="vite/client" />
// The layers of every icon in the icon packs (state/iconPacks.ts): ../iconPacks/<pack>/<app id>/<n>-<role>.svg, where
// n counts from 1 at the back. Nothing imports this module by name; iconPacks.ts loads it the first time an icon asks
// for its layers, so the files are a chunk of their own and cost a start nothing.

const FILE_RE = /\/iconPacks\/([^/]+)\/([^/]+)\/(\d+)-[^/]+\.svg$/;

/** Each icon's layers, back first, as image URLs, under the key `<pack>/<app id>`. */
export function readLayers(): ReadonlyMap<string, readonly string[]> {
  const files = import.meta.glob<string>("../iconPacks/*/*/[0-9]*-*.svg", { eager: true, query: "?raw", import: "default" });
  const numbered = new Map<string, { n: number; url: string }[]>();
  for (const [path, svg] of Object.entries(files)) {
    const found = FILE_RE.exec(path);
    if (!found) continue;
    const [, pack, appId, n] = found;
    const key = `${pack}/${appId}`;
    const ofIcon = numbered.get(key) ?? [];
    numbered.set(key, ofIcon);
    ofIcon.push({ n: Number(n), url: `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}` });
  }
  const layers = new Map<string, readonly string[]>();
  for (const [key, ofIcon] of numbered) layers.set(key, ofIcon.sort((a, b) => a.n - b.n).map((l) => l.url));
  return layers;
}
