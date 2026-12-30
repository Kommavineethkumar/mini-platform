// The shared parts of Mini's tables that this app is made of. One place, so a test can put a stand-in in for any of them.
export { canHold } from "@mini/tables";
export { countRows, csvBytes, cut, holdsAnything, newTable, openTable, pastedTable, put, rowsIn, runsOf, withChanges, within, xlsxBytes, type Making, countFilled, type Filled, Work } from "@mini/tables/file";
export { answer, find, fits, keep, modelAnswer, modelRequest, order, read, showNumber, starters } from "@mini/tables/ask";
export { apart, atFirst, fixOf, look, say, size, unadded, uncounted, type Chosen, type Finding, type Fix } from "@mini/tables/tidy";
export { type Compared, compareTables, differenceRows, type Match, matchRows, namesFor, type Older, type Pair, sharedColumns, type Steps, suggestKey, suggestPairs, unmatched } from "@mini/tables/match";
export { TidyList, CompareSentence, Differences, FewCells, foundWords, matchNotes, MatchSentence } from "@mini/tables/view";
export { AnswerView, AskBox, ColumnMenu, Conditions, Grid, grouped, type GridLayout, type GridRowsMore, MOST_FROZEN, MOST_GROUPS, MOST_RULES, readRule, RowMenu, type Rule, Sentence } from "@mini/tables/view";
export { WorkBox } from "@mini/tables/view";
export { leansOn, nameFor, suggested, usesOf, whyValues, withDigits, workTo, workWords } from "@mini/tables/work";
export { answerNote, answerTable, answerTitle, forms, headline, pasted } from "@mini/tables/view";
