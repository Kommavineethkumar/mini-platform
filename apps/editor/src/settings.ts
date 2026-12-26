// The Editor's own settings (manifest `settings`, Library › Editor › Settings), read from what the shell sent.
import { mini } from "@mini/sdk";

/** What the shell sent, or nothing before the handshake (the SDK throws then). */
const current = (): Record<string, unknown> | undefined => { try { return mini.settings; } catch { return undefined; } };

/** "Wrap long lines" (`wrapLines`): off unless the person turned it on. */
export const wrapLinesOn = (s: Record<string, unknown> | undefined = current()): boolean => s?.wrapLines === true;

/** "Save automatically" (`autosave`): off unless the person turned it on. */
export const autosaveOn = (s: Record<string, unknown> | undefined = current()): boolean => s?.autosave === true;

/** "Formatting bar in Markdown files" (`markdownBar`): on unless the person turned it off. */
export const markdownBarOn = (s: Record<string, unknown> | undefined = current()): boolean => s?.markdownBar !== false;

/** "Keep what you are inside of at the top" (`stickyLines`): on unless the person turned it off. */
export const stickyLinesOn = (s: Record<string, unknown> | undefined = current()): boolean => s?.stickyLines !== false;

/** "Overview beside the scrollbar" (`overview`): on unless the person turned it off. */
export const overviewOn = (s: Record<string, unknown> | undefined = current()): boolean => s?.overview !== false;

/** "Colours in code" (`codeColours`): on unless the person turned it off. */
export const coloursInCodeOn = (s: Record<string, unknown> | undefined = current()): boolean => s?.codeColours !== false;
