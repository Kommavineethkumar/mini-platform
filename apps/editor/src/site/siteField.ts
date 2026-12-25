// Errors of the page being built, in the code (Labs, `labsYourPage`), the CodeMirror half (../runerrors/errorField). Part of the lazy
// editor chunk (editorCore.ts).
import { stopsNow } from "../run/stops";
import { errorField } from "../runerrors/errorField";

const { slot, ...marks } = errorField(() => "From your page", (view) => stopsNow(view).length);
export { marks as siteMarks, slot as siteErrorsSlot };
