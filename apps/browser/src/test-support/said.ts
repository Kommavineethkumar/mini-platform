// What a view said to the person, wherever it shows: in the Browser itself, or above the web page in front (src/pageNotice.ts), which
// the shell draws. A test of what is said reads both, so it does not depend on which page happens to be in front.
import { vi } from "vitest";

export interface Said { text: string; action?: { label: string } }
type Live = { toasts: { value: readonly Said[] } };
const above: Said[] = [];
// The label ends in marks that nobody sees, which tell one button from another (pageNotice.ts).
const say = (text: string, action?: string) => { above.push({ text, ...(action ? { action: { label: action.replace(/\u2060/g, "") } } : {}) }); };

/** The part of a mocked `mini.ui` that shows messages. */
export const sayingUi = { toast: vi.fn(say), toastError: vi.fn((text: string) => say(text)) };
export const said = (live: Live): Said[] => [...live.toasts.value, ...above];
export const saidText = (live: Live): string[] => said(live).map((t) => t.text);
/** Forget what was said so far. */
export const hush = (live: { toasts: { value: unknown[] } }): void => { live.toasts.value = []; above.length = 0; };
