import preactSource from "../../node_modules/preact/dist/preact.min.umd.js?raw";
import hooksSource from "../../node_modules/preact/hooks/dist/hooks.umd.js?raw";
import tokens from "../../node_modules/@mini/kit/src/tokens.css?raw";
import { scaffoldFiles, draftToManifest } from "./generate";
import { installedRuntime } from "./installedRuntime";
import { visualRuntime } from "./visualRuntime";
import { zipFiles } from "./zip";
import type { Draft } from "./types";
const script = (text: string) => text.replace(/<\/script/gi, "<\\/script");
export function installPackage(draft: Draft): Uint8Array {
  if (!draft.visual)
    throw new Error(
      "Use the visual studio to prepare an installable project. Code projects can be exported and built.",
    );
  const files = scaffoldFiles(draft);
  const manifest = draftToManifest(draft);
  const compiled: Record<string, string> = {
    "manifest.json": JSON.stringify(manifest),
    "icon.svg": files["icon.svg"]!,
    "worker.js": draft.files.worker,
  };
  for (const [path, text] of Object.entries(files))
    if (path.startsWith("static/")) compiled[path.slice(7)] = text;
  const bootstrap = `(${installedRuntime.toString()})(${JSON.stringify(draft.visual.blocks)},(${visualRuntime.toString()}),preact,preactHooks);`;
  compiled["ui/index.html"] =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens.replace(/<\/style/gi, "<\\/style")}</style></head><body class="mini-root"><div id="app"></div><script>${script(preactSource)}</script><script>${script(hooksSource)}</script><script>${script(bootstrap)}</script></body></html>`;
  return zipFiles(compiled);
}
export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192)
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(out);
}
