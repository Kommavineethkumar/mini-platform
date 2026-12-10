// Settings › About › Where your data lives (FLOWS.md UPD-07): the pure words of the section. It shows only what the host
// already reports: the profile folder (`GET /api/v1/status` → `profile`, which is `$MINI_HOME` when that was set, else
// the platform's usual place; crates/mini-host/src/lib.rs `default_profile_dir`) and the log folder
// (`GET /api/v1/diagnostics/logs` → `dir`). It never guesses a path the host did not give.

/** The platform of the computer that holds the folder, read from the folder's own path where it can be. */
export type DataOs = "mac" | "windows" | "linux" | "unix";

/** What the shell knows about the platform it runs on (`__MINI__.platform` or the kit's `platformKind`). */
export type ShellOs = "mac" | "windows" | "linux" | "other";

/**
 * The platform of the folder's computer. A drive letter or a UNC path is Windows; a path under /Users/ or a Library
 * folder is a Mac. Any other absolute path takes the shell's own platform, unless this is a Relay session (the folder is on
 * another computer), or the shell's platform is not a desktop one: then it is "unix", which gets words that fit macOS and
 * Linux both.
 */
export function folderOs(path: string, shell: ShellOs, remote = false): DataOs {
  if (/^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\")) return "windows";
  if (path.startsWith("/Users/") || path.includes("/Library/")) return "mac";
  if (!remote && (shell === "mac" || shell === "linux")) return shell;
  return "unix";
}

/** The usual place on each platform, as crates/mini-host/src/lib.rs `default_profile_dir` builds it, written for people. */
export const USUAL_PLACE: Record<DataOs, string> = {
  mac: "~/Library/Application Support/Mini",
  linux: "~/.local/share/mini (or $XDG_DATA_HOME/mini)",
  windows: "%APPDATA%\\Mini",
  unix: "~/Library/Application Support/Mini on macOS, ~/.local/share/mini on Linux",
};

/** True when the path ends the way the platform's usual place does; false says the folder was picked when Mini started. */
export function isUsualPlace(path: string, os: DataOs): boolean {
  const p = path.replace(/[\\/]+$/, "");
  if (os === "windows") return /[\\/]Mini$/i.test(p);
  if (os === "mac") return p.endsWith("/Library/Application Support/Mini");
  if (os === "linux") return p.endsWith("/mini");
  return p.endsWith("/Library/Application Support/Mini") || p.endsWith("/mini");
}

/** "this Mac", "this computer", or the computer Mini runs on when the page is seen over Relay. */
export function deviceName(os: DataOs, remote: boolean): string {
  if (remote) return "the computer Mini runs on";
  return os === "mac" ? "this Mac" : "this computer";
}

/** The one line under the profile folder: where the folder came from, in words the host's rule supports. */
export function profileSource(path: string, os: DataOs): string {
  return isUsualPlace(path, os)
    ? `This is the usual place. Mini uses the MINI_HOME folder instead when MINI_HOME is set before it starts.`
    : `This is not the usual place (${USUAL_PLACE[os]}), so the folder was chosen when Mini started, with MINI_HOME or --profile.`;
}

export const UNINSTALL_KEEPS =
  "Uninstalling Mini keeps this folder. The installers' uninstall (install.sh --uninstall, install.ps1 -Uninstall) and moving the app away both leave it in place, so if you install Mini again it opens the same data.";

/** What is lost when the folder goes. */
export const DELETE_LOSES =
  "Removing the folder deletes everything Mini kept there: chats, notes, browsing history, activity, installed apps, engine packs and the passwords sealed in the vault. It cannot be undone, and an encrypted backup you made elsewhere is not touched.";

/** No host endpoint deletes the profile (checked in crates/mini-host), so the page says how to do it by hand. */
export const NO_DELETE_BUTTON = "Mini has no Delete data button. To delete your data, quit Mini, then remove the folder by hand.";

/** How to remove the folder by hand on this platform, in plain steps. `logs` is the log folder when the host reported it. */
export function removeSteps(os: DataOs, logs?: string): string[] {
  const quit = "Quit Mini first, so nothing is writing to the folder.";
  const copy = "Press Copy path above.";
  const logStep = logs ? "Do the same for the log folder if you want the logs gone too." : "";
  const steps: Record<DataOs, string[]> = {
    mac: [quit, copy, "In Finder, choose Go › Go to Folder, paste the path and press Return.", "Go up one folder, move the selected Mini folder to the Bin, then empty the Bin."],
    windows: [quit, copy, "Open File Explorer, paste the path into the address bar and press Enter.", "Go up one folder, delete the Mini folder, then empty the Recycle Bin."],
    linux: [quit, copy, "Open your file manager, go to that path (Ctrl+L lets you paste it) and go up one folder.", "Delete the folder, and empty the Trash if your file manager moved it there."],
    unix: [quit, copy, "On macOS, use Finder's Go › Go to Folder; on Linux, your file manager (Ctrl+L lets you paste the path).", "Go up one folder and delete it, then empty the Bin or Trash."],
  };
  return logStep ? [...steps[os], logStep] : steps[os];
}

/** The line shown instead of a path when the host reported none. Never a guessed path. */
export const NO_PATH = "Mini did not report where it keeps its data, so this page cannot show the folder. It has not guessed one.";
