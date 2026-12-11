// BLD-13: the packages a person can choose from when publishing. Mini has no list of .minipkg files on this computer, so the list is
// the package paths used here before (Publish, and Install from file in Settings › Developer), newest first. Kept in this
// window's localStorage only: nothing leaves the device, and a path that no longer exists is caught when the package is read.
import { validatePackagePath } from "./paths";

export const RECENT_PACKAGES_KEY = "mini.recentPackages";
export const MAX_RECENT_PACKAGES = 6;

const ls = () => (typeof localStorage === "undefined" ? undefined : localStorage);

/** The remembered paths, newest first; anything unreadable or not a package path is dropped. */
export function recentPackages(): string[] {
  try {
    const v: unknown = JSON.parse(ls()?.getItem(RECENT_PACKAGES_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((p): p is string => typeof p === "string" && !validatePackagePath(p)).slice(0, MAX_RECENT_PACKAGES) : [];
  } catch { return []; }
}

/** Put a package path at the top of the list. A path that is not a package path is not kept. */
export function rememberPackage(path: string): void {
  const p = path.trim();
  if (validatePackagePath(p)) return;
  const next = [p, ...recentPackages().filter((x) => x !== p)].slice(0, MAX_RECENT_PACKAGES);
  try { ls()?.setItem(RECENT_PACKAGES_KEY, JSON.stringify(next)); } catch { /* private mode: the list stays as it was */ }
}

export const packageFile = (p: string) => p.trim().split(/[\\/]/).pop() ?? p.trim();
