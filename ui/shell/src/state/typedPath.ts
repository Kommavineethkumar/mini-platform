// Path fields: what a full path looks like on the computer it is for, and the example shown while a field is empty. The
// platform is this computer's, except over Relay, where the path is for another computer whose kind the shell does not know.
import { examplePath, platformKind, unquotePath, type PlatformKind } from "@mini/kit";
import { current } from "./environments";

export const pathPlatform = (): PlatformKind => (current.value.kind === "remote" ? "other" : platformKind());

/** A drive (`C:\`), a share (`\\server\…`), the home folder in either spelling, or a path from the root. */
export const isFullPath = (p: string): boolean => /^(?:\/|~[\\/]|[A-Za-z]:[\\/]|\\\\[^\\])/.test(p);

/** The end of "Use a full path, …". */
export const fullPathHint = (platform: PlatformKind): string =>
  platform === "windows" ? "starting with a drive, like C:\\Users\\you ." : "starting with / or ~/ .";

/** The example in an empty field, for the computer the path is on. */
export const pathExample = (unix: string): string => examplePath(unix, pathPlatform());

/** What a path field keeps of what was typed or pasted: Explorer's "Copy as path" puts quotes around a path. */
export const typedPath = (v: string): string => (platformKind() === "windows" ? unquotePath(v) : v);

/** Where another program keeps its settings, as this system's file manager and Run box take it (`%USERPROFILE%\.codex\config.toml`). */
export const configPath = (unix: string, platform: PlatformKind = pathPlatform()): string =>
  platform === "windows" ? unix.replace(/^~(?=\/)/, "%USERPROFILE%").replace(/\//g, "\\") : unix;
