// The window's loaded code (windowModule.ts loads it and sets this). In a file of its own, so that state which only waits for the
// code does not import the file that names it: the page's stylesheet follows the order of the imports, `import()` included, and
// the frame's rules have to come after styles.css (styleOrder.test.ts).
import { signal } from "@preact/signals";

export type WindowModule = typeof import("../frame/WindowApp");
/** The loaded module, or null while it is on its way. */
export const windowModule = signal<WindowModule | null>(null);
