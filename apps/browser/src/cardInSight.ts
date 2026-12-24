// Live cards (Labs, `labs.sitecards`): the tab whose card a window of its own is showing (the shell asks for it every few seconds with
// `inSight`, ui/shell/src/frame/sidebar/floatCard.ts). Its page is in use, so it is not put to sleep on its own while that goes on.
/** The tab whose page is open only for its card (cardRefresh.ts), if any: it is put to sleep from there. */
let forCard: string | null = null;
export const setOpenForCard = (tabId: string | null): void => { forCard = tabId; };

/** How long after the last ask the page still counts as in use. */
export const IN_SIGHT_MS = 45_000;
let seen: { tabId: string; at: number } | null = null;
export const noteCardInSight = (tabId: string, now = Date.now()): void => { seen = { tabId, at: now }; };
export const cardInSight = (tabId: string, now = Date.now()): boolean => forCard === tabId || seen?.tabId === tabId && now - seen.at < IN_SIGHT_MS;
