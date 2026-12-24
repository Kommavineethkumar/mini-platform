// A column that works itself out: "price times stock", "10% of amount", "month of date". A work goes in as data and a result comes out
// for each row (reckon.ts), as a sentence (say.ts), from plain words (read.ts), or as a formula of Excel (formula.ts). Pure.
export { readWork } from "./check";
export { whyValues } from "./formula";
export { cutShort, withDigits } from "./reckon";
export { type Asked, read } from "./read";
export { BETWEEN, digitWords, filterFrom, OPS, PARTS, sayWork, testFrom, testWords, type WorkPart, type WorkSlot, workWords } from "./say";
export { kindsFor, type KindOf, kindOf, nameFor, startWith, suggested } from "./start";
export { isCol, leansOn, usesOf, workTo } from "./terms";
