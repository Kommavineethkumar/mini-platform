// The question engine of Mini's tables: a question goes in as data and an answer comes out with the rows behind every figure.
// Pure: nothing here draws, stores, or asks a model anything (model.ts only writes the letter and checks the reply).
export { answer } from "./answer";
export { canMeasure, fits } from "./fits";
export { modelAnswer, modelRequest } from "./model";
export { type Reading, read } from "./read";
export { find, keep, order, values } from "./rows";
export { orderWords, type Part, say, sayFilter, type Slot } from "./say";
export { showDate, showNumber } from "./show";
export { starters } from "./starters";
