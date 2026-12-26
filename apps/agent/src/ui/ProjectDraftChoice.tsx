import { Button, Dialog } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Controller } from "./controller";

export interface ProjectDraftReview { account: string; organisation: string; project: string; author: string }

type ReadyReview = { destination: ProjectDraftReview };
type ReviewView = { ready?: ReadyReview };
type ReviewFailure = { message: string; retry?: ReviewView };

export function ProjectDraftChoice({ c }: { c: Pick<Controller, "reviewCurrentProjectDraft" | "prepareCurrentProjectDraft"> }) {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<ReadyReview>();
  const [error, setError] = useState<ReviewFailure>();
  const [busy, setBusy] = useState(false);
  const viewer = useRef<ReviewView>();
  const details = useRef<HTMLFieldSetElement>(null);
  const confirming = useRef(false);
  useLayoutEffect(() => () => { viewer.current = undefined; }, []);
  const close = () => {
    if (confirming.current) return;
    viewer.current = undefined;
    setOpen(false); setReview(undefined); setError(undefined);
  };
  const preview = async (previous?: ReviewView, from?: EventTarget | null) => {
    if (viewer.current !== previous || confirming.current) return;
    if (from instanceof HTMLButtonElement && from.ownerDocument.activeElement === from) details.current?.focus({ preventScroll: true });
    const view: ReviewView = {};
    viewer.current = view;
    setOpen(true); setError(undefined);
    try {
      const next = await c.reviewCurrentProjectDraft();
      if (viewer.current !== view) return;
      if (next) { view.ready = { destination: next }; setReview(view.ready); }
      else setError({ message: "This project is not available for the current draft. Nothing was sent.", retry: view });
    } catch {
      if (viewer.current === view) setError({ message: "Could not check the current project. Nothing was sent.", retry: view });
    }
  };
  const confirm = async (from: EventTarget | null) => {
    const view = viewer.current;
    if (!review || !view || view.ready !== review || confirming.current) return;
    view.ready = undefined;
    confirming.current = true;
    // Keep the keyboard inside this review when its confirmation becomes disabled or disappears.
    if (from instanceof HTMLButtonElement && from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from) details.current?.focus({ preventScroll: true });
    setBusy(true);
    try {
      const ok = await c.prepareCurrentProjectDraft(review.destination);
      if (viewer.current !== view) return;
      if (ok) { setBusy(false); setOpen(false); setReview(undefined); viewer.current = undefined; }
      else { setReview(undefined); setError({ message: "The destination or draft could not be confirmed. Your message was not sent.", retry: view }); }
    } catch {
      if (viewer.current === view) { setReview(undefined); setError({ message: "Could not prepare the project chat. Your message was not sent.", retry: view }); }
    } finally {
      confirming.current = false;
      if (viewer.current === view) setBusy(false);
    }
  };
  return <>
    <Button size="sm" kind="ghost" icon="folder" onClick={() => void preview()}>Use current project…</Button>
    {open && <Dialog title="Use this project for the chat?" width={440} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button>
        {error?.retry && <Button onClick={(event) => void preview(error.retry, event.currentTarget)}>Check project again</Button>}
        {review && <Button kind="primary" disabled={busy} onClick={event => void confirm(event.currentTarget)}>Use this project</Button>}</>}>
      <fieldset ref={details} tabIndex={-1} aria-label="Project draft review" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        {!review && !error && <p role="status">Checking the current project…</p>}
        {review && <>
          <p>Project: <strong>{review.destination.organisation} / {review.destination.project}</strong></p>
          <p>Portal account: <strong>{review.destination.account}</strong></p>
          <p>Your draft and attachments stay in the composer. Choosing a project does not send a message or share anything.</p>
        </>}
        {error && <p role="alert">{error.message}</p>}
      </fieldset>
    </Dialog>}
  </>;
}
