// The shared parts of Mini's tables that this app is made of. One place, so a test can put a stand-in in for any of them.
export { countRows, csvBytes, cut, holdsAnything, newTable, openTable, pastedTable, put, rowsIn, runsOf, withChanges, within, xlsxBytes, type Making } from "@mini/tables/file";
export { answer, find, fits, keep, modelAnswer, modelRequest, order, read, showNumber, starters } from "@mini/tables/ask";
export { apart, atFirst, fixOf, look, say, size, uncounted, type Chosen, type Finding, type Fix } from "@mini/tables/tidy";
export { TidyList } from "@mini/tables/view";
export { AnswerView, AskBox, ColumnMenu, Conditions, Grid, RowMenu, Sentence } from "@mini/tables/view";
export { answerNote, answerTable, answerTitle, forms, headline, pasted } from "@mini/tables/view";
