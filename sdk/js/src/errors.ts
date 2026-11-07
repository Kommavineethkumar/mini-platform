import type { ErrorCode, MiniError } from "@mini/types";

/** Every failure from the host or the bridge surfaces as a MiniApiError with a stable `code`. */
export class MiniApiError extends Error {
  readonly code: ErrorCode | "network_error" | "not_ready" | "not_in_mini";
  readonly status: number;
  readonly detail?: unknown;
  constructor(code: MiniApiError["code"], message: string, status = 0, detail?: unknown) {
    super(message);
    this.name = "MiniApiError";
    this.code = code;
    this.status = status;
    this.detail = detail;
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
