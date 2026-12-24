// What every view needs to know about pop-out element windows, without the picker and isolate scripts (elementPop.ts), which
// load only when the person pops out part of a page or this window was opened to show one element.
import { signal } from "@preact/signals";

/** The longest element path carried in a window's params. */
export const MAX_SELECTOR = 2000;

/** True in a view that was opened to show one element: the Browser's own bars stay out of the way. */
export const elementView = signal(false);

/** A path elementPop.ts could have produced: `#id` or `tag:nth-of-type(n)` steps joined by ` > `. Nothing else is evaluated. */
export const ID_PATH_STEP = /^#(?:[\w-]|\\[^\n])+$/;

export function validSelector(v: unknown): v is string {
  if (typeof v !== "string" || !v || v.length > MAX_SELECTOR) return false;
  return v.split(" > ").every((step) => ID_PATH_STEP.test(step) || /^(?:[\w-]|\\[^\n])+:nth-of-type\(\d{1,6}\)$/.test(step));
}

/** `path(el)`, for the page scripts: where an element is, as a selector `validSelector` accepts. */
export const PATH_FN = `function path(el){
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el.id) {
        var byId = "#" + CSS.escape(el.id);
        if (byId.length <= ${MAX_SELECTOR} && ${ID_PATH_STEP}.test(byId)) {
          try { if (document.querySelectorAll(byId).length === 1) { parts.unshift(byId); break; } } catch (e) {}
        }
      }
      var tag = el.localName, n = 1, s = el;
      while ((s = s.previousElementSibling)) if (s.localName === tag) n++;
      parts.unshift(CSS.escape(tag) + ":nth-of-type(" + n + ")");
      el = el.parentElement;
    }
    return parts.join(" > ");
  }`;
