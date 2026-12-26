// What the toasts of a page are behind: a dialog, else the command bar (tokens.css has the layers). The stack carries the answer in
// `data-behind`. A `:root:has(.mini-dialog)` rule says the same without any script, but with one WebKit restyles the whole page
// each time a dialog comes or goes, toasts or not: 30 ms and more for a list of a few hundred rows.

/** What toasts go behind. */
export const IN_FRONT = ".mini-dialog, .palette";

/** Tells the stylesheet that every stack on this page marks itself. Asked before a dialog is on the page, and by every stack. */
export function stacksMarkThemselves(): void {
  if (typeof document !== "undefined") document.documentElement.setAttribute("data-toasts-marked", "");
}

export function markBehind(stack: HTMLElement): void {
  const behind = document.querySelector(".mini-dialog") ? "dialog" : document.querySelector(".palette") ? "picker" : null;
  if (behind) stack.setAttribute("data-behind", behind); else stack.removeAttribute("data-behind");
}
