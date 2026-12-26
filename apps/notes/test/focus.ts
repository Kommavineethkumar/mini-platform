// Focus as a browser sends it: `focus` with `focusin`, `blur` with `focusout`. Preact hears `onFocus` and `onBlur` as the
// first of each pair alone, but as the second once "preact/compat" is loaded, and the kit loads it (live.tsx,
// trailArrive.tsx). A test that sends only one of them is not heard by the app, though a person's own focus always is.

/** The person puts the caret in `el`. */
export function enter(el: Element) {
  el.dispatchEvent(new FocusEvent("focus"));
  el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
}

/** The person leaves `el`. */
export function leave(el: Element) {
  el.dispatchEvent(new FocusEvent("blur"));
  el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}
