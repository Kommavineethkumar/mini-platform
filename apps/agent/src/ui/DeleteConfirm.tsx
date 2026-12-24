// The question asked before a chat or a bot is deleted (DC3): what goes, what stays, and the two choices that are the
// person's (what only this chat taught, the files the agent made). A bot is asked about by name, because more goes
// with it than with a chat: its picture, its memory, its triggers and the record of its runs.
import { Button, Checkbox } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { readSettings } from "../core/settings";
import type { ConversationSummary } from "../core/types";
import { toast, toastError } from "./common";
import type { Controller, DeletePreview } from "./controller";
import { LEAVING_MS, canUndoDelete } from "./uiState";

const NOTHING: DeletePreview = { learned: [], removable: [], kept: [] };
const CHAT_DATA = "messages, attachments, run traces, usage counts, unsent draft and finished-task records";

/** Said only for a chat that can come back (`canUndoDelete`): nothing of it is removed before the time is over. */
const UNDO_WORDS = `You have ${LEAVING_MS / 1000} seconds to undo. Then it is gone for good.`;

/** The words of a deletion: a bot's by its name, a chat's as a chat. */
export function deleteWords(cv: Pick<ConversationSummary, "bot" | "title">) {
  if (!cv.bot) {
    return { label: "Delete chat", title: "Delete this chat?", what: `This deletes its ${CHAT_DATA}.`, action: "Delete chat", failed: "Could not delete chat", done: "Chat deleted" };
  }
  const name = cv.title.trim() || "this bot";
  return {
    label: `Delete ${name}`,
    title: `Delete ${name}?`,
    what: `This deletes the bot and everything kept for it: its picture, memory, triggers and run history, and its chat's ${CHAT_DATA}.`,
    action: "Delete bot",
    failed: `Could not delete ${name}`,
    done: `${name} deleted`,
  };
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * The confirmation itself. On its own it is an alert dialog with its title (the chat list's menu shows it in place);
 * `bare` leaves the title and the role to the dialog it is put in, and puts Cancel first, where that dialog's focus
 * lands. `onLoaded` tells a popup that sizes itself that the list of what goes has arrived.
 */
type DeleteConfirmProps = { c: Controller; cv: ConversationSummary; running: boolean; onClose: () => void; onLoaded?: () => void; bare?: boolean; /** Offered where the chat can be put away instead, which can be undone. */ onArchive?: (() => void) | undefined };
export function DeleteConfirm(props: DeleteConfirmProps) {
  return <DeleteReview key={props.cv.id} {...props} />;
}
function DeleteReview({ c, cv, running, onClose, onLoaded, bare, onArchive }: DeleteConfirmProps) {
  const [preview, setPreview] = useState<DeletePreview | null>();
  const latestPreview = useRef<DeletePreview | null>();
  const [attempt, setAttempt] = useState(0);
  const finished = useRef(false);
  const loading = preview === undefined;
  const [forgetMemory, setForgetMemory] = useState(readSettings(c.mini.settings).memoryConfig.forgetWithChat);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const choices = useRef({ forgetMemory, deleteFiles });
  useEffect(() => {
    let live = true;
    void c.deletePreview(cv.id).catch(() => null).then((p) => {
      if (!live || finished.current) return;
      latestPreview.current = p;
      setPreview(p);
      onLoaded?.();
    });
    return () => { live = false; };
  }, [cv.id, attempt]);
  const retry = () => {
    if (finished.current || latestPreview.current !== null) return;
    latestPreview.current = undefined;
    setPreview(undefined);
    setAttempt(n => n + 1);
  };
  const w = deleteWords(cv);
  useLayoutEffect(() => () => { finished.current = true; }, []);
  const claimReview = () => {
    if (finished.current) return false;
    finished.current = true;
    return true;
  };
  const cancel = () => { if (claimReview()) onClose(); };
  const del = async () => {
    if (loading || latestPreview.current !== preview || !claimReview()) return;
    const cleanup = {
      forgetMemory: !!preview?.learned.length && choices.current.forgetMemory,
      deleteFiles: !cv.bot && !!preview?.removable.length && choices.current.deleteFiles,
    };
    onClose();
    try {
      const r = await c.deleteChat(cv.id, cleanup);
      // Still to come back: the list says so, with Undo, and what goes with it goes later.
      if (!r) return;
      const bits = [
        r.forgotten ? `forgot ${count(r.forgotten, "note")}` : "",
        r.filesDeleted ? `deleted ${count(r.filesDeleted, "file")}` : "",
        r.filesAsked ? `${r.filesAsked} file deletion${r.filesAsked === 1 ? " needs" : "s need"} your OK in Requests` : "",
      ].filter(Boolean);
      // A chat that took nothing else with it just leaves the list; a bot is always said to be gone.
      if (bits.length) toast(c, `${w.done}: ${bits.join(", ")}.`);
      else if (cv.bot) toast(c, `${w.done}.`);
    } catch (e) {
      toastError(c, `${w.failed}: ${e instanceof Error ? e.message : String(e)}. Retry deletion if cleanup started.`);
    }
  };
  const { learned, removable, kept } = preview ?? NOTHING;
  const undo = canUndoDelete(cv);
  const body = (
    <>
      <div class="muted">{w.what}{running ? undo ? " The run going in it stops, and Undo does not start it again." : " The run going in it stops first." : ""} {undo ? UNDO_WORDS : "You cannot undo this."}{onArchive ? " Archive it instead to take it off the list and keep it." : ""}</div>
      {loading && <div class="muted" role="status">Checking related notes and files…</div>}
      {preview === null && <div class="muted">
        <span role="status">Mini couldn’t check related notes or files. Optional cleanup won’t run.</span>{" "}
        <Button size="sm" kind="ghost" onClick={retry}>Retry cleanup preview</Button>
      </div>}
      {learned.length > 0 && (
        <Checkbox checked={forgetMemory} onChange={(v) => { choices.current.forgetMemory = v; setForgetMemory(v); }} label={`Forget the ${count(learned.length, "thing")} only this chat taught the agent`} />
      )}
      {removable.length > 0 && cv.bot && <div class="muted">Bot-created files are kept; delete them separately if needed.</div>}
      {removable.length > 0 && !cv.bot && (
        <Checkbox checked={deleteFiles} onChange={(v) => { choices.current.deleteFiles = v; setDeleteFiles(v); }} label={`Also delete the ${count(removable.length, "file")} the agent made (${removable.slice(0, 3).map((f) => f.title).join(", ")}${removable.length > 3 ? ", …" : ""})`} />
      )}
      {undo && (forgetMemory && learned.length > 0 || deleteFiles && removable.length > 0) && <div class="muted">What you tick goes when the {LEAVING_MS / 1000} seconds are over, and can't come back after that.</div>}
      {kept.length > 0 && (
        <div class="muted">{count(kept.length, "file")} the agent wrote {kept.length === 1 ? "stays where it is: it" : "stay where they are: they"} replaced something or can't be removed from here.</div>
      )}
      <div class="delete-confirm-actions">
        {bare && <Button size="sm" onClick={cancel}>Cancel</Button>}
        <Button size="sm" kind="danger" disabled={loading} onClick={() => void del()}>{w.action}</Button>
        {onArchive && <Button size="sm" onClick={() => { if (claimReview()) { onClose(); onArchive(); } }}>Archive instead</Button>}
        {!bare && <Button size="sm" onClick={cancel}>Cancel</Button>}
      </div>
    </>
  );
  if (bare) return <div class="delete-confirm bare">{body}</div>;
  return (
    <div class="delete-confirm" role="alertdialog" aria-label={w.label}>
      <div class="delete-confirm-title">{w.title}</div>
      {body}
    </div>
  );
}
