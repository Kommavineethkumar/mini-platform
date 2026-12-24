// Every CodeMirror value the Editor uses, as one module, so it can sit behind a single dynamic import (editorCoreLazy.ts).
// Nothing else in the entry may import a value from @codemirror/* or ./cm: types only.
export { gotoLine } from "@codemirror/search";
export { EditorSelection, EditorState, Text, Transaction } from "@codemirror/state";
export { EditorView } from "@codemirror/view";
export { baseExtensions, langCompartment, replaceDocOnce, tabLeaves, toggleTabOut, wrapCompartment, wrapExtension } from "./cm";
export { endPlaceLitIn, placeLitEffect } from "./placeLitField";
export { rewindGhostEffect, rewindGhostShows } from "./rewindGhostField";
