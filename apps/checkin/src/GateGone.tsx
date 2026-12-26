// "Removed Site launch. Undo": where a milestone or a sign-off of one's own was, until the next one goes or the view changes.
import { useEffect, useRef } from "preact/hooks";
import { LinkButton } from "@mini/kit";
import type { Milestone, Signoff } from "./core";
import "./remindMe.css";

/** What was removed and where it stood; `in`: the milestone a sign-off was under. */
export type Gone = { kind: "milestone"; item: Milestone; at: number } | { kind: "signoff"; item: Signoff; at: number; in: string };

export function GateGone({ gone, busy, onUndo }: { gone: Gone; busy: boolean; onUndo: () => void }) {
  const line = useRef<HTMLParagraphElement>(null);
  // The button that was pressed went with a milestone. From a sign-off the keyboard goes on to the next one (useKeepFocus).
  useEffect(() => { if (gone.kind === "milestone") line.current?.querySelector("button")?.focus({ preventScroll: true }); }, [gone]);
  return <p ref={line} class="muted gate-gone"><span role="status">Removed {gone.item.title}.</span> <LinkButton busy={busy} onClick={onUndo}>Undo</LinkButton></p>;
}
