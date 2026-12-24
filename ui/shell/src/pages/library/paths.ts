import type { PlatformKind } from "@mini/kit";
import { fullPathHint, isFullPath, pathPlatform } from "../../state/typedPath";

/** Validate a package path typed by a person before sending it to the host (the host also validates). */
export function validatePackagePath(p: string, platform: PlatformKind = pathPlatform()): string | undefined {
  const s = p.trim();
  if (!s) return "Enter the path of a .minipkg file.";
  if (s.includes("\0") || /[\r\n]/.test(s)) return "That path has characters Mini cannot use.";
  if (!/\.minipkg$/i.test(s)) return "The file should end in .minipkg.";
  if (!isFullPath(s)) return `Use a full path, ${fullPathHint(platform)}`;
  return undefined;
}

/** Validate a dev app folder path. */
export function validateFolderPath(p: string, platform: PlatformKind = pathPlatform()): string | undefined {
  const s = p.trim();
  if (!s) return "Enter the path of your app folder.";
  if (s.includes("\0") || /[\r\n]/.test(s)) return "That path has characters Mini cannot use.";
  if (!isFullPath(s)) return `Use a full path, ${fullPathHint(platform)}`;
  return undefined;
}
