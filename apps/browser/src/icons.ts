// Site icons (favicons) the pages gave, kept small and by host, for the sidebar and the tab strip.
import { signal } from "@preact/signals";
import { faviconScript } from "./core/scripts";
import { validIcon } from "./core/icon";
import { KV } from "./core/types";
import { hostOf } from "./core/url";
import { mini } from "./mini";

export const MAX_ICONS = 150;
export const siteIcons = signal<Record<string, string>>({});

let saveTimer: ReturnType<typeof setTimeout> | null = null;
const save = () => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; void mini.kv.set(KV.icons, siteIcons.value).catch(() => {}); }, 2000);
};

export async function loadIcons() {
  try { const v = await mini.kv.get<Record<string, string>>(KV.icons); if (v && typeof v === "object") siteIcons.value = Object.fromEntries(Object.entries(v).filter(([, u]) => validIcon(u)).slice(-MAX_ICONS)); } catch { /* none yet */ }
}

export function learnIcon(host: string, dataUrl: string) {
  if (!host || !validIcon(dataUrl) || siteIcons.value[host] === dataUrl) return;
  const keys = Object.keys(siteIcons.value);
  const base = keys.length >= MAX_ICONS && !(host in siteIcons.value) ? Object.fromEntries(keys.slice(-(MAX_ICONS - 1)).map((k) => [k, siteIcons.value[k]!])) : siteIcons.value;
  siteIcons.value = { ...base, [host]: dataUrl };
  save();
}

/** Result of `faviconScript` -> a data URL, or null. */
export function iconFromScript(r: { data?: string; mime?: string; b64?: string } | null | undefined): string | null {
  if (!r) return null;
  const u = r.data ?? (r.mime && r.b64 ? `data:${r.mime};base64,${r.b64}` : null);
  return validIcon(u) ? u : null;
}

/** Ask the page for its icon (once per host per session unless it has none yet). */
const asked = new Set<string>();
export async function fetchIcon(url: string, evalPage: (script: string) => Promise<any>) {
  const host = hostOf(url);
  if (!host || asked.has(host) || siteIcons.value[host]) return;
  asked.add(host);
  try { const u = iconFromScript(await evalPage(faviconScript)); if (u) learnIcon(host, u); } catch { /* cross-origin frame or blocked: the letter tile stays */ }
}
