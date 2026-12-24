// The shared parts of Mini's tables that this app is made of. One place, so a test can put a stand-in in for any of them.
export { countRows, csvBytes, cut, holdsAnything, newTable, openTable, pastedTable, put, rowsIn, runsOf, withChanges, xlsxBytes, type Making } from "@mini/tables/file";
export { answer, find, fits, keep, modelAnswer, modelRequest, order, read, showNumber, starters } from "@mini/tables/ask";
export { AnswerView, AskBox, ColumnMenu, Conditions, Grid, RowMenu, Sentence } from "@mini/tables/view";
export { WorkBox } from "@mini/tables/view";
export { leansOn, nameFor, suggested, usesOf, whyValues, withDigits, workTo, workWords } from "@mini/tables/work";
export { answerNote, answerTable, answerTitle, forms, headline, pasted } from "@mini/tables/view";
