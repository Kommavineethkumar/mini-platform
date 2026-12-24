// The buttons of a sidebar list that are one step apart for the keyboard, in screen order: rows, section, group and site headings,
// stacks, sites and the folds. The arrows walk them (rows.tsx `onListKey`) and the focus keeper goes to the nearest one left when a
// row goes away (frame/focusKeeper.ts). Kept free of components, so the frame can use it before the sidebar has loaded.

export const LIST_STOPS = ".sb-r, .sb-sechead, .sb-sites-heading, .sb-site, .sb-pilerow, .sb-inbox-open, .th-card, .th-ghead, .th-pill, .th-day > button.th-now, .sb-loose > button.t";

/** The lists of a sidebar: the open apps above, then the list itself. */
export const LISTS = ".sb-openapps, .sb-scroll";

/** The stops of a sidebar's lists now, without the ones that are hidden, turned off or only a heading's words. A pulled Kin thread is left out: it has keys of its own. */
export const stopsOf = (sidebar: ParentNode, lists = LISTS): HTMLElement[] =>
  [...sidebar.querySelectorAll<HTMLElement>(lists)].flatMap((list) => [...list.querySelectorAll<HTMLElement>(LIST_STOPS)])
    .filter((el) => el.tagName !== "DIV" && !el.closest("[hidden], [inert], .rm-kin") && !(el as HTMLButtonElement).disabled);
