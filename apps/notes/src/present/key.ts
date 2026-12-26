/** The key for a note as slides, near the one that starts them in other programs. Free in Mini and in the system's own text keys. */
export const PRESENT_KEY = "Mod+Shift+Enter";
export const isPresentKey = (e: KeyboardEvent): boolean => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key === "Enter";
export const PRESENT_LABEL = "Present as slides";
