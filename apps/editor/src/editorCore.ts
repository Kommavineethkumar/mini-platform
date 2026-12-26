// Every CodeMirror value the Editor uses, as one module, so it can sit behind a single dynamic import (editorCoreLazy.ts).
// Nothing else in the entry may import a value from @codemirror/* or ./cm: types only.
export { isolateHistory, redo, undo } from "@codemirror/commands";
export { openSearchPanel } from "@codemirror/search";
export { EditorSelection, EditorState, Text, Transaction } from "@codemirror/state";
export { EditorView } from "@codemirror/view";
export { baseExtensions, goToLine as gotoLine, langCompartment, readExtensions, replaceDocOnce, tabLeaves, toggleTabOut, wrapCompartment, wrapExtension } from "./cm";
export { changesNow, linesBefore, markChangesFrom, putChangeBack } from "./changes/changesField";
export { fillCodeSlot } from "./code/codeSlot";
export { colored, nameSpan, namesCardUp, namesIn, showNamesCard, treeOf } from "./names/namesField";
export { goToProblem, problemsShown, showProblems } from "./problems/problemsField";
export { clearRunMarks } from "./run/marksSlot";
export { openRunError, runNow, showRun } from "./run/runField";
export { nextStop, putCardsAway, stopsNow } from "./run/stops";
export { goToRunError, runPlace, runShown, showRunErrors } from "./runerrors/runErrorsField";
export { siteMarks } from "./site/siteField";
export { endPlaceLitIn, placeLitEffect } from "./placeLitField";
export { rewindGhostEffect, rewindGhostShows } from "./rewindGhostField";
export { toggleLink, toggleMark } from "./textMarks";
export { defaultIndent, detectIndent } from "./indent/detect";
export { conflictsSlot } from "./conflicts/slot";
export { guidesSlot } from "./guides/slot";
export { valuesSlot } from "./seevalue/slot";
export { writingSlot } from "./writing/slot";
export { waySlot } from "./wayfinding/slot";
export { indentExtension } from "./indent/indentField";
export { keepIndents } from "./indent/keep";
export { KindItems } from "./langs/KindItems";
export { loadColours } from "./langs/load";
