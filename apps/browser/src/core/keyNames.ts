// Key names inside the Browser's own sentences, as this computer's keyboard prints them. The core modules import no kit, so
// this reads the platform the way the SDK does (@mini/sdk/shortcut), each time it is asked: nothing is frozen at load.
import { detectPlatform } from "@mini/sdk/shortcut";

const onMac = (): boolean => detectPlatform() === "mac";

/** The main modifier with a key: "⌘R" on a Mac, "Ctrl+R" elsewhere. */
export const modChord = (key: string): string => (onMac() ? `⌘${key}` : `Ctrl+${key}`);
/** The same with Shift: "⇧⌘B" on a Mac, "Ctrl+Shift+B" elsewhere. */
export const shiftModChord = (key: string): string => (onMac() ? `⇧⌘${key}` : `Ctrl+Shift+${key}`);
/** "Option" on a Mac, "Alt" elsewhere. */
export const altName = (): string => (onMac() ? "Option" : "Alt");
