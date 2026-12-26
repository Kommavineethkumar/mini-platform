// Extension points the shell declares itself, and the check that keeps a plugin's contribution to one honest.
//
// A plugin (an Add-on) says what it adds in its manifest: `extends` names the point it attaches to and `contributes` is
// keyed by that point's id (developer/kinds.md). The point below is the shell's own: `palette.commands`, a list of named
// commands the command palette shows. A contribution is only a name for one of the plugin's OWN actions, so everything the
// action is (its permissions, its side effect, the confirmation before it runs) is exactly what it was without the
// contribution; the palette runs it through the same path as any other action row.
//
// The slim app rows leave `extends` and `contributes` out, so the shell reads them from the full manifest of each installed
// plugin (state/addOnLoad.ts calls recordPluginCommands when it has read one). Nothing here goes to the network.
import { signal } from "@preact/signals";
import { satisfies } from "@mini/sdk/link";
import { extensionPointsOf, menuItemsOf, type AddOnMenuItem } from "@mini/types/extensionPoints";
import {
  COMMAND_DESCRIPTION_MAX, COMMAND_TITLE_MAX, PALETTE_COMMANDS_MAX, PALETTE_COMMANDS_POINT, PALETTE_COMMANDS_VERSION, SHELL_HOST_ID,
} from "@mini/types/kinds";

// The point's id, its version and the limits of one entry come from sdk/types/kinds.ts, the same constants the install check
// uses (crates/mini-contract/src/kinds.rs repeats them; the shared cases in sdk/js/contract/kinds.cases.json keep that side honest).
export { COMMAND_DESCRIPTION_MAX, COMMAND_TITLE_MAX, PALETTE_COMMANDS_MAX, PALETTE_COMMANDS_POINT, PALETTE_COMMANDS_VERSION, SHELL_HOST_ID };

const COMMAND_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** One valid `palette.commands` contribution: a name and a hint for one of the plugin's own actions. */
export interface PaletteCommand {
  /** The contribution's own id (unique within the plugin). */
  id: string;
  title: string;
  description?: string;
  /** The id of the plugin's action the command runs. */
  action: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The ids of the actions the manifest declares (the manifest arrives as unknown JSON). */
function ownActionIds(manifest: Record<string, unknown>): Set<string> {
  const actions = manifest.actions;
  const ids = new Set<string>();
  if (Array.isArray(actions)) for (const a of actions) if (isRecord(a) && typeof a.id === "string") ids.add(a.id);
  return ids;
}

/** Whether the manifest's `extends` attaches to the shell's palette point, for a range that includes this version of it. */
function attachesToPalette(manifest: Record<string, unknown>): boolean {
  const ext = manifest.extends;
  return Array.isArray(ext) && ext.some((e) => isRecord(e) && e.app === SHELL_HOST_ID && e.point === PALETTE_COMMANDS_POINT && typeof e.range === "string" && satisfies(PALETTE_COMMANDS_VERSION, e.range));
}

/**
 * The commands a plugin manifest contributes to the palette. Empty unless the manifest attaches to the point with `extends`
 * and lists entries under `contributes["palette.commands"]`. An entry is kept only when it has a well-formed id and a
 * one-line title, names an action the plugin declares itself, and neither its id nor its action was already taken by an
 * earlier entry; the rest are dropped, never repaired. At most PALETTE_COMMANDS_MAX are kept.
 */
export function paletteCommandsOf(manifest: unknown): PaletteCommand[] {
  if (!isRecord(manifest) || !attachesToPalette(manifest) || !isRecord(manifest.contributes)) return [];
  const entries = manifest.contributes[PALETTE_COMMANDS_POINT];
  if (!Array.isArray(entries)) return [];
  const own = ownActionIds(manifest);
  const ids = new Set<string>();
  const actions = new Set<string>();
  const out: PaletteCommand[] = [];
  for (const e of entries) {
    if (out.length >= PALETTE_COMMANDS_MAX) break;
    if (!isRecord(e) || typeof e.id !== "string" || typeof e.title !== "string" || typeof e.action !== "string") continue;
    const title = e.title.trim();
    if (!COMMAND_ID.test(e.id) || !title || title.length > COMMAND_TITLE_MAX || /[\r\n]/.test(title)) continue;
    if (!own.has(e.action) || ids.has(e.id) || actions.has(e.action)) continue;
    const description = typeof e.description === "string" ? e.description.trim() : "";
    ids.add(e.id);
    actions.add(e.action);
    out.push({ id: e.id, title, action: e.action, ...(description && description.length <= COMMAND_DESCRIPTION_MAX ? { description } : {}) });
  }
  return out;
}

/** Installed plugin id → the commands its manifest contributes to the palette. Filled by recordPluginCommands. */
export const pluginCommands = signal<ReadonlyMap<string, readonly PaletteCommand[]>>(new Map());

/** Remember what plugin `appId`'s manifest contributes (replacing what was known of it); a plugin with none is not kept. */
export function recordPluginCommands(appId: string, manifest: unknown): void {
  const commands = paletteCommandsOf(manifest);
  const next = new Map(pluginCommands.peek());
  if (commands.length) next.set(appId, commands); else next.delete(appId);
  pluginCommands.value = next;
}

/** Forget every plugin not in `keep` (uninstalled). */
export function keepPluginCommands(keep: ReadonlySet<string>): void {
  const cur = pluginCommands.peek();
  if ([...cur.keys()].every((id) => keep.has(id))) return;
  pluginCommands.value = new Map([...cur].filter(([id]) => keep.has(id)));
}

/** The contribution that names action `actionId` of plugin `appId`, if there is one. */
export function commandFor(appId: string, actionId: string, from: ReadonlyMap<string, readonly PaletteCommand[]> = pluginCommands.value): PaletteCommand | undefined {
  return from.get(appId)?.find((c) => c.action === actionId);
}

// ---- rows in an app's own menu (sdk/types/extensionPoints.ts)

/** Installed plugin id → its manifest, for the plugins that contribute to an app's menu. Filled by recordPluginMenus. */
export const pluginMenus = signal<ReadonlyMap<string, unknown>>(new Map());

/** Remember plugin `appId`'s manifest when it contributes anything besides palette commands; one that does not is not kept. */
export function recordPluginMenus(appId: string, manifest: unknown): void {
  const contributes = isRecord(manifest) && isRecord(manifest.contributes) ? Object.keys(manifest.contributes) : [];
  const next = new Map(pluginMenus.peek());
  if (contributes.some((k) => k !== PALETTE_COMMANDS_POINT)) next.set(appId, manifest); else next.delete(appId);
  pluginMenus.value = next;
}

/** Forget every plugin not in `keep` (uninstalled). */
export function keepPluginMenus(keep: ReadonlySet<string>): void {
  const cur = pluginMenus.peek();
  if ([...cur.keys()].every((id) => keep.has(id))) return;
  pluginMenus.value = new Map([...cur].filter(([id]) => keep.has(id)));
}

/** One row for an app's menu, with the add-on and the action behind it. The app is sent `item` only. */
export interface MenuRow { item: AddOnMenuItem; addOn: string; action: string }

/**
 * The rows add-ons add to `point` of the app whose manifest is `host`, by add-on name. `addOns` are the add-ons that are installed
 * and on. Empty when the app does not declare the point. A row's id carries its add-on's, so two add-ons never share one.
 */
export function menuRowsFor(host: { id: string; extensionPoints?: unknown }, point: string, addOns: readonly { id: string; name: string }[], manifests: ReadonlyMap<string, unknown> = pluginMenus.value): MenuRow[] {
  const at = extensionPointsOf(host).find((p) => p.id === point && p.ui.slot === "context-menu");
  if (!at) return [];
  return [...addOns].sort((a, b) => a.name.localeCompare(b.name)).flatMap((a) =>
    menuItemsOf(manifests.get(a.id), host.id, at, satisfies).map(({ id, run, ...row }) => ({ item: { ...row, id: `${a.id}/${id}`, from: a.name }, addOn: a.id, action: run })));
}
