// MoldScript: a JavaScript subset with an interpreter of its own, for scripts that Mini runs without `eval`. A script sees only
// the globals it is handed: no files, no network, no timers, no way to the app around it. Moldable's scripts and the Agent's
// "many steps in one go" (apps/agent/src/core/script.ts) run on the same engine.
export { stdlib } from "./builtins";
export { errorText, Halt, safeString, type Frame, type RunResult, type ScriptError } from "./errors";
export { BLOCKED, Interpreter } from "./interp";
export type { Expr, Pattern, Stmt } from "./ast";
export { parse } from "./parse";
