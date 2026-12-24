// Every CodeMirror value the Editor uses, as one module, so it can sit behind a single dynamic import (editorCoreLazy.ts).
// Nothing else in the entry may import a value from @codemirror/* or ./cm: types only.
export { isolateHistory, redo, undo } from "@codemirror/commands";
export { gotoLine, openSearchPanel } from "@codemirror/search";
export { EditorSelection, EditorState, Text, Transaction } from "@codemirror/state";
export { EditorView } from "@codemirror/view";
export { baseExtensions, langCompartment, readExtensions, replaceDocOnce, tabLeaves, toggleTabOut, wrapCompartment, wrapExtension } from "./cm";
export { changesNow, linesBefore, markChangesFrom, putChangeBack } from "./changes/changesField";
export { colored, nameSpan, namesCardUp, namesIn, showNamesCard, treeOf } from "./names/namesField";
export { goToProblem, openProblem, problemsNow, showProblems } from "./problems/problemsField";
export { openRunError, putCardsAway, runNow, showRun } from "./run/runField";
export { goToRunError, runPlace, runShown, showRunErrors } from "./runerrors/runErrorsField";
export { endPlaceLitIn, placeLitEffect } from "./placeLitField";
export { rewindGhostEffect, rewindGhostShows } from "./rewindGhostField";
export { toggleLink, toggleMark } from "./textMarks";
export { defaultIndent, detectIndent } from "./indent/detect";
export { conflictsSlot } from "./conflicts/slot";
export { guidesSlot } from "./guides/slot";
export { historyAsked, historyForgets, historyIn, historyOf, historySays, historyTold, putLines } from "./history/lineField";
export { indentExtension } from "./indent/indentField";
export { keepIndents } from "./indent/keep";
export { KindItems } from "./langs/KindItems";
export { loadColours } from "./langs/load";
