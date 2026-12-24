// The question engine of Mini's tables: a question goes in as data and an answer comes out with the rows behind every figure.
// Pure: nothing here draws, stores, or asks a model anything (model.ts only writes the letter and checks the reply).
export { answer } from "./answer";
export { canCompare, canLimit, canMean, canMeasure, canShare, fits, mended } from "./fits";
export { canBeLatest, everyFor } from "./groups";
export { modelAnswer, modelRequest } from "./model";
export { type Reading, read } from "./read";
export { find, keep, order, values } from "./rows";
export { type Also, endsOf, figureStep, orderWords, type Part, resultWords, say, sayFilter, type Slot, stepOf } from "./say";
export { nextOf, periodUnit, showDate, showNumber, showPart, showPeriod, startOf, WEEKDAYS } from "./show";
export { starters } from "./starters";
export { telling, type Telling } from "./telling";
export { todayOf } from "./time";
