import { withLifecycle } from "./lifecycle";
import { createMini } from "./mini";

/** The singleton for the current page. `await mini.ready()` first. */
export const mini = /*#__PURE__*/ withLifecycle(/*#__PURE__*/ createMini());
