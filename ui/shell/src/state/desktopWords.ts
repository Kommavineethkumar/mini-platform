// What the Linux desktop app calls the places Mini puts things, and which settings can never apply there. Other desktops,
// and a browser showing a Mini that runs elsewhere, keep the words written for them (a Mac has a menu bar, a Dock and a notch).

type Desktop = Window & { __MINI__?: { desktop?: boolean; platform?: string } };

/** Is this window the desktop app on Linux? Read from what the desktop sets before the shell's scripts run. */
export const linuxDesktop = (): boolean => {
  const mini = typeof window === "undefined" ? undefined : (window as Desktop).__MINI__;
  return mini?.desktop === true && mini.platform === "linux";
};

/** `linux` in the Linux desktop app, `other` everywhere else. */
export const onLinux = <T>(linux: T, other: T): T => (linuxDesktop() ? linux : other);

/**
 * Settings rows a Linux desktop never shows, by section: glass is drawn by macOS and Windows, the notch is a Mac's, and
 * Touch ID is Apple's. Search and "Change it by pointing" leave them out too, so neither leads to a row that is not there.
 */
export const ROWS_NOT_ON_LINUX: Readonly<Record<string, readonly string[]>> = {
  appearance: ["look", "glass-here"],
  general: ["island-notch"],
  privacy: ["lock-touch-id"],
};
export const rowHere = (section: string, row: string | undefined): boolean => !row || !linuxDesktop() || !ROWS_NOT_ON_LINUX[section]?.includes(row);
