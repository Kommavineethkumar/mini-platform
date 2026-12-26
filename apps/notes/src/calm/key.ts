/** The key for the writing mode. Free in Mini and in each system's own text keys. */
export const CALM_KEY = "Mod+Shift+8";
/** By the key's place: with Shift, a digit is another character on most keyboards. */
export const isCalmKey = (e: KeyboardEvent): boolean => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "Digit8";
export const CALM_LABEL = "Writing mode";
