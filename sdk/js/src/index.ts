import { createMini } from "./mini";
import { withLifecycle } from "./lifecycle";

export * from "@mini/types";
export { createMini, mintStandalone, type MintStandaloneOptions, type ViewHandoff, type ViewParamsListener } from "./mini";
export type { ActionMap, WorkerActions } from "./worker";
export type { Mini, MiniEnv, MiniEventMap, UiHandlerCtx, InvokeOptions, InvokeOrWaitOptions, ReadyOptions } from "./mini";
export { MiniApiError, isMiniError, toMiniError, CollabError, CollabPermissionError, CollabConflictError, CollabClosedError, isCollabError, isCollabPermissionError } from "./errors";
export { SSEParser, sseEvents } from "./sse";
export { RelayRpc } from "./relayRpc";
export type { SSEEvent } from "./sse";
export { Bridge, windowEnv } from "./bridge";
export type { BridgeEnv } from "./bridge";
export { PROTOCOL, isEnvelope, parseInit } from "./protocol";
export type { Envelope, InitInfo, Theme } from "./protocol";
export type { Kv, Fs, FsEntry, FsStat, NetInit, NetResponse, ModelChunk, ModelRequest, ModelMessage, VaultItemMeta, ActivityQuery, Notify, ToastOptions } from "./caps";
export type { PtyApi, PtyConnection, PtySession, PtySnapshot, PtySpawnOptions } from "./pty";
export type { Git } from "./git";
export { makeGit } from "./git";
export { connectPty } from "./pty";
export type { Webview, WebviewCreateOptions, WebviewEvent, WebviewInfo, FindResult, Bounds } from "./webview";
export type { MiniUi, ContextMenuItem, OpenViewOptions } from "./ui";
export type { OccludeUi } from "./occlude";
export * from "./island";
export { onLifecycle, lifecycleState, withLifecycle, type LifecycleState, type LifecycleInfo } from "./lifecycle";
export { intentOf, INTENT_TIMEOUT_MS, type MiniIntents, type IntentRequest, type IntentDelivery } from "./intents";
export { makeStatus, type MiniStatus } from "./status";
export * from "./activities";
export * from "./link";
export { checkWidgetData, isWidgetData, WIDGET_KINDS, WIDGET_TINTS, type MiniWidgets } from "./widgets";
export { SIDEBAR_COMMANDS, type MiniSidebar, type SidebarEntry, type SidebarEntryKind, type SidebarCommand, type SidebarCommandArgs } from "./sidebar";
export { createCollabRoom, makeCollab, personalDriver, teamDriver } from "./collab";
export type { MiniCollab, CollabHost, CollabAccess, CollabRoom, CollabRoomOptions, CollabOp, CollabResult, CollabEvents, CollabStatus, CollabChangeOrigin, CollabDriver, CollabDriverContext, CollabDriverEvent, CollabSendResult, CollabLoadResult } from "./collab";
export { bindReadOnly, type CollabUiRoot } from "./collabUi";
export { makeMessages, isRetryable as isRetryableMessageError, MESSAGES_QUEUE_KEY } from "./messages";
export type { MiniMessages, MessagesHost, MessagesTarget, ConversationHandle, SendInput, MailInput, CreateConversationInput, MessageSendFailure, QueuedSend } from "./messages";

/** The singleton for the current page. `await mini.ready()` first. */
export const mini = withLifecycle(createMini());
