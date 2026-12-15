import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Kv } from "@mini/sdk";
import type { FeedbackRoom } from "./FeedbackPanel";
import { MAX_COMMENT } from "./feedback";
import { isShapeId, type ShapeId } from "./model";

type Draft = { text: string; sending?: string; refused?: true };
const feedbackDraftPrefix = "canvas-feedback-draft:";

export function feedbackDraftKey(room: FeedbackRoom, author: string, target: string, kind: "frame" | "reply"): string {
  const parts = [room.scope.key, author, room.name, target];
  // Keep the original frame keys; a thread and a frame cannot share a draft, even with identical IDs.
  return feedbackDraftPrefix + JSON.stringify(kind === "reply" ? [...parts, "reply"] : parts);
}

const removedDraftPageSize = 24;

export function frameDraftPrefix(room: FeedbackRoom, author: string): string {
  return feedbackDraftPrefix + JSON.stringify([room.scope.key, author, room.name]).slice(0, -1) + ",";
}

export interface RemovedFrameDrafts {
  drafts: { frame: ShapeId; text: string; pending: boolean }[];
  nextAfter?: string;
}

/** Copy-only: enumerate frame drafts within this exact owner scope, never thread replies or another board. */
export async function readRemovedFrameDrafts(
  kv: Kv, workspace: string, prefix: string, frameExists: (id: ShapeId) => boolean, after: string | null = null,
): Promise<RemovedFrameDrafts> {
  const keys = (await kv.list(prefix, workspace)).sort();
  const missing = keys.flatMap(key => {
    if (!key.startsWith(prefix) || (after !== null && key <= after)) return [];
    const encoded = key.slice(prefix.length);
    let parts: unknown;
    try { parts = JSON.parse("[" + encoded) as unknown; } catch { return []; }
    if (!Array.isArray(parts) || parts.length !== 1 || !isShapeId(parts[0]) || frameExists(parts[0])) return [];
    return [{ frame: parts[0], key }];
  });
  // A previously scanned frame can return or its draft can be discarded while the list is open.
  const page = missing.slice(0, removedDraftPageSize);
  const values = await Promise.all(page.map(async ({ frame, key }) => {
    const value = await kv.get<Draft>(key, workspace);
    if (!value || typeof value.text !== "string" || !value.text.trim() || value.text.length > MAX_COMMENT || frameExists(frame)) return [];
    return [{ frame, text: value.text, pending: typeof value.sending === "string" }];
  }));
  const nextAfter = page.length < missing.length ? page.at(-1)?.key : undefined;
  return { drafts: values.flat(), ...(nextAfter !== undefined ? { nextAfter } : {}) };
}

/** The component using this hook is keyed by the exact draft target. In-flight storage work stays with that key. */
export function useFeedbackDraft(kv: Kv, workspace: string, key: string) {
  const [text, setText] = useState("");
  const [ready, setReady] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const failedRead = useRef(false);
  useLayoutEffect(() => () => { failedRead.current = false; }, []);
  const [sending, setSending] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [cleanupFailed, setCleanupFailed] = useState(false);
  const confirmedId = useRef<string>();
  const [refused, setRefused] = useState(false);
  const [saving, setSaving] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [problem, setProblem] = useState<string>();
  const current = useRef<Draft>();
  const value = useRef("");
  const inFlight = useRef(false);
  const loaded = useRef(false);
  const editRevision = useRef(0);
  const failedEdit = useRef<{ revision: number; text: string }>();
  useLayoutEffect(() => () => { editRevision.current++; }, [kv, workspace, key]);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const reconcile = useRef<string>();

  useEffect(() => {
    let live = true;
    // A new key (another frame, thread or writer) starts unread: until its own draft has loaded nothing can be typed or
    // saved, so text from the previous key can never be written under this one nor be replaced by a late read.
    loaded.current = false;
    failedRead.current = false;
    setReadFailed(false);
    setSaving(false);
    confirmedId.current = undefined;
    setConfirmed(false);
    setCleanupFailed(false);
    setReady(false);
    void kv.get<Draft>(key, workspace).then((draft) => {
      if (!live) return;
      current.current = draft;
      value.current = draft?.text ?? "";
      setText(value.current);
      setSending(draft?.sending);
      setRefused(draft?.refused === true);
      loaded.current = true;
      setReady(true);
    }, () => {
      if (!live) return;
      failedRead.current = true;
      setReadFailed(true);
    });
    return () => { live = false; };
  }, [kv, workspace, key, readAttempt]);

  const retryRead = () => {
    if (!failedRead.current || loaded.current) return;
    failedRead.current = false;
    setReadFailed(false);
    setReadAttempt(n => n + 1);
  };

  const replace = async (next: Draft | undefined) => {
    const swapped = await kv.compareExchange?.(key, current.current, next, workspace);
    if (swapped !== true) throw new Error("This draft could not be saved. Reopen comments to check the saved copy.");
    current.current = next;
  };

  const queue = <T>(write: () => Promise<T>) => {
    const next = writes.current.catch(() => {}).then(write);
    writes.current = next;
    return next;
  };

  const edit = (next: string) => {
    if (!loaded.current || inFlight.current || current.current?.sending) return;
    const revision = ++editRevision.current;
    value.current = next;
    confirmedId.current = undefined;
    setConfirmed(false);
    setText(next);
    setSaving(true);
    void queue(() => replace(next ? { text: next } : undefined)).then(() => {
      if (editRevision.current === revision) { setSaving(false); setRefused(false); setProblem(undefined); }
    }, (e: unknown) => {
      if (editRevision.current !== revision) return;
      failedEdit.current = next.trim() ? { revision, text: next } : undefined;
      setSaving(false);
      setProblem(e instanceof Error ? e.message : "This device could not save your draft.");
    });
  };

  // Claim the draft before asking the SDK to send it. After an uncertain outcome only a matching receipt unlocks it.
  const submit = async (id: string, verify: () => void, send: () => Promise<void>) => {
    if (!loaded.current || inFlight.current || current.current?.sending) return;
    inFlight.current = true;
    try {
      verify();
      await queue(() => replace({ text: value.current, sending: id }));
      try { verify(); } catch (e) {
        // The SDK was never called. Keep the unsent text but drop only the local claim we just made.
        await queue(() => replace({ text: value.current }));
        throw e;
      }
      setSending(id);
      setRefused(false);
      setProblem(undefined);
      await send();
    } catch (e) {
      setSending(current.current?.sending);
      setProblem(e instanceof Error ? e.message : "The comment could not be confirmed.");
    } finally {
      inFlight.current = false;
    }
  };

  const discard = async () => {
    const shown = current.current;
    if (!loaded.current || inFlight.current || !shown?.text || shown.sending || shown.text !== value.current) return;
    inFlight.current = true;
    setDiscarding(true);
    try {
      await queue(async () => {
        if (current.current !== shown || !(await kv.compareExchange?.(key, shown, undefined, workspace))) {
          throw new Error("This draft was not discarded. Reopen comments to check for a newer saved copy.");
        }
        current.current = undefined;
      });
      value.current = "";
      setText(""); setRefused(false); setProblem(undefined);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "This device could not discard the draft.");
    } finally {
      inFlight.current = false;
      setDiscarding(false);
    }
  };

  const clearConfirmed = (id: string) => {
    const exact = current.current;
    if (confirmedId.current !== id || reconcile.current === id || exact?.sending !== id) return;
    const revision = editRevision.current;
    reconcile.current = id;
    setCleanupFailed(false);
    void queue(async () => {
      // Another view may already have acknowledged this send and saved a newer draft at the same key.
      const swapped = await kv.compareExchange?.(key, exact, undefined, workspace);
      if (swapped === true) return undefined;
      const newer = await kv.get<Draft>(key, workspace);
      if (newer !== undefined && (typeof newer?.text !== "string" || newer.sending === id ||
          (newer.sending !== undefined && typeof newer.sending !== "string"))) {
        throw new Error("The saved copy could not be recovered.");
      }
      return newer;
    }).then((newer) => {
      if (editRevision.current !== revision || current.current !== exact) return;
      current.current = newer;
      reconcile.current = undefined;
      if (newer) { confirmedId.current = undefined; setConfirmed(false); }
      setSending(newer?.sending);
      value.current = newer?.text ?? "";
      setText(value.current);
      setRefused(newer?.refused === true);
      setProblem(undefined);
    }, () => {
      if (editRevision.current !== revision || current.current !== exact) return;
      reconcile.current = undefined;
      setCleanupFailed(true);
      setProblem("Comment sent, but this device could not clear the saved copy.");
    });
  };

  const acknowledge = (id: string) => {
    if (confirmedId.current === id || reconcile.current === id || current.current?.sending !== id) return;
    confirmedId.current = id;
    setConfirmed(true);
    clearConfirmed(id);
  };
  const retryCleanup = () => { if (confirmedId.current) clearConfirmed(confirmedId.current); };

  const reject = (id: string) => {
    if (confirmedId.current === id || current.current?.sending !== id || reconcile.current === id) return;
    reconcile.current = id;
    void queue(async () => {
      if (current.current?.sending !== id) return;
      await replace({ text: current.current.text, refused: true });
      setSending(undefined); setRefused(true); setProblem(undefined);
    }).catch(() => {
      reconcile.current = undefined;
      setProblem("Portal refused delivery, but the local copy could not be updated. Reopen comments to check it.");
    });
  };

  const unkeptEdit = () => loaded.current && !current.current?.sending &&
    failedEdit.current?.revision === editRevision.current && value.current !== current.current?.text ? failedEdit.current : undefined;
  const canDiscard = ready && !!text && !sending && !saving && !discarding && current.current?.text === text;
  return { text, ready, readFailed, retryRead, sending, saving, confirmed, cleanupFailed, retryCleanup, refused, problem, edit, submit, acknowledge, reject, canDiscard, discard, discarding, unkeptEdit };
}
