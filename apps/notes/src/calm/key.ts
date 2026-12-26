/** The key for the writing mode. Free in Mini, in Notes (Mod+Shift+7, 8 and 9 make lists) and in each system's own text keys. */
export const CALM_KEY = "Mod+Shift+.";
/** By the key's place: with Shift, this one is another character on most keyboards. */
export const isCalmKey = (e: KeyboardEvent): boolean => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "Period";
export const CALM_LABEL = "Writing mode";
