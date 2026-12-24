// The shared parts of Mini's tables that this app is made of. One place, so a test can put a stand-in in for any of them.
export { openTable, withCells } from "@mini/tables/file";
export { answer, find, fits, keep, modelAnswer, modelRequest, order, read, showNumber, starters } from "@mini/tables/ask";
export { AnswerView, AskBox, ColumnMenu, Conditions, Grid, Sentence } from "@mini/tables/view";
export { answerNote, answerTable, answerTitle, forms, headline } from "@mini/tables/view";
