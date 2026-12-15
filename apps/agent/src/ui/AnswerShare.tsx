import type { ComponentChildren } from "preact";
import { Button, Dialog, IconButton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { answerShareSupport, type AnswerSharePortal, type AnswerShareReceipt, type AnswerShareScope } from "../core/answer-share";
import { answerShareJournal, type AnswerShareOutcome } from "../core/answer-share-journal";
import type { KvStore } from "../core/types";

export interface ReviewedAnswer { runId: string; title: string; content: string }
type Journal = ReturnType<typeof answerShareJournal>;
type Review = { answer: ReviewedAnswer; project: string; organisation: string; account: string; journal: Journal; pending: boolean; result?: AnswerShareOutcome };
type Opening = { phase: "new" | "checking" | "retry" | "finished"; current: () => boolean; retry: () => void };

const messages = {
  unsupported: "This Portal does not support sharing Agent answers yet.",
  "out-of-scope": "This answer’s original project is not available to this account.",
  unconfirmed: "Could not check this Portal. Nothing was sent.",
} as const;

export function AnswerShare({ answer, scope, portal, kv, current, verify, onOpen, children }: {
  answer: ReviewedAnswer; scope: AnswerShareScope; portal: AnswerSharePortal; kv: KvStore;
  current: () => boolean; verify: () => Promise<boolean>;
  onOpen?: (receipt: AnswerShareReceipt) => boolean;
  children?: ComponentChildren;
}) {
  const [review, setReview] = useState<Review>();
  const [open, setOpen] = useState(false);
  const [operation, setOperation] = useState<"checking" | "sharing">();
  const busy = operation !== undefined;
  const [error, setError] = useState("");
  const view = useRef<Opening>();
  const acting = useRef(false);
  useLayoutEffect(() => () => { view.current = undefined; }, []);
  const shown = () => current() && !!view.current;
  const close = () => {
    if (acting.current) return;
    view.current = undefined;
    setReview(undefined); setOpen(false); setError("");
  };
  const begin = () => {
    if (!current() || view.current) return;
    const exactAnswer = { ...answer };
    const exactScope = { ...scope };
    let author: string | undefined;
    const currentReview = () => view.current === opening && current();
    const check = async (from: "new" | "retry") => {
      // Claim this preflight synchronously; a painted Retry can outlive the opening or be pressed twice.
      if (!currentReview() || opening.phase !== from) return;
      opening.phase = "checking";
      setError("");
      const support = await answerShareSupport(portal, exactScope);
      if (!currentReview()) return;
      if (support.state !== "supported") {
        opening.phase = support.state === "unconfirmed" ? "retry" : "finished";
        setError(messages[support.state]);
        return;
      }
      const target = support.target;
      if (author !== undefined && target.author !== author) {
        opening.phase = "finished";
        setError("The Portal account changed. Reopen the answer before sharing.");
        return;
      }
      author = target.author;
      const journal = answerShareJournal(portal, kv, target, currentReview);
      try {
        const pending = await journal.hasAttempt(exactAnswer.runId);
        if (!currentReview()) return;
        opening.phase = "finished";
        setReview({ answer: exactAnswer, project: target.projectName, organisation: target.orgName ?? target.org,
          account: target.authorName ?? target.account, journal, pending });
      } catch {
        if (!currentReview()) return;
        opening.phase = "retry";
        setError("Could not check saved share state. Nothing was sent.");
      }
    };
    const opening: Opening = { phase: "new", current: currentReview, retry: () => void check("retry") };
    view.current = opening;
    setOpen(true);
    void check("new");
  };
  const act = async (check: boolean) => {
    if (!review || acting.current || !shown()) return;
    acting.current = true; setOperation(check ? "checking" : "sharing"); setError("");
    const id = view.current;
    try {
      const result = check ? await review.journal.check(review.answer) : await review.journal.submit(review.answer, verify);
      if (view.current !== id || !shown()) return;
      if (result.state === "stale") setError("The answer or project changed. Reopen the original review to check what Portal saved.");
      else if (check && result.state === "not-started") setError("Could not find the saved attempt. Nothing was sent again.");
      else setReview({ ...review, pending: result.state === "unconfirmed", result });
    } catch (e) {
      if (view.current === id && shown()) setError(e instanceof Error ? e.message : "Could not confirm the share.");
    } finally {
      acting.current = false;
      if (view.current === id) setOperation(undefined);
    }
  };
  const result = review?.result;
  const state = result?.state;
  const openInPortal = () => {
    if (state !== "shared" || !result || !("receipt" in result) || !shown() || acting.current || !onOpen) return;
    try {
      if (onOpen(result.receipt)) close();
      else setError("The project changed. Return to the original chat to open the shared answer.");
    } catch {
      setError("Could not open Portal. The answer is still shared.");
    }
  };
  const finished = state === "shared" || state === "unavailable" || state === "different-answer";
  const reviewable = !!review && !finished;
  const opening = view.current;
  return <>
    <IconButton icon="send" label="Share answer" size={14} onClick={begin} />
    {open && shown() && <Dialog title="Share answer with the project" width={540} onClose={close}
      footer={<>
        <Button disabled={busy} onClick={close}>{finished ? "Close" : "Cancel"}</Button>
        {!review && opening?.phase === "retry" && opening.current() && <Button kind="primary" onClick={opening.retry}>Retry project check</Button>}
        {state === "shared" && onOpen && <Button kind="primary" onClick={openInPortal}>Open in Portal</Button>}
        {reviewable && (review.pending
          ? <Button disabled={busy} onClick={() => void act(true)}>Check Portal</Button>
          : <Button kind="primary" disabled={busy || !!error} onClick={() => void act(false)}>Share this answer</Button>)}
      </>}>
      {!review && !error && <p role="status">Checking the project…</p>}
      {review && <>
        <div style={{ overflowWrap: "anywhere" }}>
          <div>Project: <strong>{review.organisation} / {review.project}</strong></div>
          <div class="muted">Portal account: <strong>{review.account}</strong></div>
        </div>
        <div>Teammates see only the answer below, including any quotes and links in it. The chat and attachments stay private.</div>
        <pre aria-label="Answer to share" style={{ margin: 0, padding: "var(--sp-3)", borderRadius: "var(--r-md)", background: "var(--fill2)",
          whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: "18rem", overflow: "auto" }}>{review.answer.content}</pre>
        {!review.pending && !review.result && !error && !busy && children}
      </>}
      {operation === "checking" ? <p role="status">Checking the saved share in Portal… Mini will not send it again.</p>
        : state === "unconfirmed" && <p role="status">Portal did not confirm the share. Check Portal; Mini will not send it again.</p>}
      {state === "shared" && <p role="status">Shared. Your teammates can open it under Shared snapshots.</p>}
      {state === "unavailable" && <p role="status">This answer is no longer available in Portal.</p>}
      {state === "different-answer" && <p role="alert">This saved share attempt belongs to a different version of the answer. Mini did not send this version.</p>}
      {error && <p role="alert">{error}</p>}
    </Dialog>}
  </>;
}
