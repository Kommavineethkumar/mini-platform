// WebKit draws no ring on what a script or an arrow key focuses after a press of the mouse, so the keyboard would move over cards and
// rows with nothing to show where it is. Spread on the box that holds them: it has `data-keys` while a key was what came last, for
// the styles to draw the ring on `:focus` there.
export const keysMark = {
  onKeyDown: (e: { currentTarget: EventTarget & Element }): void => { e.currentTarget.setAttribute("data-keys", ""); },
  onPointerDown: (e: { currentTarget: EventTarget & Element }): void => { e.currentTarget.removeAttribute("data-keys"); },
};
