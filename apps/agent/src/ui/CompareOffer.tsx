// Labs: Compare sources (`labsCompare`): "Compare these" beside a message's attachments, once 2 to 6 of them have words to
// compare, and the small sheet it opens for the questions. The comparison then goes out as an ordinary message the person can
// see, stop and send again; the words they were typing stay in the box.
import { Button, Dialog, TextArea } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { MAX_QUESTIONS, QUESTION_MAX, comparable, compareMessage, compareOn, questionLines } from "../core/compare";
import { attachmentDisplayName } from "../core/launch";
import type { Controller } from "./controller";
import type { UiState } from "./uiState";

/** How many sources the message holds that can be compared here and now; 0 when comparing is not offered. */
export function comparedCount(c: Pick<Controller, "mini">, s: UiState): number {
  if (!compareOn(c.mini?.settings) || s.conv?.bot || (s.interactionMode ?? "act") !== "act" || s.attachments.some((a) => a.kind === "bot")) return 0;
  return comparable(s.attachments).length;
}

export function CompareChip({ c, s, disabled, onOpen }: { c: Controller; s: UiState; disabled?: boolean; onOpen: () => void }) {
  if (!comparedCount(c, s)) return null;
  return <Button size="sm" kind="ghost" class="cmp-offer" icon="grid" haspopup="dialog" disabled={disabled} onClick={onOpen}>Compare these</Button>;
}

/** What is wrong with the questions as typed, in words, or nothing. */
export function questionsProblem(lines: readonly string[]): string | undefined {
  if (lines.length > MAX_QUESTIONS) return `Keep it to ${MAX_QUESTIONS} questions. There are ${lines.length}.`;
  return lines.some((l) => l.length > QUESTION_MAX) ? `Keep each question under ${QUESTION_MAX} characters.` : undefined;
}

export function CompareSheet({ c, s, onClose }: { c: Controller; s: UiState; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const list = comparable(s.attachments);
  const lines = questionLines(typed);
  const problem = questionsProblem(lines);
  const send = async () => {
    if (busy.current || problem || !list.length) return;
    busy.current = true;
    setSending(true);
    // A turn of its own: it waits its place behind a run instead of joining it. What did not go out keeps the sheet and its questions.
    const sent = await c.send(compareMessage(list.length, lines), { literal: true, how: "queue" }).catch(() => false);
    busy.current = false;
    if (sent) onClose();
    else setSending(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.isComposing) return;
    e.preventDefault();
    void send();
  };
  return (
    <Dialog title={`Compare ${list.length || "these"} sources`} width={460} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={sending || !!problem || !list.length} onClick={() => void send()}>Compare</Button></>}>
      {/* biome-ignore lint/a11y/useSemanticElements: a sheet's fields and its send key, not a form; a fieldset brings a form's box */}
      <div class="cmp-sheet" role="group" aria-label="What to compare" onKeyDown={onKeyDown}>
        <ul class="cmp-list" aria-label="Sources">
          {s.attachments.map((a, i) => (list.includes(a) ? <li key={i} title={a.label}>{attachmentDisplayName(s.attachments, i, true)}</li> : null))}
        </ul>
        <TextArea label="Questions" rows={5} value={typed} onInput={setTyped} placeholder={"What does it cost?\nWho is it for?"}
          {...(problem ? { error: problem } : {})} hint={`One on each line, up to ${MAX_QUESTIONS}. Leave this empty and the Agent chooses them.`} />
        <p class="muted cmp-promise">The answer is a table. Mini looks for every quote in its source and says when it is not there.</p>
        {s.error && !sending && <p class="cmp-promise" role="alert">{s.error}</p>}
      </div>
    </Dialog>
  );
}
