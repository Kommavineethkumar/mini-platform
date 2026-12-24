// The launcher's own rows as the running app has them: every bundled app's manifest (apps/*/manifest.json) through
// `buildItems`, with Mini's commands, pages and settings. For tests and benches only.
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { ActionInfo } from "@mini/types";
import { shownRows } from "./picker/rows";
import { launcherSettings } from "../state/launcherSettings";
import type { PaletteItem } from "../state/rank";
import { apps } from "../state/store";
import { buildItems } from "./Palette";

interface Manifest { id: string; name: string; actions?: Record<string, unknown>[] }

/** The bundled apps' manifests, by folder name. */
export function bundledManifests(): Manifest[] {
  const dir = resolve(__dirname, "../../../../apps");
  return readdirSync(dir).sort().flatMap((name) => {
    try { return [JSON.parse(readFileSync(resolve(dir, name, "manifest.json"), "utf8")) as Manifest]; } catch { return []; }
  });
}

/** Every row the launcher has with all bundled apps installed. Sets the shell's app list as it goes. */
export function realRows(): PaletteItem[] {
  const manifests = bundledManifests();
  apps.value = manifests.map((m) => ({ id: m.id, kind: "app", enabled: true, scope: { kind: "user" }, manifest: { capabilities: [], views: [], ...m } })) as never;
  const actions = manifests.flatMap((m) => (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name }))) as unknown as ActionInfo[];
  return shownRows(buildItems(actions), launcherSettings.value);
}
