export type EditorCore = typeof import("./editorCore");

/** What a person reads then. */
export const CORE_FAILED = "The text editor could not be loaded. Open the file again to retry.";

/** A failed load of the editor chunk. The browser's own message names a hashed asset URL and differs per engine, so every failure reads the same. */
export class EditorCoreError extends Error {
  constructor(cause: unknown) {
    super(CORE_FAILED);
    this.name = "EditorCoreError";
    this.cause = cause;
  }
}

let core: EditorCore | undefined;
let pending: Promise<EditorCore> | undefined;

/** The core once a load has finished, else undefined. A buffer or a view exists only after that, so code holding one always gets the core here. */
export const loadedEditorCore = (): EditorCore | undefined => core;

/**
 * CodeMirror and the Editor's setup of it, fetched on the first call (the first file or draft, never an empty Editor).
 * Calls made while it loads share that one load and a finished one is kept; a failed one is forgotten, so the next call tries again.
 */
export function loadEditorCore(): Promise<EditorCore> {
  pending ??= import("./editorCore").then(
    (m) => { core = m; return m; },
    (e: unknown) => { pending = undefined; throw new EditorCoreError(e); },
  );
  return pending;
}
