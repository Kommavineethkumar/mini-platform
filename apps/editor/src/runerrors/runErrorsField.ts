// Errors from your last run, in the code (Labs, `labsRunErrors`), the CodeMirror half (./errorField). Part of the lazy editor chunk
// (editorCore.ts).
import { errorField } from "./errorField";

const { slot, ...marks } = errorField((warning) => (warning ? "A warning from your last run" : "From your last run"));
export { marks as runMarks, slot as runErrorsSlot };
