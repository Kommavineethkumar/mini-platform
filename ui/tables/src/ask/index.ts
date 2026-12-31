// The question engine of Mini's tables: a question goes in as data and an answer comes out with the rows behind every figure.
// Pure: nothing here draws, stores, or asks a model anything (model.ts only writes the letter and checks the reply).
export { answer, figure, leftOf, type Total, total } from "./answer";
export { type By, canPart, cross, type Cross, type CrossAsk, type CrossCell, type CrossFigure, type CrossLine, MOST_ACROSS, type PartOf, runsOn } from "./cross";
export { codeOf, compareWords, EMPTY, fold, type Keys, keysOf, NUMBER, once, OTHER, type Words, wordsOf } from "./cells";
export { canCompare, canLimit, canMean, canMeasure, canShare, fits, mended } from "./fits";
export { canBeLatest, everyFor, split } from "./groups";
export { modelAnswer, modelRequest } from "./model";
export { isId, isLevel, isMoneyColumn, spread } from "./names";
export { type Reading, read } from "./read";
export { find, keep, order, values } from "./rows";
export { type Also, endsOf, figureStep, orderWords, type Part, resultWords, say, sayFilter, type Slot, stepOf } from "./say";
export { DAY, MONTH_NAMES, monthStart, nextOf, periodUnit, showDate, showNumber, showPart, showPeriod, startOf, weekdayOf, WEEKDAYS } from "./show";
export { starters } from "./starters";
export { telling, type Telling } from "./telling";
export { todayOf } from "./time";
