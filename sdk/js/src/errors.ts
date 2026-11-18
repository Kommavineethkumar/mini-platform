import type { CollabEntry, CollabErrorCode, CollabRole, CollabScopeKind, ErrorCode, MiniError } from "@mini/types";

/** Every failure from the host or the bridge surfaces as a MiniApiError with a stable `code`. */
export class MiniApiError extends Error {
  readonly code: ErrorCode | "network_error" | "not_ready" | "not_in_mini";
  readonly status: number;
  readonly detail?: unknown;
  /** How long the answer asked to wait before trying again (`Retry-After`, or the host's `detail.retryAfterMs`). */
  readonly retryAfterMs?: number;
  constructor(code: MiniApiError["code"], message: string, status = 0, detail?: unknown, retryAfterMs?: number) {
    super(message);
    this.name = "MiniApiError";
    this.code = code;
    this.status = status;
    this.detail = detail;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
  toJSON(): MiniError {
    return { code: this.code as ErrorCode, message: this.message, detail: this.detail };
  }
}

export const isMiniError = (e: unknown): e is MiniApiError => e instanceof MiniApiError;

/** Turn an unknown thrown value into a plain `{code, message}` (for replying over the bridge). */
export function toMiniError(e: unknown): MiniError {
  if (e instanceof MiniApiError) return e.toJSON();
  if (e && typeof e === "object" && "code" in e && "message" in e) return { code: String((e as any).code) as ErrorCode, message: String((e as any).message) };
  return { code: "internal", message: e instanceof Error ? e.message : String(e) };
}

// ------------------------------------------------------------------ collaborative rooms (mini.collab)

const COLLAB_BASE: Record<CollabErrorCode, [MiniApiError["code"], number]> = {
  collab_forbidden: ["forbidden", 403],
  collab_conflict: ["conflict", 409],
  collab_closed: ["invalid_input", 410],
  collab_too_large: ["invalid_input", 413],
  collab_invalid: ["invalid_input", 400],
  collab_offline: ["network_error", 0],
};

/** Every failure of a collab room. `collabCode` says which; the base `code` / `status` keep `isMiniError` handling working. */
export class CollabError extends MiniApiError {
  readonly collabCode: CollabErrorCode;
  constructor(collabCode: CollabErrorCode, message: string, detail?: unknown) {
    super(COLLAB_BASE[collabCode][0], message, COLLAB_BASE[collabCode][1], detail);
    this.name = "CollabError";
    this.collabCode = collabCode;
  }
}

/** The person's role does not allow this change. Thrown before any I/O; the portal's 403 maps to the same error. */
export class CollabPermissionError extends CollabError {
  readonly action: "write" | "arrange";
  readonly role: CollabRole;
  readonly scope: CollabScopeKind;
  constructor(action: "write" | "arrange", role: CollabRole, scope: CollabScopeKind, message: string) {
    super("collab_forbidden", message, { action, role, scope });
    this.name = "CollabPermissionError";
    this.action = action;
    this.role = role;
    this.scope = scope;
  }
}

/** An `ifSeq` write lost: `current` is what is there now (`value` is undefined when the entry is gone). */
export class CollabConflictError extends CollabError {
  readonly current: CollabEntry<unknown>;
  constructor(current: CollabEntry<unknown>, message = `"${current.id}" was changed by someone else.`) {
    super("collab_conflict", message, { current });
    this.name = "CollabConflictError";
    this.current = current;
  }
}

/** The room was closed (by `close()` or because the scope changed). */
export class CollabClosedError extends CollabError {
  constructor(message = "This room is closed.") {
    super("collab_closed", message);
    this.name = "CollabClosedError";
  }
}

export const isCollabError = (e: unknown): e is CollabError => e instanceof CollabError;
export const isCollabPermissionError = (e: unknown): e is CollabPermissionError => e instanceof CollabPermissionError;
