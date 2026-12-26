// The harness: see ./types.ts for what it is and docs/design/agent-harnesses.md for why.
export * from "./types";
export { OWN_SETUPS, specOf } from "./builtin";
export { HarnessRun, type HarnessPort, type Shown } from "./run";
export { WORK_NOTE } from "./prompt";
export { checkRequest, missingParts, type RequestCheck, type RequestMark } from "./request";
