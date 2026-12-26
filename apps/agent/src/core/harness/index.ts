// The harness: see ./types.ts for what it is and docs/design/agent-harnesses.md for why.
export * from "./types";
export { isOwnId, OWN_SETUPS, specOf, withOwn } from "./builtin";
export { HarnessRun, type HarnessPort, type Shown } from "./run";
export { WORK_NOTE } from "./prompt";
export { checkRequest, missingParts, type RequestCheck, type RequestMark } from "./request";
