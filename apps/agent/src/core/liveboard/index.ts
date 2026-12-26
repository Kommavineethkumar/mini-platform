// Live board (Labs, off by default): the Agent thinks on a Canvas board while it works.
// Spec: docs/superpowers/specs/2026-12-11-live-board-design.md (sections 4 to 7, 10.3, 10.4).
export * from "./types";
export { LiveBoard, boardPrompt, type BoardDeps } from "./board";
export { applyDraw, currentStep, newDoc, renderDoc, sourceSteps, syncDoc } from "./doc";
export { boardChangesBlock, holdReason, isRiskyClass, openEdits, ownerEdits, respond, settle, takeEdits } from "./edits";
export { boardInboxKey, clearInbox, deliverEdits, parseEdit, readInbox, requestBoard, type BoardInbox, type BoardRequest } from "./inbox";
export { boardSpecs } from "./tools";
export { applyToCanvas, Coalescer } from "./writer";
export { BoardBlocks, drawsInWords, planItems, readBlock } from "./words";
export { boardStatus, liveBoardOptions, onSide, type BoardStatus } from "./view";
