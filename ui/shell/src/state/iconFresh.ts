// An app's icon after the app was replaced. Its address stays the same, and a page keeps drawing the picture it has for an address,
// so an app whose icon changed would show the old one until the window is reloaded. The address of an app whose package changed
// while this window was open therefore ends in the new package's own mark; every other address stays as it was.
//
// Leaf module: api/client.ts reads it, so it imports no store and no client (as state/iconPacks.ts).
import { signal } from "@preact/signals";

const seen = new Map<string, string>();
const fresh = signal<ReadonlyMap<string, string>>(new Map());

/** The installed apps, as they are now: called wherever the shell takes a new list. */
export function noteAppIcons(apps: readonly { id: string; sha256?: string }[]): void {
  const changed: [string, string][] = [];
  for (const { id, sha256 } of apps) {
    if (!sha256) continue;
    const was = seen.get(id);
    if (was !== undefined && was !== sha256) changed.push([id, sha256.slice(0, 12)]);
    seen.set(id, sha256);
  }
  if (changed.length) fresh.value = new Map([...fresh.peek(), ...changed]);
}

/** What to end an app's icon address with ("" for most). Anything drawn from it during a render follows a change. */
export const iconVersion = (appId: string): string => {
  const v = fresh.value.get(appId);
  return v ? `?v=${v}` : "";
};
