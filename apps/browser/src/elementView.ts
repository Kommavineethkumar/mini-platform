// What every view needs to know about pop-out element windows, without the picker and isolate scripts (elementPop.ts), which
// load only when the person pops out part of a page or this window was opened to show one element.
import { signal } from "@preact/signals";

export { ID_PATH_STEP, MAX_SELECTOR, PATH_FN, validSelector } from "./core/elementPath";

/** True in a view that was opened to show one element: the Browser's own bars stay out of the way. */
export const elementView = signal(false);
