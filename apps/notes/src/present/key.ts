/** The key for a note as slides. Free in Mini and in each system's own text keys; beside the writing mode's (calm/key.ts). */
export const PRESENT_KEY = "Mod+Shift+7";
export const isPresentKey = (e: KeyboardEvent): boolean => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "Digit7";
export const PRESENT_LABEL = "Present as slides";
