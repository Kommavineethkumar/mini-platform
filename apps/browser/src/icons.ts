// Site icons (favicons) the pages gave, kept small and by host, for the sidebar and the tab strip.
import { signal } from "@preact/signals";
import { faviconScript, takeFaviconScript } from "./core/scripts";
import { validIcon } from "./core/icon";
import { movingIcon } from "./core/movingIcon";
import { KV } from "./core/types";
import { hostOf, isWebUrl } from "./core/url";
import { mini } from "./mini";

export const MAX_ICONS = 150;
export const siteIcons = signal<Record<string, string>>({});
/** The moving icons of the sites looked at since this view opened, by host, newest last. Not kept: the next load reads them again. */
export const movingIcons = signal<Readonly<Record<string, string>>>({});
const MAX_MOVING = 24;
/** Hosts whose icon was read since this view opened: a kept icon is a still, so whether the site's moves is asked once. */
const looked = new Set<string>();

const pendingWrites = new Map<string | undefined, Map<string, string>>();
let iconWrites = Promise.resolve();

async function persistIcons(workspace: string | undefined, learned: ReadonlyMap<string, string>) {
  const swap = mini.kv.compareExchange?.bind(mini.kv);
  for (let attempt = 0; attempt < 3 && mini.context?.workspace === workspace; attempt++) {
    const stored = await mini.kv.get<Record<string, string>>(KV.icons, workspace);
    if (mini.context?.workspace !== workspace) return;
    // Include only the icons this pane learned, not its potentially stale copy of the shared cache.
    const untouched = Object.entries(stored ?? {}).filter(([host, icon]) => !learned.has(host) && validIcon(icon));
    const next = Object.fromEntries([...untouched, ...learned].slice(-MAX_ICONS));
    const swapped = await swap?.(KV.icons, stored, next, workspace);
    if (swapped === true) return;
    if (swapped === undefined) {
      if (mini.context?.workspace === workspace) await mini.kv.set(KV.icons, next, workspace);
      return;
    }
  }
}

function save(host: string, icon: string) {
  const workspace = mini.context?.workspace;
  const pending = pendingWrites.get(workspace);
  if (pending) { pending.set(host, icon); return; }
  const learned = new Map([[host, icon]]);
  pendingWrites.set(workspace, learned);
  setTimeout(() => {
    pendingWrites.delete(workspace);
    iconWrites = iconWrites.then(() => persistIcons(workspace, learned)).catch(() => {});
  }, 2000);
}

export async function loadIcons() {
  try { const v = await mini.kv.get<Record<string, string>>(KV.icons); if (v && typeof v === "object") siteIcons.value = Object.fromEntries(Object.entries(v).filter(([, u]) => validIcon(u)).slice(-MAX_ICONS)); } catch { /* none yet */ }
}

export function learnIcon(host: string, dataUrl: string) {
  if (!host || !validIcon(dataUrl) || siteIcons.value[host] === dataUrl) return;
  const keys = Object.keys(siteIcons.value);
  const base = keys.length >= MAX_ICONS && !(host in siteIcons.value) ? Object.fromEntries(keys.slice(-(MAX_ICONS - 1)).map((k) => [k, siteIcons.value[k]])) : siteIcons.value;
  siteIcons.value = { ...base, [host]: dataUrl };
  save(host, dataUrl);
}

/** What the page gave: the still icon, and the moving one it is a frame of. A kept icon stays as it is while the site's does not move. */
function take(host: string, { icon, motion }: { icon: string; motion?: string }) {
  looked.add(host);
  const others: Record<string, string> = { ...movingIcons.value }, was = others[host];
  delete others[host];
  if (motion || !siteIcons.value[host]) learnIcon(host, icon);
  if (!motion) { if (was) movingIcons.value = others; return; }
  const hosts = Object.keys(others), gone = hosts.slice(0, Math.max(0, hosts.length + 1 - MAX_MOVING));
  for (const h of gone) { delete others[h]; looked.delete(h); }
  movingIcons.value = { ...others, [host]: motion };
}

/** Forget what was read since this view opened (tests). */
export const forgetMovingIcons = () => { looked.clear(); movingIcons.value = {}; };

/**
 * Ask a page for an icon: the site's own, or with `now` the one the page shows at this moment (tabIcons.ts). Null when it has none that
 * can be read. The moving file is given only when its bytes say that it moves.
 */
export async function readIcon(url: string, evalPage: (script: string) => Promise<unknown>, now = false): Promise<{ icon: string; motion?: string } | null> {
  // A disappearing native view can also lose the bridge reply.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 4000); });
  const evaluate = (script: string) => Promise.race([evalPage(script), deadline]);
  try {
    const key = `__miniIcon_${crypto.randomUUID()}`;
    const origin = new URL(url).origin;
    if (await evaluate(faviconScript(key, origin, now)) !== true) return null;
    const read = takeFaviconScript(key, origin);
    for (const delay of [80, 200, 500, 1000, 1400]) {
      await new Promise(resolve => setTimeout(resolve, delay));
      const data = await evaluate(read);
      if (data === "pending") continue;
      const { icon, motion } = (data ?? {}) as { icon?: unknown; motion?: unknown };
      return validIcon(icon) ? { icon, ...(movingIcon(motion) ? { motion } : {}) } : null;
    }
    return null;
  } finally { clearTimeout(timer); }
}

// Coalesce simultaneous loads without blacklisting a host after a network error or a navigation.
const pending = new Set<string>();
export async function fetchIcon(url: string, evalPage: (script: string) => Promise<unknown>) {
  const host = hostOf(url);
  if (!isWebUrl(url) || !host || pending.has(host) || (siteIcons.value[host] && looked.has(host))) return;
  pending.add(host);
  try {
    const read = await readIcon(url, evalPage);
    if (read) take(host, read);
  } catch { /* A closed or blocked page keeps its letter tile. */ }
  finally { pending.delete(host); }
}
