// Whose a key or a paste is: the box being typed in, or a menu, dialog or sheet that is open over the app.
export const typing = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
export const covered = (): boolean => !!document.querySelector(".mini-menu, .mini-dialog, .mini-sheet");
