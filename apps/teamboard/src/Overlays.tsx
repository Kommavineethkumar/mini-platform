import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Kbd, keyNow, modKey } from "@mini/kit";
import type { Board, Task } from "./core";
import type { BoardApi } from "./portal";
import { CALENDAR_SHORTCUTS, PLAN_SHORTCUTS, SELECT_SHORTCUTS, SHORTCUTS, TABLE_SHORTCUTS, WEEK_SHORTCUTS } from "./keys";
import { TITLE_MAX, buildSnapshot, describeFilter, snapshotError, snapshotTitle } from "./snapshot";
import type { SnapshotFilter, SnapshotRequest } from "./snapshot";
import { mini } from "@mini/sdk";

/** The keyboard shortcuts, as a dialog. */
export function ShortcutsDialog({ canWrite, select = false, plan = false, week = false, table = false, calendar = false, onClose }: { canWrite: boolean; select?: boolean; plan?: boolean; week?: boolean; table?: boolean; calendar?: boolean; onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" sub="They work when you are not typing in a field." width={400} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <dl class="tb-keys">
        {[...SHORTCUTS, ...(table ? TABLE_SHORTCUTS : []), ...(calendar ? CALENDAR_SHORTCUTS : []), ...(select ? SELECT_SHORTCUTS : []), ...(plan ? PLAN_SHORTCUTS : []), ...(week ? WEEK_SHORTCUTS : []), { keys: [modKey(), "Enter"], label: "Save the open task, also while typing", write: true }].filter((s) => canWrite || !s.write).map((s) => (
          <div class="tb-key" key={s.label}>
            <dt>{s.label}</dt>
            <dd>{s.keys.map((k) => <Kbd key={k}>{s.keys.length === 1 ? keyNow(k) : k}</Kbd>)}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

/** Confirms what is shared, then posts the board as filtered to the portal for the members of its workspace or project. */
export function ShareDialog({ api, board, filter, shown, total, view, scope, leftOut, onClose }: {
  api: BoardApi; board: Board; filter: SnapshotFilter; shown: Task[]; total: number; view: "board" | "table";
  scope: { workspaceId: string; projectId?: string };
  /** The person's own project the board is narrowed to on their screen. Said here only: it is not part of what is shared. */
  leftOut?: string; onClose: () => void;
}) {
  const [title, setTitle] = useState(() => snapshotTitle(board, filter, shown.length, total));
  const [reviewedView] = useState(() => ({ api, board, filter, shown, total, view, workspaceId: scope.workspaceId, projectId: scope.projectId }));
  const [notes, setNotes] = useState(true);
  const draft = useRef({ title, notes });
  const sending = useRef(false);
  const composing = useRef(false);
  const [isComposing, setComposing] = useState(false);
  const changeTitle = (value: string) => {
    if (sending.current) return;
    draft.current.title = value.slice(0, TITLE_MAX);
    setTitle(draft.current.title);
  };
  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (!live.current || sending.current) return;
    live.current = false;
    onClose();
  };
  const [error, setError] = useState<string | null>(null);
  const who = [reviewedView.board.workspace?.name, reviewedView.board.project?.name].filter(Boolean).join(" · ") || "this workspace";
  const filterWords = useMemo(() => describeFilter(reviewedView.filter), [reviewedView]);

  const share = async () => {
    const reviewed = { ...draft.current };
    if (!live.current || sending.current || composing.current || !reviewed.title.trim()) return;
    sending.current = true;
    setBusy(true); setError(null);
    let req: SnapshotRequest | null = null;
    try {
      const options = { includeNotes: reviewed.notes, title: reviewed.title };
      const first = buildSnapshot({ ...reviewedView, ...options });
      req = buildSnapshot({ board, workspaceId: scope.workspaceId, projectId: scope.projectId, filter, shown, total, view, ...options });
      if (api !== reviewedView.api || JSON.stringify(req) !== JSON.stringify(first)) {
        throw new Error("The board changed while this snapshot was open. Reopen Share to review the current board.");
      }
      const saved = await api.createSnapshot(req);
      if (!live.current) return;
      const portalTitle = req.title.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
      if (typeof saved?.id !== "string" || !saved.id.trim() || saved.title !== portalTitle ||
          saved.kind !== "report" || saved.visibility !== "org" || saved.workspaceId !== req.share.workspaceId ||
          saved.projectId !== (req.share.projectId ?? null)) {
        throw new Error("Board could not confirm the snapshot was shared. Check Shared in Portal before sending another copy.");
      }
      mini.ui.toast(`Shared with members of ${who}. They can open it in Portal.`);
      onClose();
    } catch (e) {
      if (live.current) {
        sending.current = false;
        setError(snapshotError(e, req));
        setBusy(false);
      }
    }
  };

  const canDismissPassively = () => !composing.current;
  return (
    <Dialog title="Share a snapshot" sub={`A read-only copy of this board for members of ${who}.`} width={440}
      canEscape={canDismissPassively} onClose={() => { if (canDismissPassively()) close(); }}
      footer={<><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" icon="share" onClick={() => void share()} disabled={busy || isComposing || !title.trim()}>{busy ? "Sharing…" : "Share snapshot"}</Button></>}>
      <div class="tb-share">
        <Field label="Title" value={title} onInput={changeTitle} disabled={busy}
          onCompositionStart={() => { if (!sending.current) { composing.current = true; setComposing(true); } }}
          onCompositionEnd={(value) => {
            if (!composing.current) return;
            changeTitle(value);
            composing.current = false;
            setComposing(false);
          }} />
        <p class="muted tb-share-sum"><span class="num">{reviewedView.shown.length}</span> of <span class="num">{reviewedView.total}</span> {reviewedView.total === 1 ? "task" : "tasks"}{filterWords ? <>, filtered by {filterWords}</> : ", no filters"}. It does not change when the board does.</p>
        {leftOut && <p class="muted tb-share-sum">The filter “In {leftOut}” is left out. Only you see your projects.</p>}
        <Checkbox checked={notes} onChange={(v) => { if (!sending.current) { draft.current.notes = v; setNotes(v); } }} label="Include task notes" sub="Leave them out if a note holds anything private." disabled={busy} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
