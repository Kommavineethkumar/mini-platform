// Alone, because the entry loads it (main.tsx): the word from the desktop that the live card's own window was closed (floatCard.ts).
let closed: (() => void) | null = null;
export const onFloatClosed = (fn: () => void): void => { closed = fn; };
/** The desktop: the person closed the card's window itself (`__MINI_SHELL__.liveCardClosed`). */
export const receiveLiveCardClosed = (): boolean => { closed?.(); return true; };
