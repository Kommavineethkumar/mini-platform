// Where an element is on a page, as a selector: plain text and checks only, so the Browser's worker can use it too (the worker has
// no page and no signals). The window flag that goes with it for views is in ../elementView.ts.

/** The longest element path carried in a window's params. */
export const MAX_SELECTOR = 2000;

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
