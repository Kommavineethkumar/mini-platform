/** The key for reading aloud (O as in "out loud"). Free in Mini and in each system's own text keys. */
export const ALOUD_KEY = "Mod+Shift+O";
export const isAloudKey = (e: KeyboardEvent): boolean => (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.code === "KeyO" || e.key.toLowerCase() === "o");
export const ALOUD_LABEL = "Read aloud";
