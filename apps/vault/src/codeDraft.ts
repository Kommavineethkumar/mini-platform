// A 2FA code being added (AddCode.tsx), as the app holds it. Pure.
import type { ExportPart } from "./migration";

/** A new login that starts with a setup key. */
export interface NewWithCode { name: string; username: string; totpSecret: string }
/** What was begun: a link or key, the login chosen for it, and the pictures of an export that were read. The app holds it, in memory only, so it is there again after Vault was hidden or locked. */
export interface CodeDraft { text: string; chosen: string | null; parts: readonly ExportPart[]; /** The codes of the export were added: only what came of it still shows. */ finished?: true }
export const noCode = (): CodeDraft => ({ text: "", chosen: null, parts: [] });
/** Whether something in it would have to be typed or read again. */
export const codeBegun = (d: CodeDraft | null): boolean => !!d && !d.finished && (!!d.text.trim() || d.parts.length > 0);
