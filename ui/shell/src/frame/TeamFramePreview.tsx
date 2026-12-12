import type { AccountNode } from "@mini/types";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { decodeTeamFrameLink, type TeamFrameLocation } from "../state/teamFrameLink";
import { resolveTeamFrameRecipient, type TeamFrameRecipientContext } from "../state/teamFrameRecipient";

/** This is a small projection of the current authorized room read, not a document or a write handle. */
export interface TeamFrameDetails {
  readonly context: TeamFrameRecipientContext;
  readonly frameId: string;
  readonly revision: number;
  readonly text: string;
}

export interface TeamFramePreviewReader {
  currentAccounts(signal: AbortSignal): Promise<readonly AccountNode[]>;
  readProject(account: string, project: string, signal: AbortSignal): Promise<unknown>;
  readFrame(context: Readonly<TeamFrameRecipientContext>, frameId: string, signal: AbortSignal): Promise<TeamFrameDetails | null>;
}

interface PreviewProps {
  /** A local, already-staged selection. The caller drops it on lock or close and advances revision on a new
   * selection or authority change (including changes to Host, account, workspace, or install). */
  selection: { text: string; revision: number } | null;
  activeAccount: string | null;
  reader: TeamFramePreviewReader;
  onClose(): void;
}

type Phase = { kind: "ready" | "reading" | "unavailable" | "closed" } | { kind: "shown"; text: string };

function excerpt(text: string): string {
  // Bound the work and the rendered text, while keeping whole Unicode characters.
  let result = "", count = 0, scanned = 0;
  for (const char of text) {
    scanned += char.length;
    if (scanned > 1002) break;
    const code = char.charCodeAt(0);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) continue;
    if (code === 127 || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) continue;
    result += char;
    if (++count === 500) break;
  }
  return result.trim();
}

/** Inline child of the in-window Search overlay. The parent owns focus, selection and opt-in.
 * No reading on mount, no generic search/open fallback, and no app or writer initialization. */
export function TeamFramePreview({ selection, activeAccount, reader, onClose }: PreviewProps) {
  if (!selection || !activeAccount || !Number.isSafeInteger(selection.revision) || selection.revision < 0) return null;
  const location = decodeTeamFrameLink(selection.text);
  if (!location) return null;
  const { portalFingerprint, orgId, workspaceId, projectId, frameId } = location;
  const key = JSON.stringify([selection.revision, activeAccount, portalFingerprint, orgId, workspaceId, projectId, frameId]);
  return <CurrentPreview key={key} text={selection.text} location={location} activeAccount={activeAccount} reader={reader} onClose={onClose} />;
}

function CurrentPreview({ text, location, activeAccount, reader, onClose }: {
  text: string;
  location: TeamFrameLocation;
  activeAccount: string;
  reader: TeamFramePreviewReader;
  onClose(): void;
}) {
  const heading = useId();
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });
  const pending = useRef<AbortController | null>(null);
  const closed = useRef(false);

  const cancel = () => { pending.current?.abort(); pending.current = null; };
  useLayoutEffect(() => () => { closed.current = true; cancel(); }, []);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    cancel();
    setPhase({ kind: "closed" });
    onClose();
  };

  async function open() {
    if (closed.current || pending.current || (phase.kind !== "ready" && phase.kind !== "unavailable")) return;
    const request = new AbortController();
    const { signal } = request;
    pending.current = request;
    const current = () => !closed.current && !signal.aborted && pending.current === request;
    setPhase({ kind: "reading" });
    try {
      const accounts = await reader.currentAccounts(signal);
      if (!current()) return;
      const context = await resolveTeamFrameRecipient(text, accounts, (account, project) =>
        current() && account === activeAccount ? reader.readProject(account, project, signal) : Promise.resolve(null));
      if (!current()) return;
      if (!context || context.account !== activeAccount) { setPhase({ kind: "unavailable" }); return; }
      const details = await reader.readFrame(Object.freeze({ ...context }), location.frameId, signal);
      if (!current()) return;
      if (!details || details.frameId !== location.frameId || !details.context ||
          details.context.account !== context.account || details.context.org !== context.org ||
          details.context.workspace !== context.workspace || details.context.project !== context.project ||
          !Number.isSafeInteger(details.revision) || details.revision < 1 || typeof details.text !== "string") {
        setPhase({ kind: "unavailable" });
        return;
      }
      setPhase({ kind: "shown", text: excerpt(details.text) });
    } catch {
      if (current()) setPhase({ kind: "unavailable" });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  if (phase.kind === "closed") return null;
  const settled = phase.kind === "shown";
  const reading = phase.kind === "reading";
  return <section class="pal-detail asking" aria-labelledby={heading}>
    <h3 id={heading}>Shared Canvas frame</h3>
    <p class="muted">Read-only frame details. Your workspace stays open.</p>
    <div role="status">{reading ? "Reading the shared frame…" : settled ? "Frame details ready." : ""}</div>
    {phase.kind === "unavailable" && <p role="alert">This frame isn’t available. You can try again.</p>}
    {settled && <div dir="auto" style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{phase.text || "This frame has no text."}</div>}
    <button type="button" aria-disabled={reading || settled || undefined} onClick={() => { void open(); }}>
      {phase.kind === "unavailable" ? "Try again" : "Preview shared frame"}
    </button>
    <button type="button" onClick={close}>Close preview</button>
  </section>;
}
