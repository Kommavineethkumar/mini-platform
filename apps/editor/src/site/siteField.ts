// Errors of the page being built, in the code (Labs, `labsYourPage`), the CodeMirror half (../runerrors/errorField). Part of the lazy
// editor chunk (editorCore.ts).
import { errorField } from "../runerrors/errorField";

const { slot, ...marks } = errorField(() => "From your page");
export { marks as siteMarks, slot as siteErrorsSlot };
