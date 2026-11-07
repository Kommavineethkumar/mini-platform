/** Validate a package path typed by a person before sending it to the host (the host also validates). */
export function validatePackagePath(p: string): string | undefined {
  const s = p.trim();
  if (!s) return "Enter the path of a .minipkg file.";
  if (s.includes("\0") || /[\r\n]/.test(s)) return "That path has characters Mini cannot use.";
  if (!/\.minipkg$/i.test(s)) return "The file should end in .minipkg.";
  if (!/^(\/|~\/|[A-Za-z]:[\\/])/.test(s)) return "Use a full path, starting with / or ~/ .";
  return undefined;
}

/** Validate a dev app folder path. */
export function validateFolderPath(p: string): string | undefined {
  const s = p.trim();
  if (!s) return "Enter the path of your app folder.";
  if (s.includes("\0") || /[\r\n]/.test(s)) return "That path has characters Mini cannot use.";
  if (!/^(\/|~\/|[A-Za-z]:[\\/])/.test(s)) return "Use a full path, starting with / or ~/ .";
  return undefined;
}
