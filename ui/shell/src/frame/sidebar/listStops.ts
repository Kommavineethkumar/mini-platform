// The buttons of a sidebar list that are one step apart for the keyboard, in screen order: rows, section, group and site headings,
// stacks, sites and the folds. The arrows walk them (rows.tsx `onListKey`) and the focus keeper goes to the nearest one left when a
// row goes away (frame/focusKeeper.ts). Kept free of components, so the frame can use it before the sidebar has loaded.

export const LIST_STOPS = ".sb-r, .sb-sechead, .sb-sites-heading, .sb-site, .sb-pilerow, .sb-inbox-open, .th-card, .th-ghead, .th-pill, .th-day > button.th-now, .sb-loose > button.t";

/** The lists of a sidebar: the open apps above, then the list itself. */
export const LISTS = ".sb-openapps, .sb-scroll";

/** The ones whose rows the arrows walk: the layouts with keys of their own (Rooms, Journal, Tape) leave the mark off. */
export const ARROW_LISTS = ".sb-openapps, .sb-scroll[data-arrows]";

/** The stop `el` is at: itself, or its row's for a row's own small buttons (Close, Snooze, the triangle). Null outside the rows. */
export const stopAt = (el: Element): HTMLElement | null =>
  el.matches(LIST_STOPS) ? el as HTMLElement : el.matches("button") ? el.closest(".sb-item, .sb-secrow, .sb-loose")?.querySelector<HTMLElement>(LIST_STOPS) ?? null : null;

/**
 * Put the keyboard on a stop, with the focus ring. The engine decides on the ring from the last thing it saw in this document, which may
 * be a click before the keyboard went into an app or a web page; whoever calls this knows it was a key.
 */
export const focusStop = (el: HTMLElement | null | undefined, o: FocusOptions = {}): void => { el?.focus({ ...o, focusVisible: true } as FocusOptions); };

/** The stops of a sidebar's lists now, without the ones that are hidden, turned off or only a heading's words. A pulled Kin thread is left out: it has keys of its own. */
export const stopsOf = (sidebar: ParentNode, lists = LISTS): HTMLElement[] =>
  [...sidebar.querySelectorAll<HTMLElement>(lists)].flatMap((list) => [...list.querySelectorAll<HTMLElement>(LIST_STOPS)])
    .filter((el) => el.tagName !== "DIV" && !el.closest("[hidden], [inert], .rm-kin") && !(el as HTMLButtonElement).disabled);
