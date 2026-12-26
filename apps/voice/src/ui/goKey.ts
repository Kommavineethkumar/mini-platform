// In a box of several lines Enter is a new line, so Ctrl+Enter (⌘↩ on a Mac) presses the one button the box is for.
import { shortcutTitle } from "@mini/kit";

export const isGo = (e: KeyboardEvent): boolean => e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.repeat && !e.isComposing && e.keyCode !== 229;
export const GO_KEY = "Mod+Enter";
export const goTitle = (label: string): string => shortcutTitle(label, GO_KEY);
