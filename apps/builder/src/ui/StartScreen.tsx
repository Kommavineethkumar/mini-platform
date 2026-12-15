import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, IconButton, TextArea } from "@mini/kit";
import { draftOf } from "../core/blueprints";
import { EXAMPLES } from "../core/examples";
import type { Draft } from "../core/types";
import type { ModelStatus } from "../core/app/model";

/** Whether the person has worked on this draft, so Start offers "Continue <name>": a saved project, or a blueprint they changed. */
export function hasRecentWork(d: Draft): boolean {
  if (d.projectId !== undefined || d.app || d.visual) return true;
  return JSON.stringify(d) !== JSON.stringify(draftOf(d.blueprint));
}

export interface StartScreenProps {
  /** What is in the box when Start opens (a suggestion Builder was opened with). */
  initial?: string;
  /** The name of the draft to go back to, or undefined when there is none. */
  recent?: string;
  /** The person's model, or null while it is being looked up. */
  model: ModelStatus | null;
  onSend: (ask: string) => void;
  onContinue: () => void;
  /** Settings › Models. Absent outside Mini, where the banner has no action. */
  onChooseModel?: () => void;
  /** Builder's page in the Library, where its model grant lives. Absent outside Mini. */
  onOpenPermissions?: () => void;
}

/** The first screen (build plan §2 Start): one question, one box, three examples. */
export function StartScreen({ initial = "", recent, model, onSend, onContinue, onChooseModel, onOpenPermissions }: StartScreenProps) {
  const [text, setText] = useState(initial);
  const boxRef = useRef<HTMLDivElement>(null);
  const send = () => {
    const ask = text.trim();
    if (ask) onSend(ask);
  };
  // Enter sends and Shift+Enter adds a line. The kit's TextArea takes no key handler, so it is listened to directly.
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const area = boxRef.current?.querySelector("textarea");
    if (!area) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      sendRef.current();
    };
    area.addEventListener("keydown", onKeyDown);
    return () => area.removeEventListener("keydown", onKeyDown);
  }, []);
  const fill = (example: string) => {
    setText(example);
    boxRef.current?.querySelector("textarea")?.focus();
  };

  return (
    <main class="bd-start" aria-labelledby="bd-start-h">
      <div class="bd-start-col">
        <h1 id="bd-start-h" class="bd-start-h">What do you want to make?</h1>
        {model?.access === "none" && (
          <Banner tone="info" role="status" title="Builder needs a model to write apps."
            action={onChooseModel && <Button size="sm" onClick={onChooseModel}>Choose a model</Button>} />
        )}
        {model?.access === "denied" && (
          <Banner tone="warn" role="status" title="Builder isn't allowed to use a model yet."
            action={onOpenPermissions && <Button size="sm" onClick={onOpenPermissions}>Open permissions</Button>}>
            {model.message}
          </Banner>
        )}
        <div class="bd-start-box" ref={boxRef}>
          <TextArea ariaLabel="Describe your app" placeholder="A habit tracker with streaks and a weekly view" rows={3}
            value={text} onInput={setText} />
          <div class="bd-start-send">
            <IconButton icon="send" label="Make it" onClick={send} disabled={!text.trim()} />
          </div>
        </div>
        <div class="bd-start-chips">
          {EXAMPLES.slice(0, 3).map((ex) => (
            <Chip key={ex.label} title={ex.text} onClick={() => fill(ex.text)}>{ex.label}</Chip>
          ))}
        </div>
        {recent !== undefined && (
          <Button kind="ghost" class="bd-start-continue" onClick={onContinue}>Continue {recent}</Button>
        )}
      </div>
    </main>
  );
}
